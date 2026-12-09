import { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  Copy,
  Download,
  Eye,
  Gauge,
  KeyRound,
  Mic,
  Music,
  Play,
  RefreshCw,
  Share2,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Smartphone,
  Trash2,
  User,
  UserPlus,
  Users,
  Volume2,
} from 'lucide-react';
import {
  AudioPreferences,
  BlockedNumberItem,
  ReferralInfo,
  RingtoneStyle,
} from '../types/worldcall.ts';
import { MicStatus } from '../hooks/useWorldCall.ts';
import { RINGTONE_OPTIONS, soundEngine } from '../utils/audio.ts';
import {
  isValidDialTarget,
  isValidMobileNumber,
  normalizeDialTarget,
  normalizeMobileNumber,
} from '../utils/storage.ts';

interface SettingsViewProps {
  myWorldNumber: string | null;
  myMobileNumber: string | null;
  displayName: string | null;
  mobileVerified: boolean;
  shareStatus: boolean;
  recoveryCode: string | null;
  micStatus: MicStatus;
  notificationPermission: NotificationPermission | 'unsupported';
  lastCallBytes: number;
  audioPrefs: AudioPreferences;
  blockedNumbers: BlockedNumberItem[];
  referral: ReferralInfo;
  onCheckMic: () => Promise<boolean>;
  onRequestNotifications: () => Promise<void>;
  onUpdateAudioPrefs: (prefs: AudioPreferences) => void;
  onRequestPhoneVerification: (mobile: string) => Promise<{
    ok: boolean;
    mobileNumber?: string;
    isExistingNumber?: boolean;
    verificationMode?: 'sms' | 'preview';
    previewCode?: string;
    error?: string;
  }>;
  onVerifyPhoneCode: (mobile: string, code: string) => Promise<boolean>;
  onUpdateProfile: (updates: {
    displayName?: string | null;
    shareStatus?: boolean;
  }) => Promise<boolean>;
  onApplyReferral: (parrainNumber: string) => Promise<boolean>;
  onOpenShareInvite: () => void;
  onBlockNumber: (number: string, reason?: string) => Promise<boolean>;
  onUnblockNumber: (number: string) => void;
  onRegenerateRecoveryCode: () => Promise<string | null>;
  onRecoverAccount: (number: string, code: string) => Promise<boolean>;
  onOpenAdmin: () => void;
  onOpenApkDownload: () => void;
}

function formatMeasuredUsage(bytes: number): string {
  if (bytes <= 0) return 'Aucune mesure enregistrée';
  if (bytes < 1024) return `${bytes} octets`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function SettingsView({
  myWorldNumber,
  myMobileNumber,
  displayName,
  mobileVerified,
  shareStatus,
  recoveryCode,
  micStatus,
  notificationPermission,
  lastCallBytes,
  audioPrefs,
  blockedNumbers,
  referral,
  onCheckMic,
  onRequestNotifications,
  onUpdateAudioPrefs,
  onRequestPhoneVerification,
  onVerifyPhoneCode,
  onUpdateProfile,
  onApplyReferral,
  onOpenShareInvite,
  onBlockNumber,
  onUnblockNumber,
  onRegenerateRecoveryCode,
  onRecoverAccount,
  onOpenAdmin,
  onOpenApkDownload,
}: SettingsViewProps) {
  const [copiedNum, setCopiedNum] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [mobileInput, setMobileInput] = useState(myMobileNumber || '');
  const [otpRequestedFor, setOtpRequestedFor] = useState<string | null>(null);
  const [otpIsExisting, setOtpIsExisting] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [previewOtpCode, setPreviewOtpCode] = useState<string | null>(null);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  const [nameInput, setNameInput] = useState(displayName || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [parrainInput, setParrainInput] = useState('');
  const [savingParrain, setSavingParrain] = useState(false);

  const [blockInput, setBlockInput] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [recoverNumberInput, setRecoverNumberInput] = useState('');
  const [recoverCodeInput, setRecoverCodeInput] = useState('');
  const [recovering, setRecovering] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  useEffect(() => {
    if (myMobileNumber) setMobileInput(myMobileNumber);
  }, [myMobileNumber]);

  useEffect(() => {
    setNameInput(displayName || '');
  }, [displayName]);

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

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeMobileNumber(mobileInput);
    if (!isValidMobileNumber(cleaned)) return;
    setSendingOtp(true);
    const res = await onRequestPhoneVerification(cleaned);
    setSendingOtp(false);
    if (res.ok && res.mobileNumber) {
      setMobileInput(res.mobileNumber);
      setOtpRequestedFor(res.mobileNumber);
      setOtpIsExisting(Boolean(res.isExistingNumber));
      setPreviewOtpCode(res.previewCode || null);
      setOtpInput('');
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = otpRequestedFor || normalizeMobileNumber(mobileInput);
    if (!target || !/^\d{6}$/.test(otpInput.trim())) return;
    setVerifyingOtp(true);
    const ok = await onVerifyPhoneCode(target, otpInput.trim());
    setVerifyingOtp(false);
    if (ok) {
      setOtpRequestedFor(null);
      setOtpIsExisting(false);
      setPreviewOtpCode(null);
      setOtpInput('');
    }
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    await onUpdateProfile({ displayName: nameInput.trim() || null });
    setSavingProfile(false);
  };

  const handleAddParrain = async (e: React.FormEvent) => {
    e.preventDefault();
    const norm = normalizeDialTarget(parrainInput);
    if (!isValidDialTarget(norm)) return;
    setSavingParrain(true);
    const ok = await onApplyReferral(norm);
    setSavingParrain(false);
    if (ok) {
      setParrainInput('');
    }
  };

  const handleAddBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const norm = normalizeDialTarget(blockInput);
    if (!isValidDialTarget(norm)) return;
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
          Vérification du numéro, confidentialité, audio adaptatif et récupération
        </p>
      </div>

      {/* Verified Phone Number Card */}
      <section className="rounded-3xl bg-[#071026] p-5 text-white shadow-sm space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <p className="text-xs font-medium text-blue-200/80">
                Numéro de téléphone portable NETCALL
              </p>
              {mobileVerified ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                  <ShieldCheck className="h-3 w-3" />
                  Vérifié
                </span>
              ) : (
                <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                  Vérification requise
                </span>
              )}
            </div>
            <p className="mt-1 font-mono text-2xl sm:text-3xl font-bold tracking-wider text-white tabular-nums">
              {myMobileNumber || 'Aucun numéro lié'}
            </p>
            <p className="mt-1.5 text-xs text-slate-300">
              Liez ou vérifiez votre numéro par code à 6 chiffres — même s’il était déjà enregistré sur un autre appareil.
            </p>
          </div>

          {myMobileNumber && (
            <button
              type="button"
              onClick={() => copyText(myMobileNumber, 'num')}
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

        <form
          onSubmit={handleRequestOtp}
          className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-white/10"
        >
          <input
            type="tel"
            value={mobileInput}
            onChange={(e) => setMobileInput(e.target.value)}
            placeholder="Ex : +33 6 12 34 56 78"
            className="h-11 flex-1 rounded-xl border border-white/15 bg-white/10 px-3.5 font-mono text-sm font-semibold text-white placeholder:text-slate-400 focus:border-[#1D6BFF] focus:outline-none"
          />
          <button
            type="submit"
            disabled={sendingOtp || !isValidMobileNumber(mobileInput)}
            className="min-h-[44px] rounded-xl bg-[#1D6BFF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1557D6] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {sendingOtp
              ? 'Envoi...'
              : mobileVerified &&
                  normalizeMobileNumber(mobileInput) === myMobileNumber
                ? 'Re-vérifier'
                : 'Lier / Recevoir le code'}
          </button>
        </form>

        {otpRequestedFor && (
          <form
            onSubmit={handleVerifyOtp}
            className="rounded-2xl border border-blue-400/30 bg-[#0E1C3D] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-blue-100">
                  Code à 6 chiffres pour {otpRequestedFor}
                </p>
                {otpIsExisting && (
                  <p className="mt-0.5 text-[11px] text-emerald-300">
                    Numéro déjà lié détecté : validez le code pour le transférer ici.
                  </p>
                )}
              </div>
              {previewOtpCode && (
                <span className="rounded-lg bg-blue-500/20 px-2.5 py-1 font-mono text-xs font-bold text-blue-200">
                  Code : {previewOtpCode}
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                className="h-11 flex-1 rounded-xl border border-white/15 bg-white/10 px-3.5 font-mono text-base font-bold tracking-widest text-white placeholder:text-slate-400 focus:border-[#1D6BFF] focus:outline-none"
              />
              <button
                type="submit"
                disabled={verifyingOtp || otpInput.length !== 6}
                className="min-h-[44px] rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-600 disabled:opacity-50 whitespace-nowrap"
              >
                {verifyingOtp ? 'Vérif...' : 'Valider'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Profile & Privacy */}
      <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-50 text-[#1D6BFF]">
            <User className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#071026]">
              Profil &amp; Confidentialité
            </h3>
            <p className="text-xs text-slate-500">
              Choisissez un nom affiché optionnel et contrôlez la visibilité de votre statut en ligne
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveName} className="flex gap-2">
          <input
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            maxLength={50}
            placeholder="Nom affiché (optionnel)"
            className="h-11 flex-1 rounded-xl border border-slate-200 px-3.5 text-sm text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
          />
          <button
            type="submit"
            disabled={savingProfile}
            className="min-h-[44px] rounded-xl bg-[#071026] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0A1734] disabled:opacity-50 whitespace-nowrap"
          >
            {savingProfile ? '...' : 'Enregistrer'}
          </button>
        </form>

        <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="flex items-center gap-2.5">
            <Eye className="h-4 w-4 text-slate-500" />
            <div>
              <span className="block text-sm font-medium text-[#071026]">
                Partager ma disponibilité avec mes amis
              </span>
              <span className="block text-[11px] text-slate-500">
                Seuls vos amis NETCALL acceptés voient si vous êtes en ligne
              </span>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={shareStatus}
            onClick={() => void onUpdateProfile({ shareStatus: !shareStatus })}
            className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
              shareStatus ? 'bg-[#1D6BFF]' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                shareStatus ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </section>

      {/* Microphone, Notifications & Audio Section */}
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

        {notificationPermission !== 'unsupported' && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-[#071026]">
                <Bell className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#071026]">
                  Notifications d’appels
                </h3>
                <p className="text-xs text-slate-500">
                  {notificationPermission === 'granted'
                    ? 'Alertes actives pour les appels entrants et manqués'
                    : notificationPermission === 'denied'
                      ? 'Notifications bloquées dans les réglages du navigateur'
                      : 'Activez les alertes pour ne manquer aucun appel'}
                </p>
              </div>
            </div>

            {notificationPermission !== 'granted' && (
              <button
                type="button"
                onClick={onRequestNotifications}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-[#071026] hover:bg-slate-100"
              >
                Activer
              </button>
            )}
          </div>
        )}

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

          {audioPrefs.ringtoneEnabled && (
            <div className="rounded-2xl border border-slate-200/80 bg-slate-50 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Music className="h-4 w-4 text-[#1D6BFF]" />
                  <span className="text-xs font-bold text-[#071026]">
                    Mélodie de sonnerie
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    soundEngine.previewRingtone(audioPrefs.ringtoneStyle || 'classic')
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-[#071026] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0A1734]"
                >
                  <Play className="h-3 w-3" />
                  <span>Tester</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {RINGTONE_OPTIONS.map((opt) => {
                  const selected =
                    (audioPrefs.ringtoneStyle || 'classic') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        onUpdateAudioPrefs({
                          ...audioPrefs,
                          ringtoneStyle: opt.id as RingtoneStyle,
                        });
                        soundEngine.previewRingtone(opt.id);
                      }}
                      className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                        selected
                          ? 'border-[#1D6BFF] bg-blue-50 text-[#071026]'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <p className="text-xs font-bold">{opt.label}</p>
                      <p className="text-[10px] text-slate-500">{opt.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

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
                  Optimisation faible bande passante (Opus adaptatif)
                </span>
                <span className="block text-[11px] text-slate-500">
                  Ajuste automatiquement le débit vocal selon votre réseau · Dernier appel mesuré :{' '}
                  {formatMeasuredUsage(lastCallBytes)}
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

      {/* Parrain & Parrainage Section */}
      <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-50 text-[#1D6BFF]">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#071026]">
                Parrain &amp; Lien d’invitation
              </h3>
              <p className="text-xs text-slate-500">
                Partagez votre lien pour ajouter votre numéro automatiquement chez vos proches
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenShareInvite}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#1D6BFF] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1557D6] whitespace-nowrap"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>Partager mon lien</span>
          </button>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-slate-50 p-4 space-y-3">
          {referral.parrain ? (
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Votre parrain NETCALL
                </p>
                <p className="mt-0.5 text-sm font-bold text-[#071026]">
                  {referral.parrain.displayName ||
                    referral.parrain.mobileNumber ||
                    referral.parrain.worldNumber}
                </p>
                <p className="font-mono text-xs text-slate-500 tabular-nums">
                  {referral.parrain.mobileNumber || referral.parrain.worldNumber}
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                <ShieldCheck className="h-3.5 w-3.5" />
                Enregistré
              </span>
            </div>
          ) : (
            <form onSubmit={handleAddParrain} className="space-y-2">
              <label className="block text-xs font-bold text-[#071026]">
                Ajouter un parrain (son numéro sera ajouté à vos contacts)
              </label>
              <div className="flex gap-2">
                <input
                  type="tel"
                  value={parrainInput}
                  onChange={(e) => setParrainInput(e.target.value)}
                  placeholder="Numéro du parrain (ex. +229...)"
                  className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 font-mono text-sm font-semibold text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={
                    savingParrain ||
                    !isValidDialTarget(normalizeDialTarget(parrainInput))
                  }
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#071026] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0A1734] disabled:opacity-50 whitespace-nowrap"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>{savingParrain ? '...' : 'Ajouter'}</span>
                </button>
              </div>
            </form>
          )}

          <div className="flex items-center justify-between border-t border-slate-200/80 pt-2.5 text-xs">
            <span className="text-slate-600">Personnes parrainées</span>
            <span className="font-mono font-bold text-[#071026] tabular-nums">
              {referral.referralsCount}
            </span>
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
              Récupération de compte sur un nouvel appareil
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Conservez votre code de récupération en lieu sûr pour transférer votre ligne NETCALL.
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
            Transférer une ligne existante vers cet appareil
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={recoverNumberInput}
              onChange={(e) =>
                setRecoverNumberInput(
                  e.target.value.toUpperCase().replace(/[^0-9A-Z+]/g, '')
                )
              }
              placeholder="Numéro (+336... ou code)"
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="submit"
              disabled={recovering || !recoverNumberInput || !recoverCodeInput}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#1D6BFF] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1557D6] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
            >
              {recovering ? 'Récupération en cours...' : 'Récupérer ma ligne ici'}
            </button>
            {myWorldNumber && (
              <span className="font-mono text-[11px] text-slate-400">
                Réf. appareil : {myWorldNumber}
              </span>
            )}
          </div>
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
            type="tel"
            value={blockInput}
            onChange={(e) =>
              setBlockInput(
                e.target.value.toUpperCase().replace(/[^0-9A-Z+]/g, '')
              )
            }
            placeholder="Numéro à bloquer (ex. +33612345678)"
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
            disabled={!isValidDialTarget(normalizeDialTarget(blockInput))}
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
                    {item.blockedMobile || item.blockedNumber}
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
                Téléchargez l’APK Android NETCALL ou installez l’application PWA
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
                Administration &amp; Modération NETCALL
              </h3>
              <p className="text-xs text-slate-500">
                Gestion des utilisateurs, signalements d’abus et statistiques en direct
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
