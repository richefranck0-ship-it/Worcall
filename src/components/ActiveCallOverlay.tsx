import { RefObject, useState } from 'react';
import {
  AlertCircle,
  Flag,
  Grid3X3,
  Mic,
  MicOff,
  Phone,
  PhoneMissed,
  PhoneOff,
  RotateCcw,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CallEndInfo,
  CallState,
  CallStatsSnapshot,
  Contact,
} from '../types/worldcall.ts';
import { soundEngine } from '../utils/audio.ts';
import { formatDuration, numbersMatch } from '../utils/storage.ts';

interface ActiveCallOverlayProps {
  callState: CallState;
  peerNumber: string | null;
  peerName: string | null;
  callEndInfo: CallEndInfo | null;
  callSeconds: number;
  callStats: CallStatsSnapshot | null;
  isMuted: boolean;
  isSpeakerOn: boolean;
  isVideoEnabled: boolean;
  hasRemoteVideo: boolean;
  localVideoRef: RefObject<HTMLVideoElement | null>;
  remoteVideoRef: RefObject<HTMLVideoElement | null>;
  contacts: Contact[];
  onAccept: () => void;
  onReject: () => void;
  onHangup: () => void;
  onDismiss: () => void;
  onRetry: (target: string) => void;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
  onToggleVideo: () => void;
  onReportNumber: (number: string) => void;
}

function formatBytesMeasured(totalBytes: number): string {
  if (totalBytes < 1024) return `${totalBytes} o`;
  if (totalBytes < 1024 * 1024) return `${Math.round(totalBytes / 1024)} Ko`;
  return `${(totalBytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function ActiveCallOverlay({
  callState,
  peerNumber,
  peerName,
  callEndInfo,
  callSeconds,
  callStats,
  isMuted,
  isSpeakerOn,
  isVideoEnabled,
  hasRemoteVideo,
  localVideoRef,
  remoteVideoRef,
  contacts,
  onAccept,
  onReject,
  onHangup,
  onDismiss,
  onRetry,
  onToggleMute,
  onToggleSpeaker,
  onToggleVideo,
  onReportNumber,
}: ActiveCallOverlayProps) {
  const [showDtmf, setShowDtmf] = useState(false);

  if (callState === 'idle') return null;

  const matchedContact = peerNumber
    ? contacts.find((c) => numbersMatch(c.number, peerNumber))
    : null;

  const displayName =
    matchedContact?.name || peerName || peerNumber || 'Inconnu';
  const initialsSource = matchedContact?.name || peerName;
  const initials = initialsSource
    ? initialsSource
        .split(' ')
        .map((p) => p[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : 'NC';

  const isEnded = callState === 'ended';
  const isNotFound = callEndInfo?.reason === 'not_found';

  const statusLabel = isEnded
    ? callEndInfo?.hasVoiceNotice
      ? 'Annonce vocale'
      : callEndInfo?.title || 'Appel terminé'
    : callState === 'incoming'
      ? 'Appel vocal entrant...'
      : callState === 'calling'
        ? 'Connexion en cours...'
        : callState === 'ringing'
          ? 'Sonnerie en cours...'
          : formatDuration(callSeconds);

  const measuredBytes = callStats
    ? callStats.bytesSent + callStats.bytesReceived
    : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Appel NETCALL"
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-[#060E20] px-6 py-8 text-white overflow-y-auto"
    >
      {/* Top Info */}
      <div className="flex flex-col items-center text-center mt-2 max-w-sm w-full">
        <p className="text-xs font-semibold tracking-wider text-blue-300">
          NETCALL · WEBRTC CHIFFRÉ
        </p>

        {callState === 'connected' && callStats && (
          <p className="mt-1.5 font-mono text-[11px] text-slate-300 tabular-nums">
            Données mesurées : {formatBytesMeasured(measuredBytes)} ·{' '}
            {callStats.bitrateKbps} kbps ({callStats.networkType})
          </p>
        )}

        {/* Optional Video Area (only mounted/visible when video is active) */}
        {(isVideoEnabled || hasRemoteVideo) && callState === 'connected' ? (
          <div className="relative mt-4 w-full aspect-video overflow-hidden rounded-2xl border border-white/15 bg-black shadow-xl">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="h-full w-full object-cover"
            />
            {isVideoEnabled && (
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className="absolute bottom-2.5 right-2.5 h-24 w-18 rounded-xl border border-white/30 bg-slate-900 object-cover shadow-lg"
              />
            )}
          </div>
        ) : isEnded ? (
          <div
            className={`mt-7 flex h-24 w-24 items-center justify-center rounded-full border shadow-xl ${
              isNotFound
                ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                : 'bg-red-500/15 border-red-400/40 text-red-300'
            }`}
          >
            {isNotFound ? (
              <AlertCircle className="h-10 w-10" />
            ) : (
              <PhoneMissed className="h-10 w-10" />
            )}
          </div>
        ) : (
          <div className="mt-7 flex h-24 w-24 items-center justify-center rounded-full bg-[#11224D] border border-blue-400/30 text-2xl font-bold text-white shadow-xl">
            {initials}
          </div>
        )}

        <h2 className="mt-5 text-2xl sm:text-3xl font-bold tracking-tight text-white break-all">
          {displayName}
        </h2>

        {(matchedContact || peerName) && peerNumber && (
          <p className="mt-1 font-mono text-sm font-medium text-blue-200 tabular-nums">
            {peerNumber}
          </p>
        )}

        <p
          className={`mt-2.5 text-lg font-semibold ${
            isEnded
              ? isNotFound
                ? 'text-amber-300'
                : 'text-red-300'
              : callState === 'connected'
                ? 'font-mono tabular-nums text-emerald-400'
                : 'font-mono tabular-nums text-blue-200'
          }`}
        >
          {statusLabel}
        </p>

        {isEnded && callEndInfo?.hasVoiceNotice && (
          <div
            className={`mt-4 inline-flex items-center justify-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold ${
              isNotFound
                ? 'border-amber-400/30 bg-amber-500/10 text-amber-200'
                : 'border-white/15 bg-white/10 text-blue-200'
            }`}
          >
            <Volume2 className="h-4 w-4 animate-pulse" />
            <span>Message vocal en cours</span>
          </div>
        )}
      </div>

      {/* Optional In-Call DTMF Pad */}
      {showDtmf && callState === 'connected' && (
        <div className="grid w-full max-w-[280px] grid-cols-3 gap-3 my-3">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].map(
            (key) => (
              <button
                key={key}
                type="button"
                onClick={() => soundEngine.playDtmf(key)}
                className="flex h-12 items-center justify-center rounded-full bg-white/10 font-mono text-lg font-bold text-white hover:bg-white/20 active:scale-95"
              >
                {key}
              </button>
            )
          )}
        </div>
      )}

      {/* Call Action Controls (Zero Ads!) */}
      <div className="w-full max-w-sm pb-4 mt-4">
        {isEnded ? (
          <div className="space-y-3">
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={onDismiss}
                className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-white/15 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/25 active:scale-[0.98]"
              >
                <X className="h-4 w-4" />
                <span>Fermer</span>
              </button>

              {!isNotFound && peerNumber && (
                <button
                  type="button"
                  onClick={() => onRetry(peerNumber)}
                  className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-[#1D6BFF] px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/30 transition-colors hover:bg-[#1557D6] active:scale-[0.98]"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Rappeler</span>
                </button>
              )}
            </div>

            {!isNotFound && peerNumber && (
              <button
                type="button"
                onClick={() => {
                  const target = peerNumber;
                  onDismiss();
                  onReportNumber(target);
                }}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-white/15 text-xs font-medium text-slate-300 hover:bg-white/10"
              >
                <Flag className="h-3.5 w-3.5 text-amber-300" />
                <span>Signaler ce correspondant</span>
              </button>
            )}
          </div>
        ) : callState === 'incoming' ? (
          <div className="flex items-center justify-around gap-6">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onReject}
                aria-label="Refuser l'appel"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-white shadow-lg shadow-red-600/30 transition-transform hover:bg-red-700 active:scale-95"
              >
                <PhoneOff className="h-7 w-7" />
              </button>
              <span className="text-xs font-semibold text-slate-300">
                Refuser
              </span>
            </div>

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onAccept}
                aria-label="Répondre à l'appel"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/30 transition-transform hover:bg-emerald-600 active:scale-95"
              >
                <Phone className="h-7 w-7" />
              </button>
              <span className="text-xs font-semibold text-slate-300">
                Répondre
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-7">
            <div className="grid grid-cols-4 gap-3">
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={isMuted ? 'Activer le micro' : 'Couper le micro'}
                  className={`flex h-13 w-13 items-center justify-center rounded-full transition-colors ${
                    isMuted
                      ? 'bg-white text-[#071026]'
                      : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {isMuted ? (
                    <MicOff className="h-5 w-5" />
                  ) : (
                    <Mic className="h-5 w-5" />
                  )}
                </button>
                <span className="text-[11px] font-medium text-slate-300">
                  {isMuted ? 'Muet' : 'Micro'}
                </span>
              </div>

              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowDtmf((v) => !v)}
                  disabled={callState !== 'connected'}
                  aria-label="Clavier"
                  className={`flex h-13 w-13 items-center justify-center rounded-full transition-colors ${
                    showDtmf
                      ? 'bg-white text-[#071026]'
                      : 'bg-white/15 text-white hover:bg-white/25 disabled:opacity-40'
                  }`}
                >
                  <Grid3X3 className="h-5 w-5" />
                </button>
                <span className="text-[11px] font-medium text-slate-300">
                  Clavier
                </span>
              </div>

              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleSpeaker}
                  aria-label="Haut-parleur"
                  className={`flex h-13 w-13 items-center justify-center rounded-full transition-colors ${
                    isSpeakerOn
                      ? 'bg-[#1D6BFF] text-white'
                      : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {isSpeakerOn ? (
                    <Volume2 className="h-5 w-5" />
                  ) : (
                    <VolumeX className="h-5 w-5" />
                  )}
                </button>
                <span className="text-[11px] font-medium text-slate-300">
                  Audio
                </span>
              </div>

              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleVideo}
                  disabled={callState !== 'connected'}
                  aria-label={isVideoEnabled ? 'Couper la vidéo' : 'Activer la vidéo'}
                  className={`flex h-13 w-13 items-center justify-center rounded-full transition-colors ${
                    isVideoEnabled
                      ? 'bg-[#1D6BFF] text-white'
                      : 'bg-white/15 text-white hover:bg-white/25 disabled:opacity-40'
                  }`}
                >
                  {isVideoEnabled ? (
                    <Video className="h-5 w-5" />
                  ) : (
                    <VideoOff className="h-5 w-5" />
                  )}
                </button>
                <span className="text-[11px] font-medium text-slate-300">
                  Vidéo
                </span>
              </div>
            </div>

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onHangup}
                aria-label="Raccrocher"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-white shadow-lg shadow-red-600/35 transition-transform hover:bg-red-700 active:scale-95"
              >
                <PhoneOff className="h-7 w-7" />
              </button>
              <span className="text-xs font-semibold text-slate-300">
                Raccrocher
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
