import { useState } from 'react';
import {
  Grid3X3,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { CallState, Contact } from '../types/worldcall.ts';
import { soundEngine } from '../utils/audio.ts';
import { formatDuration, normalizeWorldNumber } from '../utils/storage.ts';

interface ActiveCallOverlayProps {
  callState: CallState;
  peerNumber: string | null;
  callSeconds: number;
  isMuted: boolean;
  isSpeakerOn: boolean;
  contacts: Contact[];
  onAccept: () => void;
  onReject: () => void;
  onHangup: () => void;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
}

export function ActiveCallOverlay({
  callState,
  peerNumber,
  callSeconds,
  isMuted,
  isSpeakerOn,
  contacts,
  onAccept,
  onReject,
  onHangup,
  onToggleMute,
  onToggleSpeaker,
}: ActiveCallOverlayProps) {
  const [showDtmf, setShowDtmf] = useState(false);

  if (callState === 'idle') return null;

  const matchedContact = peerNumber
    ? contacts.find(
        (c) => normalizeWorldNumber(c.number) === normalizeWorldNumber(peerNumber)
      )
    : null;

  const displayName = matchedContact ? matchedContact.name : peerNumber || 'Inconnu';
  const initials = matchedContact
    ? matchedContact.name
        .split(' ')
        .map((p) => p[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : 'WC';

  const statusLabel =
    callState === 'incoming'
      ? 'Appel vocal entrant...'
      : callState === 'calling'
        ? 'Connexion en cours...'
        : callState === 'ringing'
          ? 'Sonnerie en cours...'
          : formatDuration(callSeconds);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Appel vocal WORLD CALL"
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-[#060E20] px-6 py-10 text-white"
    >
      {/* Top Info */}
      <div className="flex flex-col items-center text-center mt-4">
        <p className="text-xs font-semibold tracking-wider text-blue-300">
          WORLD CALL · AUDIO HD CHIFFRÉ WEBRTC
        </p>

        <div className="mt-8 flex h-24 w-24 items-center justify-center rounded-full bg-[#11224D] border border-blue-400/30 text-2xl font-bold text-white shadow-xl">
          {initials}
        </div>

        <h2 className="mt-6 text-2xl sm:text-3xl font-bold tracking-tight text-white">
          {displayName}
        </h2>

        {matchedContact && peerNumber && (
          <p className="mt-1 font-mono text-sm font-medium text-blue-200 tabular-nums">
            {peerNumber}
          </p>
        )}

        <p
          className={`mt-3 font-mono text-lg font-semibold tabular-nums ${
            callState === 'connected' ? 'text-emerald-400' : 'text-blue-200'
          }`}
        >
          {statusLabel}
        </p>
      </div>

      {/* Optional In-Call DTMF Pad */}
      {showDtmf && callState === 'connected' && (
        <div className="grid w-full max-w-[280px] grid-cols-3 gap-3 my-4">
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
      <div className="w-full max-w-sm pb-4">
        {callState === 'incoming' ? (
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
          <div className="space-y-8">
            <div className="grid grid-cols-3 gap-4">
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={isMuted ? 'Activer le micro' : 'Couper le micro'}
                  className={`flex h-14 w-14 items-center justify-center rounded-full transition-colors ${
                    isMuted
                      ? 'bg-white text-[#071026]'
                      : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {isMuted ? (
                    <MicOff className="h-6 w-6" />
                  ) : (
                    <Mic className="h-6 w-6" />
                  )}
                </button>
                <span className="text-xs font-medium text-slate-300">
                  {isMuted ? 'Micro coupé' : 'Micro'}
                </span>
              </div>

              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowDtmf((v) => !v)}
                  disabled={callState !== 'connected'}
                  aria-label="Clavier"
                  className={`flex h-14 w-14 items-center justify-center rounded-full transition-colors ${
                    showDtmf
                      ? 'bg-white text-[#071026]'
                      : 'bg-white/15 text-white hover:bg-white/25 disabled:opacity-40'
                  }`}
                >
                  <Grid3X3 className="h-6 w-6" />
                </button>
                <span className="text-xs font-medium text-slate-300">
                  Clavier
                </span>
              </div>

              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleSpeaker}
                  aria-label="Haut-parleur"
                  className={`flex h-14 w-14 items-center justify-center rounded-full transition-colors ${
                    isSpeakerOn
                      ? 'bg-[#1D6BFF] text-white'
                      : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {isSpeakerOn ? (
                    <Volume2 className="h-6 w-6" />
                  ) : (
                    <VolumeX className="h-6 w-6" />
                  )}
                </button>
                <span className="text-xs font-medium text-slate-300">
                  Haut-parleur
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
