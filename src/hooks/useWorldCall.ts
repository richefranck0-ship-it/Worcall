import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioPreferences,
  BlockedNumberItem,
  CallEndInfo,
  CallLogItem,
  CallState,
  CallStatsSnapshot,
  Contact,
  DialTargetStatus,
  FriendItem,
  PendingIncomingFriend,
  PendingOutgoingFriend,
  ReferralInfo,
  VerifiedUserSearchResult,
} from '../types/worldcall.ts';
import { soundEngine } from '../utils/audio.ts';
import {
  isValidDialTarget,
  loadAudioPreferences,
  loadLocalContacts,
  normalizeDialTarget,
  numbersMatch,
  saveAudioPreferences,
  saveLocalContacts,
} from '../utils/storage.ts';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
  iceCandidatePoolSize: 2,
};

const MISSED_SEEN_KEY = 'netcall_last_seen_missed_v1';
const LAST_CALL_BYTES_KEY = 'netcall_last_call_bytes_v1';
const PENDING_PARRAIN_KEY = 'netcall_pending_parrain_v1';

interface NetworkInformationLike {
  effectiveType?: 'slow-2g' | '2g' | '3g' | '4g';
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

function getNetworkInfo(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { connection?: NetworkInformationLike };
  return nav.connection ?? null;
}

function computeAdaptiveAudioProfile(lowDataMode: boolean): {
  maxBitrate: number;
  ptime: number;
  networkLabel: string;
} {
  const conn = getNetworkInfo();
  const effectiveType = conn?.effectiveType || '4g';
  if (effectiveType === 'slow-2g' || effectiveType === '2g') {
    return { maxBitrate: 12000, ptime: 40, networkLabel: effectiveType.toUpperCase() };
  }
  if (lowDataMode) {
    return {
      maxBitrate: 16000,
      ptime: 40,
      networkLabel: effectiveType.toUpperCase(),
    };
  }
  if (effectiveType === '3g') {
    return { maxBitrate: 20000, ptime: 20, networkLabel: '3G' };
  }
  return { maxBitrate: 32000, ptime: 20, networkLabel: effectiveType.toUpperCase() };
}

function optimizeOpusSdp(sdp: string, lowDataMode: boolean): string {
  const { maxBitrate, ptime } = computeAdaptiveAudioProfile(lowDataMode);
  const lines = sdp.split('\r\n');
  const opusPayloads: string[] = [];

  for (const line of lines) {
    const match = line.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
    if (match) {
      opusPayloads.push(match[1]);
    }
  }

  if (opusPayloads.length === 0) return sdp;

  return lines
    .map((line) => {
      for (const pt of opusPayloads) {
        if (line.startsWith(`a=fmtp:${pt} `)) {
          const base = line
            .replace(/;?maxaveragebitrate=\d+/g, '')
            .replace(/;?stereo=\d+/g, '')
            .replace(/;?sprop-stereo=\d+/g, '')
            .replace(/;?usedtx=\d+/g, '')
            .replace(/;?ptime=\d+/g, '')
            .replace(/;?maxptime=\d+/g, '');
          return `${base};stereo=0;sprop-stereo=0;usedtx=1;useinbandfec=1;maxaveragebitrate=${maxBitrate};ptime=${ptime};maxptime=60`;
        }
      }
      return line;
    })
    .join('\r\n');
}

async function applyAudioBitrateLimit(
  pc: RTCPeerConnection,
  lowDataMode: boolean
) {
  const { maxBitrate } = computeAdaptiveAudioProfile(lowDataMode);
  for (const sender of pc.getSenders()) {
    if (sender.track && sender.track.kind === 'audio') {
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = maxBitrate;
        await sender.setParameters(params);
      } catch {
        // Ignore if browser does not allow dynamic bitrate adjustment
      }
    }
  }
}

function showBrowserNotification(title: string, body: string) {
  if (typeof window === 'undefined' || window.NetCallAndroid) return;
  if (!('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, {
      body,
      tag: 'netcall-alert',
    });
  } catch {
    // Ignore browser notification errors in restricted contexts
  }
}

export type MicStatus = 'unknown' | 'granted' | 'denied' | 'prompt';

export function useWorldCall() {
  const [worldNumber, setWorldNumber] = useState<string | null>(null);
  const [mobileNumber, setMobileNumber] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [mobileVerified, setMobileVerified] = useState(false);
  const [shareStatus, setShareStatus] = useState(true);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [isSuspended, setIsSuspended] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [sessionConflict, setSessionConflict] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [callState, setCallState] = useState<CallState>('idle');
  const [peerNumber, setPeerNumber] = useState<string | null>(null);
  const [peerName, setPeerName] = useState<string | null>(null);
  const [callEndInfo, setCallEndInfo] = useState<CallEndInfo | null>(null);
  const [callSeconds, setCallSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [audioPrefs, setAudioPrefs] = useState<AudioPreferences>(() =>
    loadAudioPreferences()
  );
  const [isSpeakerOn, setIsSpeakerOn] = useState<boolean>(
    () => loadAudioPreferences().speakerDefault
  );
  const [micStatus, setMicStatus] = useState<MicStatus>('unknown');
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );

  // Optional in-call video (OFF by default)
  const [isVideoEnabled, setIsVideoEnabled] = useState(false);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);

  // Measured WebRTC data stats
  const [callStats, setCallStats] = useState<CallStatsSnapshot | null>(null);
  const [lastCallBytes, setLastCallBytes] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(LAST_CALL_BYTES_KEY);
      return saved ? Math.max(0, Number(saved) || 0) : 0;
    } catch {
      return 0;
    }
  });

  const [contacts, setContacts] = useState<Contact[]>(() => loadLocalContacts());
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [pendingIncomingFriends, setPendingIncomingFriends] = useState<
    PendingIncomingFriend[]
  >([]);
  const [pendingOutgoingFriends, setPendingOutgoingFriends] = useState<
    PendingOutgoingFriend[]
  >([]);
  const [history, setHistory] = useState<CallLogItem[]>([]);
  const [blockedNumbers, setBlockedNumbers] = useState<BlockedNumberItem[]>([]);
  const [referral, setReferral] = useState<ReferralInfo>({
    parrain: null,
    referralsCount: 0,
    referrals: [],
  });
  const [invitedBanner, setInvitedBanner] = useState<{
    name: string | null;
    number: string;
  } | null>(null);
  const [lastSeenMissedAt, setLastSeenMissedAt] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(MISSED_SEEN_KEY);
      return saved ? Number(saved) || 0 : 0;
    } catch {
      return 0;
    }
  });

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoStreamRef = useRef<MediaStream | null>(null);
  const videoSenderRef = useRef<RTCRtpSender | null>(null);
  const pendingOfferRef = useRef<RTCSessionDescriptionInit | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const peerNumberRef = useRef<string | null>(null);
  const peerNameRef = useRef<string | null>(null);
  const peerRoutingRef = useRef<string | null>(null);
  const callStateRef = useRef<CallState>('idle');
  const callTimerRef = useRef<number | null>(null);
  const statsIntervalRef = useRef<number | null>(null);
  const endAutoCloseTimerRef = useRef<number | null>(null);
  const ringTimeoutRef = useRef<number | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const shouldReconnectRef = useRef(true);
  const audioPrefsRef = useRef(audioPrefs);
  const worldNumberRef = useRef<string | null>(null);
  const latestCallBytesRef = useRef<number>(0);
  const acceptIncomingCallRef = useRef<() => Promise<void>>(async () => undefined);
  const rejectIncomingCallRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    audioPrefsRef.current = audioPrefs;
  }, [audioPrefs]);

  useEffect(() => {
    peerNumberRef.current = peerNumber;
  }, [peerNumber]);

  useEffect(() => {
    peerNameRef.current = peerName;
  }, [peerName]);

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

  useEffect(() => {
    worldNumberRef.current = worldNumber;
  }, [worldNumber]);

  const unseenMissedCount = useMemo(() => {
    if (!worldNumber) return 0;
    return history.filter((call) => {
      const isIncoming = call.calleeNumber === worldNumber;
      const isMissed =
        call.status === 'missed' ||
        call.status === 'rejected' ||
        call.status === 'busy';
      if (!isIncoming || !isMissed) return false;
      const ts = new Date(call.startedAt).getTime();
      return Number.isFinite(ts) && ts > lastSeenMissedAt;
    }).length;
  }, [history, lastSeenMissedAt, worldNumber]);

  const markMissedCallsSeen = useCallback(() => {
    const now = Date.now();
    setLastSeenMissedAt(now);
    try {
      localStorage.setItem(MISSED_SEEN_KEY, String(now));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((prev) => (prev === msg ? null : prev));
    }, 5500);
  }, []);

  const stopCallTimer = useCallback(() => {
    if (callTimerRef.current !== null) {
      clearInterval(callTimerRef.current);
      callTimerRef.current = null;
    }
    if (statsIntervalRef.current !== null) {
      clearInterval(statsIntervalRef.current);
      statsIntervalRef.current = null;
    }
  }, []);

  const clearOverlayTimers = useCallback(() => {
    if (endAutoCloseTimerRef.current !== null) {
      clearTimeout(endAutoCloseTimerRef.current);
      endAutoCloseTimerRef.current = null;
    }
    if (ringTimeoutRef.current !== null) {
      clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
  }, []);

  const startCallStatsMonitor = useCallback(() => {
    if (statsIntervalRef.current !== null) {
      clearInterval(statsIntervalRef.current);
      statsIntervalRef.current = null;
    }
    latestCallBytesRef.current = 0;
    const pollStats = async () => {
      const pc = pcRef.current;
      if (!pc) return;
      try {
        const stats = await pc.getStats();
        let bytesSent = 0;
        let bytesReceived = 0;
        stats.forEach((report) => {
          if (report.type === 'outbound-rtp' && typeof report.bytesSent === 'number') {
            bytesSent += report.bytesSent;
          } else if (
            report.type === 'inbound-rtp' &&
            typeof report.bytesReceived === 'number'
          ) {
            bytesReceived += report.bytesReceived;
          }
        });
        const totalBytes = bytesSent + bytesReceived;
        latestCallBytesRef.current = totalBytes;
        const profile = computeAdaptiveAudioProfile(audioPrefsRef.current.lowDataMode);
        setCallStats({
          bytesSent,
          bytesReceived,
          networkType: profile.networkLabel,
          bitrateKbps: Math.round(profile.maxBitrate / 1000),
        });
      } catch {
        // Ignore getStats errors
      }
    };

    void pollStats();
    statsIntervalRef.current = window.setInterval(() => {
      void pollStats();
    }, 2000);
  }, []);

  const startCallTimer = useCallback(() => {
    stopCallTimer();
    setCallSeconds(0);
    callTimerRef.current = window.setInterval(() => {
      setCallSeconds((prev) => prev + 1);
    }, 1000);
    startCallStatsMonitor();
  }, [startCallStatsMonitor, stopCallTimer]);

  const stopMediaStreamsOnly = useCallback(() => {
    soundEngine.stopAllCallTones();
    stopCallTimer();

    if (latestCallBytesRef.current > 0) {
      const finalBytes = latestCallBytesRef.current;
      setLastCallBytes(finalBytes);
      try {
        localStorage.setItem(LAST_CALL_BYTES_KEY, String(finalBytes));
      } catch {
        // Ignore storage error
      }
      latestCallBytesRef.current = 0;
    }

    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    videoSenderRef.current = null;

    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }

    if (localVideoStreamRef.current) {
      for (const track of localVideoStreamRef.current.getTracks()) {
        track.stop();
      }
      localVideoStreamRef.current = null;
    }

    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }

    pendingOfferRef.current = null;
    pendingCandidatesRef.current = [];
    setIsMuted(false);
    setIsVideoEnabled(false);
    setHasRemoteVideo(false);
    setCallStats(null);
    setCallSeconds(0);
  }, [stopCallTimer]);

  const cleanupCallMedia = useCallback(() => {
    clearOverlayTimers();
    stopMediaStreamsOnly();
    setCallEndInfo(null);
    setCallState('idle');
    setPeerNumber(null);
    setPeerName(null);
    peerNumberRef.current = null;
    peerNameRef.current = null;
    peerRoutingRef.current = null;
    window.NetCallAndroid?.onCallEnded?.('idle');
  }, [clearOverlayTimers, stopMediaStreamsOnly]);

  const showEndedOverlay = useCallback(
    (info: CallEndInfo, autoCloseMs = 6000) => {
      clearOverlayTimers();
      stopMediaStreamsOnly();
      peerRoutingRef.current = null;
      setCallEndInfo(info);
      setCallState('ended');
      window.NetCallAndroid?.onCallEnded?.(info.reason);
      endAutoCloseTimerRef.current = window.setTimeout(() => {
        cleanupCallMedia();
      }, autoCloseMs);
    },
    [cleanupCallMedia, clearOverlayTimers, stopMediaStreamsOnly]
  );

  const refreshContacts = useCallback(
    async (migrateForWorldNumber?: string): Promise<Contact[]> => {
      try {
        const res = await fetch('/api/contacts', { credentials: 'include' });
        if (!res.ok) return [];
        const data = await res.json();
        let dbContacts: Contact[] = Array.isArray(data.contacts)
          ? data.contacts
          : [];

        if (migrateForWorldNumber) {
          const migKey = `worldcall_migrated_${migrateForWorldNumber}`;
          const alreadyMigrated = localStorage.getItem(migKey) === '1';
          if (!alreadyMigrated) {
            const cached = loadLocalContacts();
            if (cached.length > 0) {
              const migRes = await fetch('/api/contacts/bulk', {
                method: 'POST',
                credentials: 'include',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Requested-With': 'WorldCall',
                },
                body: JSON.stringify({
                  contacts: cached.map((c) => ({
                    name: c.name,
                    number: c.number,
                    isFavorite: c.isFavorite,
                  })),
                }),
              });
              if (migRes.ok) {
                const migData = await migRes.json();
                if (Array.isArray(migData.contacts)) {
                  dbContacts = migData.contacts;
                }
              }
            }
            localStorage.setItem(migKey, '1');
          }
        }

        setContacts(dbContacts);
        saveLocalContacts(dbContacts);
        return dbContacts;
      } catch {
        return [];
      }
    },
    []
  );

  const refreshFriends = useCallback(async () => {
    try {
      const res = await fetch('/api/friends', { credentials: 'include' });
      if (!res.ok) return;
      const data = await res.json();
      setFriends(Array.isArray(data.friends) ? data.friends : []);
      setPendingIncomingFriends(
        Array.isArray(data.pendingIncoming) ? data.pendingIncoming : []
      );
      setPendingOutgoingFriends(
        Array.isArray(data.pendingOutgoing) ? data.pendingOutgoing : []
      );
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/history', { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setHistory(Array.isArray(data.calls) ? data.calls : []);
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const refreshBlocked = useCallback(async () => {
    try {
      const res = await fetch('/api/blocked', { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setBlockedNumbers(Array.isArray(data.blocked) ? data.blocked : []);
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const sendWs = useCallback((payload: unknown) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const flushPendingCandidates = useCallback(async (pc: RTCPeerConnection) => {
    const queued = [...pendingCandidatesRef.current];
    pendingCandidatesRef.current = [];
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale candidate
      }
    }
  }, []);

  const connectWebSocket = useCallback(
    (ticket: string, forceTakeover = false) => {
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }

      if (heartbeatRef.current !== null) {
        clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'auth', ticket, forceTakeover }));
      };

      ws.onmessage = async (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        const type = typeof msg.type === 'string' ? msg.type : '';

        if (type === 'auth:ok') {
          reconnectAttemptRef.current = 0;
          setWsConnected(true);
          setSessionConflict(null);
          if (typeof msg.mobileNumber === 'string' || msg.mobileNumber === null) {
            setMobileNumber(msg.mobileNumber);
          }

          // Sync Android FCM token if hosted inside Android app
          try {
            const fcmToken = window.NetCallAndroid?.getFcmToken?.();
            if (fcmToken) {
              fetch('/api/device/fcm-token', {
                method: 'POST',
                credentials: 'include',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Requested-With': 'WorldCall',
                },
                body: JSON.stringify({ token: fcmToken }),
              }).catch(() => undefined);
            }
          } catch {
            // Ignore bridge absence
          }

          void refreshHistory();

          heartbeatRef.current = window.setInterval(() => {
            if (typeof navigator !== 'undefined' && !navigator.onLine) return;
            sendWs({ type: 'ping' });
          }, 28_000);
          return;
        }

        if (type === 'auth:conflict') {
          shouldReconnectRef.current = false;
          setWsConnected(false);
          setSessionConflict(
            typeof msg.message === 'string'
              ? msg.message
              : 'Ce numéro est déjà actif dans un autre onglet.'
          );
          return;
        }

        if (type === 'session:suspended') {
          shouldReconnectRef.current = false;
          setIsSuspended(true);
          setWsConnected(false);
          cleanupCallMedia();
          showNotice('Cette ligne NETCALL a été suspendue.');
          return;
        }

        if (type === 'session:revoked' || type === 'session:replaced') {
          shouldReconnectRef.current = false;
          setWsConnected(false);
          cleanupCallMedia();
          showNotice(
            typeof msg.message === 'string'
              ? msg.message
              : 'Session interrompue.'
          );
          return;
        }

        if (type === 'friend:request') {
          void refreshFriends();
          showNotice('Nouvelle demande d’ami NETCALL reçue.');
          return;
        }

        if (type === 'friend:accepted') {
          void refreshFriends();
          void refreshContacts();
          showNotice('Demande d’ami acceptée sur NETCALL.');
          return;
        }

        if (type === 'call:ringing') {
          const toWorld = typeof msg.to === 'string' ? msg.to : '';
          const toMobile = typeof msg.toMobile === 'string' ? msg.toMobile : null;
          const toName = typeof msg.toName === 'string' ? msg.toName : null;
          if (toWorld) {
            peerRoutingRef.current = toWorld;
          }
          if (toMobile) {
            setPeerNumber(toMobile);
            peerNumberRef.current = toMobile;
          }
          if (toName) {
            setPeerName(toName);
            peerNameRef.current = toName;
          }
          setCallState('ringing');
          soundEngine.startRingback();
          window.NetCallAndroid?.onOutgoingCall?.(
            toMobile || toWorld,
            toName || toMobile || toWorld
          );
          if (ringTimeoutRef.current !== null) {
            clearTimeout(ringTimeoutRef.current);
          }
          ringTimeoutRef.current = window.setTimeout(() => {
            if (callStateRef.current === 'ringing') {
              sendWs({ type: 'call:cancel' });
              void refreshHistory();
              showEndedOverlay(
                {
                  reason: 'offline',
                  title: 'Aucune réponse',
                  message: '',
                  hasVoiceNotice: true,
                },
                8500
              );
              soundEngine.speakUnavailableNotice(
                'Votre correspondant ne répond pas pour le moment. Veuillez réessayer plus tard.'
              );
            }
          }, 45_000);
          return;
        }

        if (type === 'call:incoming') {
          const from = typeof msg.from === 'string' ? msg.from : '';
          const fromMobile =
            typeof msg.fromMobile === 'string' ? msg.fromMobile : null;
          const fromName = typeof msg.fromName === 'string' ? msg.fromName : null;
          const sdp = msg.sdp as RTCSessionDescriptionInit | undefined;
          if (!from || !sdp) return;

          if (
            callStateRef.current !== 'idle' &&
            callStateRef.current !== 'ended'
          ) {
            sendWs({ type: 'call:reject', to: from });
            return;
          }

          clearOverlayTimers();
          setCallEndInfo(null);
          pendingOfferRef.current = sdp;
          pendingCandidatesRef.current = [];
          peerRoutingRef.current = from;
          const displayPeer = fromMobile || from;
          setPeerNumber(displayPeer);
          setPeerName(fromName);
          peerNumberRef.current = displayPeer;
          peerNameRef.current = fromName;
          setCallState('incoming');

          const callerLabel = fromName || displayPeer;
          const pendingAction = window.NetCallAndroid?.consumePendingAction?.() || '';
          if (pendingAction === 'accept') {
            void acceptIncomingCallRef.current();
            return;
          }
          if (pendingAction === 'reject') {
            rejectIncomingCallRef.current();
            return;
          }

          window.NetCallAndroid?.onIncomingCall?.(displayPeer, callerLabel);
          if (typeof document !== 'undefined' && document.hidden) {
            showBrowserNotification(
              'Appel entrant NETCALL',
              `${callerLabel} vous appelle sur NETCALL`
            );
          }
          if (audioPrefsRef.current.ringtoneEnabled) {
            soundEngine.startRingtone(audioPrefsRef.current.ringtoneStyle || 'classic');
          }
          return;
        }

        if (type === 'call:answered') {
          const sdp = msg.sdp as RTCSessionDescriptionInit | undefined;
          if (!pcRef.current || !sdp) return;
          if (ringTimeoutRef.current !== null) {
            clearTimeout(ringTimeoutRef.current);
            ringTimeoutRef.current = null;
          }
          soundEngine.stopAllCallTones();
          try {
            await pcRef.current.setRemoteDescription(
              new RTCSessionDescription(sdp)
            );
            await flushPendingCandidates(pcRef.current);
            setCallState('connected');
            startCallTimer();
            window.NetCallAndroid?.onCallConnected?.(
              peerNumberRef.current || '',
              peerNameRef.current || peerNumberRef.current || ''
            );
          } catch (err) {
            console.error('Error applying answer SDP:', err);
            showEndedOverlay({
              reason: 'error',
              title: 'Erreur audio',
              message: 'Impossible d’établir la connexion vocale WebRTC.',
            });
          }
          return;
        }

        if (type === 'call:renegotiate-offer') {
          const sdp = msg.sdp as RTCSessionDescriptionInit | undefined;
          const from = typeof msg.from === 'string' ? msg.from : peerRoutingRef.current;
          if (!pcRef.current || !sdp || !from) return;
          try {
            await pcRef.current.setRemoteDescription(new RTCSessionDescription(sdp));
            const rawAnswer = await pcRef.current.createAnswer();
            const tunedAnswer: RTCSessionDescriptionInit = {
              type: rawAnswer.type,
              sdp: rawAnswer.sdp
                ? optimizeOpusSdp(rawAnswer.sdp, audioPrefsRef.current.lowDataMode)
                : rawAnswer.sdp,
            };
            await pcRef.current.setLocalDescription(tunedAnswer);
            sendWs({
              type: 'call:renegotiate-answer',
              to: from,
              sdp: tunedAnswer,
            });
          } catch (err) {
            console.error('Renegotiation offer failed:', err);
          }
          return;
        }

        if (type === 'call:renegotiate-answer') {
          const sdp = msg.sdp as RTCSessionDescriptionInit | undefined;
          if (!pcRef.current || !sdp) return;
          try {
            await pcRef.current.setRemoteDescription(new RTCSessionDescription(sdp));
          } catch (err) {
            console.error('Renegotiation answer failed:', err);
          }
          return;
        }

        if (type === 'call:ice-candidate') {
          const candidate = msg.candidate as RTCIceCandidateInit | undefined;
          if (!candidate) return;
          if (pcRef.current && pcRef.current.remoteDescription) {
            try {
              await pcRef.current.addIceCandidate(
                new RTCIceCandidate(candidate)
              );
            } catch {
              // Ignore invalid candidate
            }
          } else {
            pendingCandidatesRef.current.push(candidate);
          }
          return;
        }

        if (
          type === 'call:rejected' ||
          type === 'call:busy' ||
          type === 'call:unavailable' ||
          type === 'call:error'
        ) {
          void refreshHistory();

          let endInfo: CallEndInfo;
          let voiceMessage: string | null = null;

          if (type === 'call:rejected') {
            endInfo = {
              reason: 'rejected',
              title: 'Appel refusé',
              message: '',
              hasVoiceNotice: true,
            };
            voiceMessage =
              'Votre correspondant n’est pas disponible pour prendre votre appel.';
          } else if (type === 'call:busy') {
            endInfo = {
              reason: 'busy',
              title: 'Ligne occupée',
              message: '',
              hasVoiceNotice: true,
            };
            voiceMessage =
              'La ligne de votre correspondant est actuellement occupée. Veuillez patienter ou rappeler plus tard.';
          } else if (type === 'call:unavailable') {
            const r = typeof msg.reason === 'string' ? msg.reason : 'offline';
            if (r === 'not_found') {
              endInfo = {
                reason: 'not_found',
                title: 'Numéro non attribué',
                message: '',
                hasVoiceNotice: true,
              };
              voiceMessage =
                'Le numéro composé n’est pas connecté sur NETCALL. Veuillez vérifier le numéro.';
            } else if (r === 'blocked' || r === 'suspended') {
              endInfo = {
                reason: r,
                title: 'Correspondant indisponible',
                message: '',
                hasVoiceNotice: true,
              };
              voiceMessage =
                'Votre correspondant est actuellement indisponible.';
            } else {
              endInfo = {
                reason: 'offline',
                title: 'Correspondant indisponible',
                message: '',
                hasVoiceNotice: true,
              };
              voiceMessage =
                'Votre correspondant n’est pas connecté ou est indisponible pour le moment. Veuillez réessayer plus tard.';
            }
          } else {
            soundEngine.playHangupTone();
            endInfo = {
              reason: 'error',
              title: 'Appel impossible',
              message:
                typeof msg.message === 'string'
                  ? msg.message
                  : 'Une erreur est survenue lors de l’appel.',
            };
          }

          showEndedOverlay(endInfo, voiceMessage ? 8500 : 6000);
          if (voiceMessage) {
            soundEngine.speakUnavailableNotice(voiceMessage);
          }
          return;
        }

        if (type === 'call:ended') {
          const wasIncomingUnanswered = callStateRef.current === 'incoming';
          const missedPeer = peerNumberRef.current || '';
          const missedLabel = peerNameRef.current || missedPeer;
          soundEngine.playHangupTone();
          void refreshHistory();

          if (wasIncomingUnanswered) {
            window.NetCallAndroid?.onMissedCall?.(missedPeer, missedLabel);
            showBrowserNotification(
              'Appel manqué NETCALL',
              `Appel manqué de ${missedLabel}`
            );
          }

          showEndedOverlay(
            {
              reason: 'offline',
              title: wasIncomingUnanswered ? 'Appel manqué' : 'Appel terminé',
              message: wasIncomingUnanswered
                ? 'L’appelant a raccroché avant votre réponse.'
                : 'Le correspondant a raccroché.',
            },
            2600
          );
          return;
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (heartbeatRef.current !== null) {
          clearInterval(heartbeatRef.current);
          heartbeatRef.current = null;
        }
        if (shouldReconnectRef.current) {
          if (reconnectTimerRef.current !== null) {
            clearTimeout(reconnectTimerRef.current);
          }
          const attempt = reconnectAttemptRef.current;
          reconnectAttemptRef.current = Math.min(attempt + 1, 4);
          const delayMs = attempt === 0 ? 1500 : attempt === 1 ? 3000 : 5000;

          reconnectTimerRef.current = window.setTimeout(async () => {
            if (typeof navigator !== 'undefined' && !navigator.onLine) {
              return;
            }
            try {
              const res = await fetch('/api/device/ws-ticket', {
                method: 'POST',
                credentials: 'include',
                headers: { 'X-Requested-With': 'WorldCall' },
              });
              if (res.ok) {
                const data = await res.json();
                if (data.wakeToken && worldNumberRef.current) {
                  window.NetCallAndroid?.syncSession?.(
                    worldNumberRef.current,
                    data.wakeToken
                  );
                }
                if (data.wsTicket) {
                  connectWebSocket(data.wsTicket, false);
                }
              }
            } catch {
              // Silent retry on next cycle
            }
          }, delayMs);
        }
      };
    },
    [
      cleanupCallMedia,
      clearOverlayTimers,
      flushPendingCandidates,
      refreshContacts,
      refreshFriends,
      refreshHistory,
      sendWs,
      showEndedOverlay,
      showNotice,
      startCallTimer,
    ]
  );

  useEffect(() => {
    let active = true;

    const handleUnlockAudio = () => {
      soundEngine.unlock();
    };
    window.addEventListener('pointerdown', handleUnlockAudio, { passive: true });
    window.addEventListener('keydown', handleUnlockAudio, { passive: true });

    // Capture incoming share / referral link (?parrain=..., ?ref=..., ?invite=...)
    let pendingParrain: { number: string; name?: string } | null = null;
    try {
      const url = new URL(window.location.href);
      const rawParrain =
        url.searchParams.get('parrain') ||
        url.searchParams.get('ref') ||
        url.searchParams.get('invite') ||
        '';
      const rawName = url.searchParams.get('name') || '';
      if (rawParrain.trim()) {
        pendingParrain = {
          number: rawParrain.trim(),
          name: rawName.trim() || undefined,
        };
        localStorage.setItem(PENDING_PARRAIN_KEY, JSON.stringify(pendingParrain));
        url.searchParams.delete('parrain');
        url.searchParams.delete('ref');
        url.searchParams.delete('invite');
        url.searchParams.delete('name');
        window.history.replaceState({}, '', url.toString());
      } else {
        const stored = localStorage.getItem(PENDING_PARRAIN_KEY);
        if (stored) {
          const parsed = JSON.parse(stored) as { number?: string; name?: string };
          if (parsed && typeof parsed.number === 'string' && parsed.number.trim()) {
            pendingParrain = {
              number: parsed.number.trim(),
              name: typeof parsed.name === 'string' ? parsed.name : undefined,
            };
          }
        }
      }
    } catch {
      // Ignore malformed URL / storage
    }

    async function initDevice(attempt = 0) {
      try {
        const res = await fetch('/api/device/init', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify(
            pendingParrain
              ? {
                  parrain: pendingParrain.number,
                  parrainName: pendingParrain.name || '',
                }
              : {}
          ),
        });
        const data = await res.json();
        if (!active) return;

        if (res.status === 403 && data.isSuspended) {
          setWorldNumber(data.worldNumber || null);
          setMobileNumber(data.mobileNumber || null);
          setIsSuspended(true);
          setIsInitializing(false);
          return;
        }

        if (!res.ok) {
          if (attempt < 2) {
            window.setTimeout(() => active && initDevice(attempt + 1), 2000);
            return;
          }
          setIsInitializing(false);
          return;
        }

        if (pendingParrain) {
          try {
            localStorage.removeItem(PENDING_PARRAIN_KEY);
          } catch {
            // Ignore
          }
          if (data.appliedReferral?.ok && data.appliedReferral.parrain) {
            const p = data.appliedReferral.parrain;
            const pNum = p.mobileNumber || p.worldNumber;
            setInvitedBanner({
              name: p.displayName || pendingParrain.name || null,
              number: pNum,
            });
            showNotice(
              `Parrain ajouté aux contacts : ${p.displayName || pNum}`
            );
          }
        }

        setWorldNumber(data.worldNumber);
        setMobileNumber(data.mobileNumber || null);
        setDisplayName(data.displayName || null);
        setMobileVerified(Boolean(data.mobileVerified));
        setShareStatus(data.shareStatus !== false);
        if (data.referral) {
          setReferral(data.referral);
        }
        if (data.audioPrefs) {
          const validStyles = ['classic', 'melody', 'crystal', 'gentle'];
          const style = validStyles.includes(data.audioPrefs.ringtoneStyle)
            ? data.audioPrefs.ringtoneStyle
            : 'classic';
          const prefs: AudioPreferences = {
            ringtoneEnabled: data.audioPrefs.ringtoneEnabled !== false,
            ringtoneStyle: style,
            speakerDefault: Boolean(data.audioPrefs.speakerDefault),
            lowDataMode: data.audioPrefs.lowDataMode !== false,
          };
          setAudioPrefs(prefs);
          saveAudioPreferences(prefs);
          setIsSpeakerOn(prefs.speakerDefault);
        }
        if (data.recoveryCode) {
          setRecoveryCode(data.recoveryCode);
        }
        setIsSuspended(false);
        shouldReconnectRef.current = true;
        if (data.wakeToken && data.worldNumber) {
          window.NetCallAndroid?.syncSession?.(data.worldNumber, data.wakeToken);
        }
        connectWebSocket(data.wsTicket, false);
        void refreshContacts(data.worldNumber);
        void refreshFriends();
        void refreshHistory();
        void refreshBlocked();
        if (active) setIsInitializing(false);
      } catch {
        if (active && attempt < 2) {
          window.setTimeout(() => active && initDevice(attempt + 1), 2500);
          return;
        }
        if (active) setIsInitializing(false);
      }
    }

    void initDevice();

    const handleOnlineReconnect = async () => {
      if (!shouldReconnectRef.current) return;
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        void refreshHistory();
        return;
      }
      try {
        const res = await fetch('/api/device/ws-ticket', {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'WorldCall' },
        });
        if (res.ok && active) {
          const data = await res.json();
          if (data.wakeToken && worldNumberRef.current) {
            window.NetCallAndroid?.syncSession?.(
              worldNumberRef.current,
              data.wakeToken
            );
          }
          if (data.wsTicket) {
            connectWebSocket(data.wsTicket, false);
          }
        }
      } catch {
        // Silent fallback
      }
    };

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void refreshHistory();
        void refreshFriends();
      }
    };

    const handleConnectionChange = () => {
      if (pcRef.current) {
        void applyAudioBitrateLimit(pcRef.current, audioPrefsRef.current.lowDataMode);
      }
    };

    window.addEventListener('online', handleOnlineReconnect);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    const conn = getNetworkInfo();
    conn?.addEventListener?.('change', handleConnectionChange);

    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((result) => {
          if (!active) return;
          setMicStatus(result.state as MicStatus);
          result.onchange = () => {
            setMicStatus(result.state as MicStatus);
          };
        })
        .catch(() => undefined);
    }

    return () => {
      active = false;
      window.removeEventListener('pointerdown', handleUnlockAudio);
      window.removeEventListener('keydown', handleUnlockAudio);
      window.removeEventListener('online', handleOnlineReconnect);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      conn?.removeEventListener?.('change', handleConnectionChange);
      shouldReconnectRef.current = false;
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
      }
      if (heartbeatRef.current !== null) {
        clearInterval(heartbeatRef.current);
      }
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
      cleanupCallMedia();
    };
  }, [
    cleanupCallMedia,
    connectWebSocket,
    refreshBlocked,
    refreshContacts,
    refreshFriends,
    refreshHistory,
    showNotice,
  ]);

  const takeOverSession = useCallback(async () => {
    try {
      const res = await fetch('/api/device/ws-ticket', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'WorldCall' },
      });
      if (!res.ok) {
        showNotice('Impossible de reprendre la session.');
        return;
      }
      const data = await res.json();
      shouldReconnectRef.current = true;
      connectWebSocket(data.wsTicket, true);
    } catch {
      showNotice('Erreur réseau lors de la reconnexion.');
    }
  }, [connectWebSocket, showNotice]);

  const createPeerConnection = useCallback(
    (targetNumber: string, localStream: MediaStream) => {
      const pc = new RTCPeerConnection(ICE_SERVERS);
      pcRef.current = pc;

      for (const track of localStream.getTracks()) {
        pc.addTrack(track, localStream);
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWs({
            type: 'call:ice-candidate',
            to: targetNumber,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (event) => {
        const remoteStream = event.streams[0];
        if (!remoteStream) return;
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = remoteStream;
          remoteAudioRef.current.volume = isSpeakerOn ? 1 : 0.72;
          remoteAudioRef.current.play().catch(() => undefined);
        }
        if (event.track.kind === 'video') {
          setHasRemoteVideo(true);
          if (remoteVideoRef.current) {
            remoteVideoRef.current.srcObject = remoteStream;
            remoteVideoRef.current.play().catch(() => undefined);
          }
          event.track.onended = () => setHasRemoteVideo(false);
          event.track.onmute = () => {
            if (remoteStream.getVideoTracks().every((t) => !t.enabled || t.muted)) {
              setHasRemoteVideo(false);
            }
          };
          event.track.onunmute = () => setHasRemoteVideo(true);
        }
      };

      pc.onconnectionstatechange = () => {
        if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'disconnected'
        ) {
          if (callStateRef.current === 'connected') {
            sendWs({ type: 'call:hangup' });
            void refreshHistory();
            showEndedOverlay(
              {
                reason: 'error',
                title: 'Connexion interrompue',
                message: 'La connexion audio a été perdue.',
              },
              4000
            );
          }
        }
      };

      return pc;
    },
    [isSpeakerOn, refreshHistory, sendWs, showEndedOverlay]
  );

  const requestMicrophoneStream = useCallback(async (): Promise<MediaStream | null> => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showNotice('Votre navigateur ne prend pas en charge l’accès au microphone.');
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: audioPrefsRef.current.lowDataMode ? 16000 : 48000,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      setMicStatus('granted');
      return stream;
    } catch {
      setMicStatus('denied');
      showNotice(
        'Autorisation du microphone requise pour passer ou recevoir des appels.'
      );
      return null;
    }
  }, [showNotice]);

  const checkMicPermission = useCallback(async (): Promise<boolean> => {
    const stream = await requestMicrophoneStream();
    if (!stream) return false;
    for (const track of stream.getTracks()) {
      track.stop();
    }
    return true;
  }, [requestMicrophoneStream]);

  const requestNotificationPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotificationPermission('unsupported');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setNotificationPermission(perm);
      if (perm === 'granted') {
        showNotice('Notifications d’appels activées.');
      }
    } catch {
      // Ignore permission failure
    }
  }, [showNotice]);

  const startCall = useCallback(
    async (rawTarget: string) => {
      const target = normalizeDialTarget(rawTarget);
      if (!isValidDialTarget(target)) {
        showNotice('Numéro invalide. Exemple : +33612345678');
        return;
      }
      if (!worldNumber) {
        showNotice('Votre ligne est en cours de connexion.');
        return;
      }
      if (
        target === worldNumber ||
        (mobileNumber && numbersMatch(target, mobileNumber))
      ) {
        showNotice('Vous ne pouvez pas appeler votre propre numéro.');
        return;
      }
      if (!wsConnected || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        showNotice('Connexion en cours, veuillez patienter...');
        return;
      }
      if (
        callStateRef.current !== 'idle' &&
        callStateRef.current !== 'ended'
      ) {
        showNotice('Un appel est déjà en cours.');
        return;
      }

      clearOverlayTimers();
      setCallEndInfo(null);

      const stream = await requestMicrophoneStream();
      if (!stream) return;

      localStreamRef.current = stream;
      pendingCandidatesRef.current = [];
      peerRoutingRef.current = target;
      setPeerNumber(target);
      setPeerName(null);
      peerNumberRef.current = target;
      peerNameRef.current = null;
      setCallState('calling');
      setIsMuted(false);
      setIsVideoEnabled(false);
      setHasRemoteVideo(false);
      setIsSpeakerOn(audioPrefsRef.current.speakerDefault);

      try {
        const pc = createPeerConnection(target, stream);
        const rawOffer = await pc.createOffer({
          offerToReceiveAudio: true,
        });
        const tunedOffer: RTCSessionDescriptionInit = {
          type: rawOffer.type,
          sdp: rawOffer.sdp
            ? optimizeOpusSdp(rawOffer.sdp, audioPrefsRef.current.lowDataMode)
            : rawOffer.sdp,
        };
        await pc.setLocalDescription(tunedOffer);
        await applyAudioBitrateLimit(pc, audioPrefsRef.current.lowDataMode);
        sendWs({
          type: 'call:offer',
          to: target,
          sdp: tunedOffer,
        });
      } catch (err) {
        console.error('Failed to initiate call:', err);
        showEndedOverlay({
          reason: 'error',
          title: 'Appel impossible',
          message: 'Impossible de démarrer l’appel vocal.',
        });
      }
    },
    [
      clearOverlayTimers,
      createPeerConnection,
      mobileNumber,
      requestMicrophoneStream,
      sendWs,
      showEndedOverlay,
      showNotice,
      worldNumber,
      wsConnected,
    ]
  );

  const acceptIncomingCall = useCallback(async () => {
    const from = peerRoutingRef.current || peerNumberRef.current;
    const offerSdp = pendingOfferRef.current;
    if (!from || !offerSdp) return;

    soundEngine.stopAllCallTones();
    const stream = await requestMicrophoneStream();
    if (!stream) {
      sendWs({ type: 'call:reject', to: from });
      cleanupCallMedia();
      return;
    }

    localStreamRef.current = stream;
    setIsMuted(false);
    setIsVideoEnabled(false);
    setHasRemoteVideo(false);
    setIsSpeakerOn(audioPrefsRef.current.speakerDefault);

    try {
      const pc = createPeerConnection(from, stream);
      await pc.setRemoteDescription(new RTCSessionDescription(offerSdp));
      await flushPendingCandidates(pc);
      const rawAnswer = await pc.createAnswer();
      const tunedAnswer: RTCSessionDescriptionInit = {
        type: rawAnswer.type,
        sdp: rawAnswer.sdp
          ? optimizeOpusSdp(rawAnswer.sdp, audioPrefsRef.current.lowDataMode)
          : rawAnswer.sdp,
      };
      await pc.setLocalDescription(tunedAnswer);
      await applyAudioBitrateLimit(pc, audioPrefsRef.current.lowDataMode);

      sendWs({
        type: 'call:answer',
        to: from,
        sdp: tunedAnswer,
      });

      setCallState('connected');
      startCallTimer();
      window.NetCallAndroid?.onCallConnected?.(
        peerNumberRef.current || from,
        peerNameRef.current || peerNumberRef.current || from
      );
    } catch (err) {
      console.error('Failed to accept incoming call:', err);
      sendWs({ type: 'call:reject', to: from });
      cleanupCallMedia();
      showNotice('Erreur lors de la prise d’appel.');
    }
  }, [
    cleanupCallMedia,
    createPeerConnection,
    flushPendingCandidates,
    requestMicrophoneStream,
    sendWs,
    showNotice,
    startCallTimer,
  ]);

  const rejectIncomingCall = useCallback(() => {
    const from = peerRoutingRef.current || peerNumberRef.current;
    if (from) {
      sendWs({ type: 'call:reject', to: from });
    }
    soundEngine.playHangupTone();
    cleanupCallMedia();
    void refreshHistory();
  }, [cleanupCallMedia, refreshHistory, sendWs]);

  const hangupCall = useCallback(() => {
    if (callStateRef.current === 'calling' || callStateRef.current === 'ringing') {
      sendWs({ type: 'call:cancel' });
    } else {
      sendWs({ type: 'call:hangup' });
    }
    soundEngine.playHangupTone();
    cleanupCallMedia();
    void refreshHistory();
  }, [cleanupCallMedia, refreshHistory, sendWs]);

  useEffect(() => {
    acceptIncomingCallRef.current = acceptIncomingCall;
  }, [acceptIncomingCall]);

  useEffect(() => {
    rejectIncomingCallRef.current = rejectIncomingCall;
  }, [rejectIncomingCall]);

  useEffect(() => {
    window.__netcallHandleAndroidAction = (action) => {
      if (action === 'accept') {
        void acceptIncomingCall();
      } else if (action === 'reject') {
        rejectIncomingCall();
      } else if (action === 'hangup') {
        hangupCall();
      }
    };
    return () => {
      delete window.__netcallHandleAndroidAction;
    };
  }, [acceptIncomingCall, hangupCall, rejectIncomingCall]);

  const toggleMute = useCallback(() => {
    if (!localStreamRef.current) return;
    const nextMuted = !isMuted;
    for (const track of localStreamRef.current.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    setIsMuted(nextMuted);
  }, [isMuted]);

  const toggleSpeaker = useCallback(() => {
    const next = !isSpeakerOn;
    setIsSpeakerOn(next);
    if (remoteAudioRef.current) {
      remoteAudioRef.current.volume = next ? 1 : 0.65;
    }
  }, [isSpeakerOn]);

  const toggleVideo = useCallback(async () => {
    const pc = pcRef.current;
    const target = peerRoutingRef.current || peerNumberRef.current;
    if (!pc || !target || callStateRef.current !== 'connected') return;

    if (isVideoEnabled) {
      if (videoSenderRef.current) {
        try {
          pc.removeTrack(videoSenderRef.current);
        } catch {
          // Ignore removeTrack error
        }
        videoSenderRef.current = null;
      }
      if (localVideoStreamRef.current) {
        for (const t of localVideoStreamRef.current.getTracks()) {
          t.stop();
        }
        localVideoStreamRef.current = null;
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = null;
      }
      setIsVideoEnabled(false);
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendWs({ type: 'call:renegotiate-offer', to: target, sdp: offer });
      } catch {
        // Ignore renegotiation error
      }
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      showNotice('Caméra non disponible sur cet appareil.');
      return;
    }

    try {
      const videoStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 480 },
          height: { ideal: 360 },
          frameRate: { ideal: 15, max: 20 },
          facingMode: 'user',
        },
        audio: false,
      });
      const videoTrack = videoStream.getVideoTracks()[0];
      if (!videoTrack) return;

      localVideoStreamRef.current = videoStream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = videoStream;
      }
      const sender = pc.addTrack(videoTrack, videoStream);
      videoSenderRef.current = sender;
      setIsVideoEnabled(true);

      const rawOffer = await pc.createOffer();
      const tunedOffer: RTCSessionDescriptionInit = {
        type: rawOffer.type,
        sdp: rawOffer.sdp
          ? optimizeOpusSdp(rawOffer.sdp, audioPrefsRef.current.lowDataMode)
          : rawOffer.sdp,
      };
      await pc.setLocalDescription(tunedOffer);
      sendWs({
        type: 'call:renegotiate-offer',
        to: target,
        sdp: tunedOffer,
      });
    } catch {
      showNotice('Autorisation caméra refusée ou indisponible.');
    }
  }, [isVideoEnabled, sendWs, showNotice]);

  const updateAudioPreferences = useCallback((next: AudioPreferences) => {
    setAudioPrefs(next);
    saveAudioPreferences(next);
    if (pcRef.current) {
      void applyAudioBitrateLimit(pcRef.current, next.lowDataMode);
    }
    fetch('/api/device/preferences', {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WorldCall',
      },
      body: JSON.stringify(next),
    }).catch(() => undefined);
  }, []);

  const syncMobileNumber = useCallback(
    async (rawMobile: string | null): Promise<boolean> => {
      try {
        const res = await fetch('/api/device/sync-mobile', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ mobileNumber: rawMobile || '' }),
        });
        const data = await res.json();
        if (!res.ok) {
          showNotice(data.error || 'Synchronisation impossible.');
          return false;
        }
        setMobileNumber(data.mobileNumber || null);
        setMobileVerified(false);
        void refreshContacts();
        void refreshHistory();
        showNotice(
          data.mobileNumber
            ? `Numéro ${data.mobileNumber} enregistré (pensez à le vérifier par code).`
            : 'Numéro portable dissocié.'
        );
        return true;
      } catch {
        showNotice('Erreur réseau lors de la synchronisation.');
        return false;
      }
    },
    [refreshContacts, refreshHistory, showNotice]
  );

  const requestPhoneVerification = useCallback(
    async (
      rawMobile: string
    ): Promise<{
      ok: boolean;
      mobileNumber?: string;
      verificationMode?: 'sms' | 'preview';
      previewCode?: string;
      error?: string;
    }> => {
      try {
        const res = await fetch('/api/device/request-verification', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ mobileNumber: rawMobile }),
        });
        const data = await res.json();
        if (!res.ok) {
          const msg = data.error || 'Envoi du code impossible.';
          showNotice(msg);
          return { ok: false, error: msg };
        }
        showNotice(
          data.verificationMode === 'sms'
            ? `Code envoyé par SMS au ${data.mobileNumber}.`
            : `Code généré pour ${data.mobileNumber}.`
        );
        return {
          ok: true,
          mobileNumber: data.mobileNumber,
          verificationMode: data.verificationMode,
          previewCode: data.previewCode,
        };
      } catch {
        showNotice('Erreur réseau lors de la demande de code.');
        return { ok: false, error: 'Erreur réseau.' };
      }
    },
    [showNotice]
  );

  const refreshReferral = useCallback(async () => {
    try {
      const res = await fetch('/api/device/referral', { credentials: 'include' });
      if (res.ok) {
        const data = (await res.json()) as ReferralInfo;
        setReferral(data);
      }
    } catch {
      // Ignore transient error
    }
  }, []);

  const applyReferral = useCallback(
    async (parrainNumber: string, parrainName?: string): Promise<boolean> => {
      try {
        const res = await fetch('/api/device/referral', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ parrainNumber, parrainName }),
        });
        const data = await res.json();
        if (!res.ok) {
          showNotice(data.error || 'Impossible d’enregistrer ce parrain.');
          return false;
        }
        if (data.referral) {
          setReferral(data.referral);
        }
        await refreshContacts();
        if (data.parrain) {
          const label =
            data.parrain.displayName ||
            data.parrain.mobileNumber ||
            data.parrain.worldNumber;
          setInvitedBanner({
            name: data.parrain.displayName || null,
            number: data.parrain.mobileNumber || data.parrain.worldNumber,
          });
          showNotice(`Parrain ajouté à vos contacts : ${label}`);
        }
        return true;
      } catch {
        showNotice('Erreur réseau lors de l’ajout du parrain.');
        return false;
      }
    },
    [refreshContacts, showNotice]
  );

  const verifyPhoneCode = useCallback(
    async (rawMobile: string, code: string): Promise<boolean> => {
      try {
        const res = await fetch('/api/device/verify-mobile', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ mobileNumber: rawMobile, code }),
        });
        const data = await res.json();
        if (!res.ok) {
          showNotice(data.error || 'Code de vérification invalide.');
          return false;
        }
        if (data.worldNumber) {
          setWorldNumber(data.worldNumber);
        }
        setMobileNumber(data.mobileNumber || null);
        setMobileVerified(true);
        if (typeof data.displayName === 'string' || data.displayName === null) {
          setDisplayName(data.displayName);
        }
        if (typeof data.shareStatus === 'boolean') {
          setShareStatus(data.shareStatus);
        }
        if (data.audioPrefs) {
          const validStyles = ['classic', 'melody', 'crystal', 'gentle'];
          const style = validStyles.includes(data.audioPrefs.ringtoneStyle)
            ? data.audioPrefs.ringtoneStyle
            : 'classic';
          const prefs: AudioPreferences = {
            ringtoneEnabled: data.audioPrefs.ringtoneEnabled !== false,
            ringtoneStyle: style,
            speakerDefault: Boolean(data.audioPrefs.speakerDefault),
            lowDataMode: data.audioPrefs.lowDataMode !== false,
          };
          setAudioPrefs(prefs);
          saveAudioPreferences(prefs);
          setIsSpeakerOn(prefs.speakerDefault);
        }
        if (data.referral) {
          setReferral(data.referral);
        }
        if (data.wakeToken && data.worldNumber) {
          window.NetCallAndroid?.syncSession?.(data.worldNumber, data.wakeToken);
        }
        if (data.wsTicket) {
          shouldReconnectRef.current = true;
          connectWebSocket(data.wsTicket, true);
        }
        void refreshContacts();
        void refreshFriends();
        void refreshHistory();
        void refreshBlocked();
        showNotice(
          data.reclaimed
            ? `Numéro ${data.mobileNumber} relié et restauré sur cet appareil.`
            : `Numéro ${data.mobileNumber} vérifié et activé sur NETCALL.`
        );
        return true;
      } catch {
        showNotice('Erreur réseau lors de la vérification.');
        return false;
      }
    },
    [
      connectWebSocket,
      refreshBlocked,
      refreshContacts,
      refreshFriends,
      refreshHistory,
      showNotice,
    ]
  );

  const updateProfile = useCallback(
    async (updates: {
      displayName?: string | null;
      shareStatus?: boolean;
    }): Promise<boolean> => {
      try {
        const res = await fetch('/api/device/profile', {
          method: 'PATCH',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify(updates),
        });
        const data = await res.json();
        if (!res.ok) {
          showNotice(data.error || 'Impossible de mettre à jour votre profil.');
          return false;
        }
        setDisplayName(data.displayName ?? null);
        setShareStatus(data.shareStatus !== false);
        showNotice('Profil et confidentialité mis à jour.');
        return true;
      } catch {
        showNotice('Erreur réseau lors de la mise à jour du profil.');
        return false;
      }
    },
    [showNotice]
  );

  const searchVerifiedUser = useCallback(
    async (query: string): Promise<VerifiedUserSearchResult | null> => {
      try {
        const res = await fetch('/api/friends/search', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ query }),
        });
        if (!res.ok) return null;
        return (await res.json()) as VerifiedUserSearchResult;
      } catch {
        return null;
      }
    },
    []
  );

  const sendFriendRequest = useCallback(
    async (targetNumber: string): Promise<boolean> => {
      try {
        const res = await fetch('/api/friends/request', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ targetNumber }),
        });
        const data = await res.json();
        if (!res.ok) {
          showNotice(data.error || 'Demande impossible.');
          return false;
        }
        await refreshFriends();
        await refreshContacts();
        showNotice(
          data.autoAccepted
            ? 'Vous êtes désormais amis sur NETCALL.'
            : 'Demande d’ajout envoyée.'
        );
        return true;
      } catch {
        showNotice('Erreur réseau lors de la demande.');
        return false;
      }
    },
    [refreshContacts, refreshFriends, showNotice]
  );

  const respondFriendRequest = useCallback(
    async (requestId: number, action: 'accept' | 'reject'): Promise<boolean> => {
      try {
        const res = await fetch(`/api/friends/${requestId}/respond`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ action }),
        });
        if (!res.ok) {
          showNotice('Impossible de traiter cette demande.');
          return false;
        }
        await refreshFriends();
        await refreshContacts();
        showNotice(
          action === 'accept' ? 'Ami ajouté à votre répertoire NETCALL.' : 'Demande refusée.'
        );
        return true;
      } catch {
        showNotice('Erreur réseau.');
        return false;
      }
    },
    [refreshContacts, refreshFriends, showNotice]
  );

  const removeFriend = useCallback(
    async (peerWorldNumber: string): Promise<boolean> => {
      try {
        const res = await fetch(
          `/api/friends/${encodeURIComponent(peerWorldNumber)}`,
          {
            method: 'DELETE',
            credentials: 'include',
            headers: { 'X-Requested-With': 'WorldCall' },
          }
        );
        if (!res.ok) return false;
        await refreshFriends();
        await refreshContacts();
        showNotice('Ami retiré.');
        return true;
      } catch {
        showNotice('Erreur réseau.');
        return false;
      }
    },
    [refreshContacts, refreshFriends, showNotice]
  );

  const reportAbuse = useCallback(
    async (
      targetNumber: string,
      reason: string,
      details?: string,
      alsoBlock = false
    ): Promise<boolean> => {
      try {
        const res = await fetch('/api/reports', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ targetNumber, reason, details, alsoBlock }),
        });
        const data = await res.json();
        if (!res.ok) {
          showNotice(data.error || 'Signalement impossible.');
          return false;
        }
        if (alsoBlock) {
          await refreshBlocked();
        }
        showNotice(
          alsoBlock
            ? 'Signalement envoyé et numéro bloqué.'
            : 'Signalement envoyé à la modération NETCALL.'
        );
        return true;
      } catch {
        showNotice('Erreur réseau lors du signalement.');
        return false;
      }
    },
    [refreshBlocked, showNotice]
  );

  const saveContact = useCallback(
    async (name: string, number: string, isFavorite: boolean): Promise<boolean> => {
      try {
        const res = await fetch('/api/contacts', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ name, number, isFavorite }),
        });
        const data = await res.json();
        if (!res.ok || !data.contact) {
          showNotice(data.error || 'Impossible d’enregistrer le contact.');
          return false;
        }
        await refreshContacts();
        showNotice(`Contact « ${name} » enregistré.`);
        return true;
      } catch {
        showNotice('Erreur réseau lors de la sauvegarde.');
        return false;
      }
    },
    [refreshContacts, showNotice]
  );

  const updateContact = useCallback(
    async (
      id: string,
      name: string,
      number: string,
      isFavorite: boolean
    ): Promise<boolean> => {
      try {
        const res = await fetch(`/api/contacts/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ name, number, isFavorite }),
        });
        const data = await res.json();
        if (!res.ok) {
          showNotice(data.error || 'Modification impossible.');
          return false;
        }
        await refreshContacts();
        showNotice('Contact mis à jour.');
        return true;
      } catch {
        showNotice('Erreur réseau lors de la mise à jour.');
        return false;
      }
    },
    [refreshContacts, showNotice]
  );

  const toggleFavoriteContact = useCallback(
    async (id: string) => {
      const target = contacts.find((c) => c.id === id);
      if (!target) return;
      const nextFav = !target.isFavorite;
      setContacts((prev) =>
        prev.map((c) => (c.id === id ? { ...c, isFavorite: nextFav } : c))
      );
      try {
        const res = await fetch(`/api/contacts/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ isFavorite: nextFav }),
        });
        if (res.ok) {
          await refreshContacts();
        }
      } catch {
        // Ignore transient network errors
      }
    },
    [contacts, refreshContacts]
  );

  const deleteContact = useCallback(
    async (id: string) => {
      try {
        const res = await fetch(`/api/contacts/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: { 'X-Requested-With': 'WorldCall' },
        });
        if (res.ok) {
          await refreshContacts();
          showNotice('Contact supprimé.');
        }
      } catch {
        showNotice('Erreur réseau lors de la suppression.');
      }
    },
    [refreshContacts, showNotice]
  );

  const importContacts = useCallback(
    async (items: Array<{ name: string; number: string }>) => {
      if (items.length === 0) return;
      try {
        const res = await fetch('/api/contacts/bulk', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ contacts: items }),
        });
        const data = await res.json();
        if (!res.ok) {
          showNotice(data.error || 'Importation impossible.');
          return;
        }
        const list: Contact[] = Array.isArray(data.contacts) ? data.contacts : [];
        setContacts(list);
        saveLocalContacts(list);
        const linkedCount = list.filter((c) => c.isOnWorldCall).length;
        const addedCount = Number(data.importedCount || 0);
        showNotice(
          `${addedCount} contact${addedCount > 1 ? 's' : ''} enregistré${addedCount > 1 ? 's' : ''} · ${linkedCount} sur NETCALL.`
        );
      } catch {
        showNotice('Erreur réseau lors de l’importation.');
      }
    },
    [showNotice]
  );

  const checkDialTarget = useCallback(
    async (target: string): Promise<DialTargetStatus | null> => {
      try {
        const res = await fetch(
          `/api/directory/check/${encodeURIComponent(target)}`,
          { credentials: 'include' }
        );
        if (!res.ok) return null;
        return (await res.json()) as DialTargetStatus;
      } catch {
        return null;
      }
    },
    []
  );

  const matchPhoneContacts = useCallback(
    async (
      phones: string[]
    ): Promise<
      Array<{ worldNumber: string; mobileNumber: string; isOnline: boolean }>
    > => {
      if (phones.length === 0) return [];
      try {
        const res = await fetch('/api/directory/match-phones', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ phones }),
        });
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data.matches) ? data.matches : [];
      } catch {
        return [];
      }
    },
    []
  );

  const blockNumber = useCallback(
    async (rawTarget: string, reason?: string) => {
      const target = normalizeDialTarget(rawTarget);
      if (!isValidDialTarget(target)) {
        showNotice('Numéro invalide.');
        return false;
      }
      try {
        const res = await fetch('/api/blocked', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({ targetNumber: target, reason }),
        });
        if (!res.ok) {
          const data = await res.json();
          showNotice(data.error || 'Blocage impossible.');
          return false;
        }
        await refreshBlocked();
        showNotice(`Le numéro ${target} a été bloqué.`);
        return true;
      } catch {
        showNotice('Erreur réseau lors du blocage.');
        return false;
      }
    },
    [refreshBlocked, showNotice]
  );

  const unblockNumber = useCallback(
    async (target: string) => {
      try {
        const res = await fetch(`/api/blocked/${encodeURIComponent(target)}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: { 'X-Requested-With': 'WorldCall' },
        });
        if (res.ok) {
          await refreshBlocked();
          showNotice('Numéro débloqué.');
        }
      } catch {
        showNotice('Erreur réseau lors du déblocage.');
      }
    },
    [refreshBlocked, showNotice]
  );

  const regenerateRecoveryCode = useCallback(async (): Promise<string | null> => {
    try {
      const res = await fetch('/api/device/regenerate-recovery', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'WorldCall' },
      });
      const data = await res.json();
      if (res.ok && data.recoveryCode) {
        setRecoveryCode(data.recoveryCode);
        showNotice('Nouveau code de récupération généré.');
        return data.recoveryCode;
      }
      showNotice(data.error || 'Impossible de générer le code.');
      return null;
    } catch {
      showNotice('Erreur réseau.');
      return null;
    }
  }, [showNotice]);

  const recoverAccount = useCallback(
    async (targetNumber: string, code: string): Promise<boolean> => {
      try {
        const res = await fetch('/api/device/recover', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
          body: JSON.stringify({
            worldNumber: normalizeDialTarget(targetNumber),
            recoveryCode: code.trim(),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          showNotice(data.error || 'Échec de la récupération.');
          return false;
        }
        setWorldNumber(data.worldNumber);
        setMobileNumber(data.mobileNumber || null);
        setDisplayName(data.displayName || null);
        setMobileVerified(Boolean(data.mobileVerified));
        setShareStatus(data.shareStatus !== false);
        if (data.audioPrefs) {
          const validStyles = ['classic', 'melody', 'crystal', 'gentle'];
          const style = validStyles.includes(data.audioPrefs.ringtoneStyle)
            ? data.audioPrefs.ringtoneStyle
            : 'classic';
          const prefs: AudioPreferences = {
            ringtoneEnabled: data.audioPrefs.ringtoneEnabled !== false,
            ringtoneStyle: style,
            speakerDefault: Boolean(data.audioPrefs.speakerDefault),
            lowDataMode: data.audioPrefs.lowDataMode !== false,
          };
          setAudioPrefs(prefs);
          saveAudioPreferences(prefs);
          setIsSpeakerOn(prefs.speakerDefault);
        }
        if (data.referral) {
          setReferral(data.referral);
        }
        setRecoveryCode(null);
        setIsSuspended(false);
        localStorage.setItem(`worldcall_migrated_${data.worldNumber}`, '1');
        shouldReconnectRef.current = true;
        if (data.wakeToken && data.worldNumber) {
          window.NetCallAndroid?.syncSession?.(data.worldNumber, data.wakeToken);
        }
        connectWebSocket(data.wsTicket, true);
        void refreshContacts();
        void refreshFriends();
        void refreshHistory();
        void refreshBlocked();
        showNotice(
          `Ligne ${data.mobileNumber || data.worldNumber} restaurée avec ses données.`
        );
        return true;
      } catch {
        showNotice('Erreur réseau lors de la récupération.');
        return false;
      }
    },
    [
      connectWebSocket,
      refreshBlocked,
      refreshContacts,
      refreshFriends,
      refreshHistory,
      showNotice,
    ]
  );

  return {
    worldNumber,
    mobileNumber,
    displayName,
    mobileVerified,
    shareStatus,
    recoveryCode,
    isInitializing,
    isSuspended,
    wsConnected,
    sessionConflict,
    statusNotice,
    callState,
    peerNumber,
    peerName,
    callEndInfo,
    callSeconds,
    callStats,
    lastCallBytes,
    isMuted,
    isSpeakerOn,
    isVideoEnabled,
    hasRemoteVideo,
    micStatus,
    notificationPermission,
    audioPrefs,
    contacts,
    friends,
    pendingIncomingFriends,
    pendingOutgoingFriends,
    history,
    unseenMissedCount,
    blockedNumbers,
    referral,
    invitedBanner,
    dismissInvitedBanner: () => setInvitedBanner(null),
    remoteAudioRef,
    localVideoRef,
    remoteVideoRef,
    startCall,
    acceptIncomingCall,
    rejectIncomingCall,
    hangupCall,
    dismissEndedCall: cleanupCallMedia,
    toggleMute,
    toggleSpeaker,
    toggleVideo,
    updateAudioPreferences,
    checkMicPermission,
    requestNotificationPermission,
    takeOverSession,
    refreshContacts,
    refreshFriends,
    searchVerifiedUser,
    sendFriendRequest,
    respondFriendRequest,
    removeFriend,
    saveContact,
    updateContact,
    deleteContact,
    toggleFavoriteContact,
    importContacts,
    checkDialTarget,
    refreshHistory,
    markMissedCallsSeen,
    refreshBlocked,
    refreshReferral,
    applyReferral,
    syncMobileNumber,
    requestPhoneVerification,
    verifyPhoneCode,
    updateProfile,
    reportAbuse,
    matchPhoneContacts,
    blockNumber,
    unblockNumber,
    regenerateRecoveryCode,
    recoverAccount,
    showNotice,
  };
}
