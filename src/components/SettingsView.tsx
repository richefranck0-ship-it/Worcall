import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Gauge,
  KeyRound,
  Mic,
  RefreshCw,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Smartphone,
  Trash2,
  Volume2,
} from 'lucide-react';
import { AudioPreferences, BlockedNumberItem } from '../types/worldcall.ts';
import { MicStatus } from '../hooks/useWorldCall.ts';
import { isValidWorldNumber, normalizeWorldNumber } from '../utils/storage.ts';

interface SettingsViewProps {
  myWorldNumber: string | null;
  recoveryCode: string | null;
  micStatus: MicStatus;
  audioPrefs: AudioPreferences;
  blockedNumbers: BlockedNumberItem[];
  onCheckMic: () => Promise<boolean>;
  onUpdateAudioPrefs: (prefs: AudioPreferences) => void;
  onBlockNumber: (number: string, reason?: string) => Promise<boolean>;
  onUnblockNumber: (number: string) => void;
  onRegenerateRecoveryCode: () => Promise<string | null>;
  onRecoverAccount: (number: string, code: string) => Promise<boolean>;
  onOpenAdmin: () => void;
  onOpenApkDownload: () => void;
}

export function SettingsView({
  myWorldNumber,
  recoveryCode,
  micStatus,
  audioPrefs,
  blockedNumbers,
  onCheckMic,
  onUpdateAudioPrefs,
  onBlockNumber,
  onUnblockNumber,
  onRegenerateRecoveryCode,
  onRecoverAccount,
  onOpenAdmin,
  onOpenApkDownload,
}: SettingsViewProps) {
  const [copiedNum, setCopiedNum] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [blockInput, setBlockInput] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [recoverNumberInput, setRecoverNumberInput] = useState('');
  const [recoverCodeInput, setRecoverCodeInput] = useState('');
  const [recovering, setRecovering] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const copyText = async (text: string, which: 'num' | 'code') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'num') {
        setCopiedNum(true);
        window.setTimeout(() => setCopiedNum(false), 2000);
      } else {
        setCopiedCode(true);
        window.setTimeout(() => setCopiedCode(false), 2000);
      }
    } catch {
      // Ignore clipboard error
    }
  };

  const handleAddBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const norm = normalizeWorldNumber(blockInput);
    if (!isValidWorldNumber(norm)) return;
    const ok = await onBlockNumber(norm, blockReason.trim() || undefined);
    if (ok) {
      setBlockInput('');
      setBlockReason('');
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecovering(true);
    const ok = await onRecoverAccount(recoverNumberInput, recoverCodeInput);
    setRecovering(false);
    if (ok) {
      setRecoverNumberInput('');
      setRecoverCodeInput('');
    }
  };

  const handleRegenerate = async () => {
    setRegenerating(true);
    await onRegenerateRecoveryCode();
    setRegenerating(false);
  };

  return (
    <div className="space-y-6 pb-4">
      <div>
        <h2 className="text-xl font-bold text-[#071026]">Paramètres</h2>
        <p className="text-xs text-slate-500">
          Sécurité de votre ligne, microphone, blocage et récupération d’appareil
        </p>
      </div>

      {/* My Number & Protection Card */}
      <section className="rounded-3xl bg-[#071026] p-5 text-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-blue-200/80">
              Votre numéro WORLD CALL permanent
            </p>
            <p className="mt-1 font-mono text-3xl font-bold tracking-wider text-white tabular-nums">
              {myWorldNumber || '—'}
            </p>
            <p className="mt-2 text-xs text-slate-300">
              Attribué automatiquement sans inscription · Lié de façon sécurisée à cet appareil
            </p>
          </div>

          {myWorldNumber && (
            <button
              type="button"
              onClick={() => copyText(myWorldNumber, 'num')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/20"
            >
              {copiedNum ? (
                <>
                  <Check className="h-4 w-4 text-emerald-400" />
                  <span>Copié</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>Copier</span>
                </>
              )}
            </button>
          )}
        </div>
      </section>

      {/* Microphone & Audio Section */}
      <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-50 text-[#1D6BFF]">
              <Mic className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#071026]">
                Autorisation du microphone
              </h3>
              <p className="text-xs text-slate-500">
                {micStatus === 'granted'
                  ? 'Microphone autorisé et prêt pour les appels'
                  : micStatus === 'denied'
                    ? 'Accès refusé — autorisez le micro dans les réglages du navigateur'
                    : 'Autorisez l’accès au microphone pour appeler'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCheckMic}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1D6BFF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1557D6] whitespace-nowrap shrink-0"
          >
            {micStatus === 'granted' ? (
              <>
                <ShieldCheck className="h-4 w-4" />
                <span>Tester le micro</span>
              </>
            ) : (
              <>
                <Mic className="h-4 w-4" />
                <span>Autoriser le micro</span>
              </>
            )}
          </button>
        </div>

        <div className="border-t border-slate-100 pt-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Volume2 className="h-4 w-4 text-slate-500" />
              <span className="text-sm font-medium text-[#071026]">
                Sonnerie d’appel entrant
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={audioPrefs.ringtoneEnabled}
              onClick={() =>
                onUpdateAudioPrefs({
                  ...audioPrefs,
                  ringtoneEnabled: !audioPrefs.ringtoneEnabled,
                })
              }
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                audioPrefs.ringtoneEnabled ? 'bg-[#1D6BFF]' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                  audioPrefs.ringtoneEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Volume2 className="h-4 w-4 text-slate-500" />
              <span className="text-sm font-medium text-[#071026]">
                Activer le haut-parleur par défaut
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={audioPrefs.speakerDefault}
              onClick={() =>
                onUpdateAudioPrefs({
                  ...audioPrefs,
                  speakerDefault: !audioPrefs.speakerDefault,
                })
              }
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                audioPrefs.speakerDefault ? 'bg-[#1D6BFF]' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                  audioPrefs.speakerDefault ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2.5">
              <Gauge className="h-4 w-4 text-[#1D6BFF]" />
              <div>
                <span className="block text-sm font-medium text-[#071026]">
                  Mode économie de données
                </span>
                <span className="block text-[11px] text-slate-500">
                  Audio compressé 16 kbps avec silence DTX (~7 Mo/heure)
                </span>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={audioPrefs.lowDataMode}
              onClick={() =>
                onUpdateAudioPrefs({
                  ...audioPrefs,
                  lowDataMode: !audioPrefs.lowDataMode,
                })
              }
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                audioPrefs.lowDataMode ? 'bg-[#1D6BFF]' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                  audioPrefs.lowDataMode ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* Recovery & Device Transfer */}
      <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-[#1D6BFF]">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#071026]">
              Récupération de numéro en cas de changement de téléphone
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Conservez votre code de récupération en lieu sûr pour transférer votre numéro vers un autre appareil et bloquer l’ancien.
            </p>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-50 p-4 border border-slate-200/80">
          {recoveryCode ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-500">
                  Votre code de récupération actif
                </p>
                <p className="mt-1 font-mono text-base font-bold tracking-wider text-[#071026]">
                  {recoveryCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => copyText(recoveryCode, 'code')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#071026] hover:bg-slate-100"
              >
                {copiedCode ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Copié</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copier le code</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-600">
                Générez un nouveau code de récupération si vous avez perdu le précédent.
              </p>
              <button
                type="button"
                disabled={regenerating}
                onClick={handleRegenerate}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#071026] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0A1734] disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
                <span>Générer un code</span>
              </button>
            </div>
          )}
        </div>

        <form onSubmit={handleRecover} className="space-y-3 border-t border-slate-100 pt-4">
          <p className="text-xs font-bold text-[#071026]">
            Transférer un numéro existant vers cet appareil
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={recoverNumberInput}
              onChange={(e) =>
                setRecoverNumberInput(
                  e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '')
                )
              }
              placeholder="Numéro (ex. 100001A)"
              className="h-11 rounded-xl border border-slate-200 px-3.5 font-mono text-sm font-semibold text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
            />
            <input
              type="text"
              value={recoverCodeInput}
              onChange={(e) => setRecoverCodeInput(e.target.value.toUpperCase())}
              placeholder="Code (WC-XXXX-XXXX-XXXX)"
              className="h-11 rounded-xl border border-slate-200 px-3.5 font-mono text-sm font-semibold text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={recovering || !recoverNumberInput || !recoverCodeInput}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#1D6BFF] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1557D6] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
          >
            {recovering ? 'Récupération en cours...' : 'Récupérer mon numéro ici'}
          </button>
        </form>
      </section>

      {/* Call Blocking Section */}
      <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-red-50 text-red-600">
            <ShieldBan className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#071026]">
              Blocage des appels abusifs
            </h3>
            <p className="text-xs text-slate-500">
              Les numéros bloqués ne peuvent ni vous appeler ni faire sonner votre appareil
            </p>
          </div>
        </div>

        <form onSubmit={handleAddBlock} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={blockInput}
            onChange={(e) =>
              setBlockInput(
                e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '')
              )
            }
            placeholder="Numéro à bloquer (ex. 100005E)"
            className="h-11 flex-1 rounded-xl border border-slate-200 px-3.5 font-mono text-sm font-semibold text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
          />
          <input
            type="text"
            value={blockReason}
            onChange={(e) => setBlockReason(e.target.value)}
            placeholder="Motif (optionnel)"
            className="h-11 flex-1 rounded-xl border border-slate-200 px-3.5 text-sm text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!isValidWorldNumber(normalizeWorldNumber(blockInput))}
            className="min-h-[44px] rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 whitespace-nowrap shrink-0"
          >
            Bloquer
          </button>
        </form>

        {blockedNumbers.length === 0 ? (
          <p className="text-xs text-slate-500">
            Aucun numéro bloqué pour le moment.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {blockedNumbers.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="font-mono text-sm font-semibold text-[#071026] tabular-nums">
                    {item.blockedNumber}
                  </p>
                  {item.reason && (
                    <p className="truncate text-xs text-slate-500">{item.reason}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onUnblockNumber(item.blockedNumber)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Débloquer</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Android APK Download */}
      <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-50 text-[#1D6BFF]">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#071026]">
                Application mobile (APK &amp; PWA)
              </h3>
              <p className="text-xs text-slate-500">
                Téléchargez l’APK Android ou installez WORLD CALL en application PWA
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenApkDownload}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1D6BFF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1557D6] whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" />
            <span>Télécharger / Installer</span>
          </button>
        </div>
      </section>

      {/* Admin Portal Access */}
      <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-[#071026]">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#071026]">
                Administration WORLD CALL
              </h3>
              <p className="text-xs text-slate-500">
                Gestion des utilisateurs et statistiques d’appel en temps réel
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenAdmin}
            className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-[#071026] hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            Ouvrir la console Admin
          </button>
        </div>
      </section>
    </div>
  );
}
