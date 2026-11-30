import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioPreferences,
  BlockedNumberItem,
  CallLogItem,
  CallState,
} from '../types/worldcall.ts';
import { soundEngine } from '../utils/audio.ts';
import {
  isValidWorldNumber,
  loadAudioPreferences,
  normalizeWorldNumber,
  saveAudioPreferences,
} from '../utils/storage.ts';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function optimizeOpusSdp(sdp: string, lowDataMode: boolean): string {
  const maxBitrate = lowDataMode ? 16000 : 32000;
  const ptime = lowDataMode ? 40 : 20;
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
          const base = line.replace(/;?maxaveragebitrate=\d+/g, '')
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
  const maxBitrate = lowDataMode ? 16000 : 32000;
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

export type MicStatus = 'unknown' | 'granted' | 'denied' | 'prompt';

export function useWorldCall() {
  const [worldNumber, setWorldNumber] = useState<string | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [isSuspended, setIsSuspended] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [sessionConflict, setSessionConflict] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [callState, setCallState] = useState<CallState>('idle');
  const [peerNumber, setPeerNumber] = useState<string | null>(null);
  const [callSeconds, setCallSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [audioPrefs, setAudioPrefs] = useState<AudioPreferences>(() =>
    loadAudioPreferences()
  );
  const [isSpeakerOn, setIsSpeakerOn] = useState<boolean>(
    () => loadAudioPreferences().speakerDefault
  );
  const [micStatus, setMicStatus] = useState<MicStatus>('unknown');

  const [history, setHistory] = useState<CallLogItem[]>([]);
  const [blockedNumbers, setBlockedNumbers] = useState<BlockedNumberItem[]>([]);

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingOfferRef = useRef<RTCSessionDescriptionInit | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const peerNumberRef = useRef<string | null>(null);
  const callStateRef = useRef<CallState>('idle');
  const callTimerRef = useRef<number | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const shouldReconnectRef = useRef(true);
  const audioPrefsRef = useRef(audioPrefs);

  useEffect(() => {
    audioPrefsRef.current = audioPrefs;
  }, [audioPrefs]);

  useEffect(() => {
    peerNumberRef.current = peerNumber;
  }, [peerNumber]);

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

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
  }, []);

  const startCallTimer = useCallback(() => {
    stopCallTimer();
    setCallSeconds(0);
    callTimerRef.current = window.setInterval(() => {
      setCallSeconds((prev) => prev + 1);
    }, 1000);
  }, [stopCallTimer]);

  const cleanupCallMedia = useCallback(() => {
    soundEngine.stopAllCallTones();
    stopCallTimer();

    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }

    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }

    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }

    pendingOfferRef.current = null;
    pendingCandidatesRef.current = [];
    setIsMuted(false);
    setCallSeconds(0);
    setCallState('idle');
    setPeerNumber(null);
    peerNumberRef.current = null;
  }, [stopCallTimer]);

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
          setWsConnected(true);
          setSessionConflict(null);
          heartbeatRef.current = window.setInterval(() => {
            if (typeof navigator !== 'undefined' && !navigator.onLine) return;
            if (typeof document !== 'undefined' && document.hidden) return;
            sendWs({ type: 'ping' });
          }, 45_000);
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
          showNotice('Ce numéro WORLD CALL a été suspendu.');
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

        if (type === 'call:ringing') {
          setCallState('ringing');
          soundEngine.startRingback();
          return;
        }

        if (type === 'call:incoming') {
          const from = typeof msg.from === 'string' ? msg.from : '';
          const sdp = msg.sdp as RTCSessionDescriptionInit | undefined;
          if (!from || !sdp) return;

          if (callStateRef.current !== 'idle') {
            sendWs({ type: 'call:reject', to: from });
            return;
          }

          pendingOfferRef.current = sdp;
          pendingCandidatesRef.current = [];
          setPeerNumber(from);
          peerNumberRef.current = from;
          setCallState('incoming');
          if (audioPrefsRef.current.ringtoneEnabled) {
            soundEngine.startRingtone();
          }
          return;
        }

        if (type === 'call:answered') {
          const sdp = msg.sdp as RTCSessionDescriptionInit | undefined;
          if (!pcRef.current || !sdp) return;
          soundEngine.stopAllCallTones();
          try {
            await pcRef.current.setRemoteDescription(
              new RTCSessionDescription(sdp)
            );
            await flushPendingCandidates(pcRef.current);
            setCallState('connected');
            startCallTimer();
          } catch (err) {
            console.error('Error applying answer SDP:', err);
            cleanupCallMedia();
            showNotice('Erreur de connexion audio WebRTC.');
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
          soundEngine.playHangupTone();
          cleanupCallMedia();
          refreshHistory();
          const fallback =
            type === 'call:rejected'
              ? 'Appel refusé par le correspondant.'
              : type === 'call:busy'
                ? 'Ligne occupée.'
                : 'Correspondant indisponible.';
          showNotice(typeof msg.message === 'string' ? msg.message : fallback);
          return;
        }

        if (type === 'call:ended') {
          soundEngine.playHangupTone();
          cleanupCallMedia();
          refreshHistory();
          showNotice('Appel terminé.');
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
                if (data.wsTicket) {
                  connectWebSocket(data.wsTicket, false);
                }
              }
            } catch {
              // Retry handled on next cycle
            }
          }, 5000);
        }
      };
    },
    [
      cleanupCallMedia,
      flushPendingCandidates,
      refreshHistory,
      sendWs,
      showNotice,
      startCallTimer,
    ]
  );

  useEffect(() => {
    let active = true;

    async function initDevice() {
      try {
        const res = await fetch('/api/device/init', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldCall',
          },
        });
        const data = await res.json();
        if (!active) return;

        if (res.status === 403 && data.isSuspended) {
          setWorldNumber(data.worldNumber || null);
          setIsSuspended(true);
          setIsInitializing(false);
          return;
        }

        if (!res.ok) {
          showNotice(data.error || 'Erreur d’initialisation.');
          setIsInitializing(false);
          return;
        }

        setWorldNumber(data.worldNumber);
        if (data.recoveryCode) {
          setRecoveryCode(data.recoveryCode);
        }
        setIsSuspended(false);
        shouldReconnectRef.current = true;
        connectWebSocket(data.wsTicket, false);
        refreshHistory();
        refreshBlocked();
      } catch {
        if (active) {
          showNotice('Connexion au serveur WORLD CALL impossible.');
        }
      } finally {
        if (active) setIsInitializing(false);
      }
    }

    initDevice();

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
        if (remoteAudioRef.current && remoteStream) {
          remoteAudioRef.current.srcObject = remoteStream;
          remoteAudioRef.current.volume = isSpeakerOn ? 1 : 0.72;
          remoteAudioRef.current.play().catch(() => undefined);
        }
      };

      pc.onconnectionstatechange = () => {
        if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'disconnected'
        ) {
          if (callStateRef.current === 'connected') {
            sendWs({ type: 'call:hangup' });
            cleanupCallMedia();
            refreshHistory();
            showNotice('Connexion audio interrompue.');
          }
        }
      };

      return pc;
    },
    [cleanupCallMedia, isSpeakerOn, refreshHistory, sendWs, showNotice]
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

  const startCall = useCallback(
    async (rawTarget: string) => {
      const target = normalizeWorldNumber(rawTarget);
      if (!isValidWorldNumber(target)) {
        showNotice('Format invalide. Exemple : 100001A');
        return;
      }
      if (!worldNumber) {
        showNotice('Votre numéro WORLD CALL est en cours de chargement.');
        return;
      }
      if (target === worldNumber) {
        showNotice('Vous ne pouvez pas appeler votre propre numéro.');
        return;
      }
      if (!wsConnected) {
        showNotice('Ligne hors ligne. Reconnexion en cours...');
        return;
      }
      if (callStateRef.current !== 'idle') {
        showNotice('Un appel est déjà en cours.');
        return;
      }

      const stream = await requestMicrophoneStream();
      if (!stream) return;

      localStreamRef.current = stream;
      pendingCandidatesRef.current = [];
      setPeerNumber(target);
      peerNumberRef.current = target;
      setCallState('calling');
      setIsMuted(false);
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
        cleanupCallMedia();
        showNotice('Impossible de démarrer l’appel vocal.');
      }
    },
    [
      cleanupCallMedia,
      createPeerConnection,
      requestMicrophoneStream,
      sendWs,
      showNotice,
      worldNumber,
      wsConnected,
    ]
  );

  const acceptIncomingCall = useCallback(async () => {
    const from = peerNumberRef.current;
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
    const from = peerNumberRef.current;
    if (from) {
      sendWs({ type: 'call:reject', to: from });
    }
    soundEngine.playHangupTone();
    cleanupCallMedia();
    refreshHistory();
  }, [cleanupCallMedia, refreshHistory, sendWs]);

  const hangupCall = useCallback(() => {
    if (callStateRef.current === 'calling' || callStateRef.current === 'ringing') {
      sendWs({ type: 'call:cancel' });
    } else {
      sendWs({ type: 'call:hangup' });
    }
    soundEngine.playHangupTone();
    cleanupCallMedia();
    refreshHistory();
  }, [cleanupCallMedia, refreshHistory, sendWs]);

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

  const updateAudioPreferences = useCallback((next: AudioPreferences) => {
    setAudioPrefs(next);
    saveAudioPreferences(next);
    if (pcRef.current) {
      applyAudioBitrateLimit(pcRef.current, next.lowDataMode);
    }
  }, []);

  const blockNumber = useCallback(
    async (rawTarget: string, reason?: string) => {
      const target = normalizeWorldNumber(rawTarget);
      if (!isValidWorldNumber(target)) {
        showNotice('Numéro WORLD CALL invalide.');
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
          showNotice(`Le numéro ${target} a été débloqué.`);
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
            worldNumber: normalizeWorldNumber(targetNumber),
            recoveryCode: code.trim(),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          showNotice(data.error || 'Échec de la récupération.');
          return false;
        }
        setWorldNumber(data.worldNumber);
        setRecoveryCode(null);
        setIsSuspended(false);
        shouldReconnectRef.current = true;
        connectWebSocket(data.wsTicket, true);
        refreshHistory();
        refreshBlocked();
        showNotice(`Numéro ${data.worldNumber} restauré sur cet appareil.`);
        return true;
      } catch {
        showNotice('Erreur réseau lors de la récupération.');
        return false;
      }
    },
    [connectWebSocket, refreshBlocked, refreshHistory, showNotice]
  );

  return {
    worldNumber,
    recoveryCode,
    isInitializing,
    isSuspended,
    wsConnected,
    sessionConflict,
    statusNotice,
    callState,
    peerNumber,
    callSeconds,
    isMuted,
    isSpeakerOn,
    micStatus,
    audioPrefs,
    history,
    blockedNumbers,
    remoteAudioRef,
    startCall,
    acceptIncomingCall,
    rejectIncomingCall,
    hangupCall,
    toggleMute,
    toggleSpeaker,
    updateAudioPreferences,
    checkMicPermission,
    takeOverSession,
    refreshHistory,
    refreshBlocked,
    blockNumber,
    unblockNumber,
    regenerateRecoveryCode,
    recoverAccount,
    showNotice,
  };
}
