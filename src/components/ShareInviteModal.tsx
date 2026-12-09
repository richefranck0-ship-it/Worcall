import { useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  MessageCircle,
  Send,
  Share2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { ReferralInfo } from '../types/worldcall.ts';

interface ShareInviteModalProps {
  open: boolean;
  onClose: () => void;
  shareNumber: string | null;
  displayName: string | null;
  referral: ReferralInfo;
}

export function ShareInviteModal({
  open,
  onClose,
  shareNumber,
  displayName,
  referral,
}: ShareInviteModalProps) {
  const [copiedLink, setCopiedLink] = useState(false);

  if (!open || !shareNumber) return null;

  const origin =
    typeof window !== 'undefined' ? window.location.origin : '';
  const url = new URL(origin || 'https://netcall.app');
  url.searchParams.set('parrain', shareNumber);
  if (displayName && displayName.trim()) {
    url.searchParams.set('name', displayName.trim());
  }
  const inviteLink = url.toString();

  const senderLabel = displayName?.trim()
    ? `${displayName.trim()} (${shareNumber})`
    : shareNumber;

  const inviteText = `Rejoins-moi sur NETCALL pour des appels vocaux gratuits ! Ouvre ce lien pour m'ajouter automatiquement en contact (${senderLabel}) :`;

  const supportsNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleNativeShare = async () => {
    if (!supportsNativeShare) return;
    try {
      await navigator.share({
        title: 'Invitation NETCALL',
        text: inviteText,
        url: inviteLink,
      });
    } catch {
      // User cancelled share sheet
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(
    `${inviteText} ${inviteLink}`
  )}`;
  const smsHref = `sms:?body=${encodeURIComponent(
    `${inviteText} ${inviteLink}`
  )}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Partager mon lien NETCALL"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#071026]/65 p-0 sm:p-4 backdrop-blur-xs"
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#071026] text-white">
              <Share2 className="h-5 w-5 text-[#3B82F6]" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#071026]">
                Partager &amp; Parrainer
              </h3>
              <p className="text-xs text-slate-500">
                Lien personnel d’ajout automatique aux contacts
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-[#071026]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="rounded-2xl border border-blue-100 bg-blue-50/70 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-[#071026]">
            <UserPlus className="h-4 w-4 text-[#1D6BFF]" />
            <span>Ajout automatique chez votre contact</span>
          </div>
          <p className="text-xs leading-relaxed text-slate-600">
            Quand votre proche ouvre ce lien, vous êtes enregistré comme son{' '}
            <strong className="text-[#071026]">parrain</strong> et votre numéro{' '}
            <span className="font-mono font-semibold text-[#071026]">
              {shareNumber}
            </span>{' '}
            est directement ajouté dans ses contacts NETCALL.
          </p>
        </div>

        {/* Generated Link Preview */}
        <div className="space-y-1.5">
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <Link2 className="h-3.5 w-3.5 text-[#1D6BFF]" />
            <span>Lien généré</span>
          </label>
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-[#071026]">
              {inviteLink}
            </span>
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg bg-[#071026] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0A1734]"
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Lien copié</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copier le lien</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Share Channels */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {supportsNativeShare && (
            <button
              type="button"
              onClick={handleNativeShare}
              className="sm:col-span-2 flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#1D6BFF] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#1557D6]"
            >
              <Share2 className="h-4 w-4" />
              <span>Envoyer le lien d’invitation</span>
            </button>
          )}

          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <MessageCircle className="h-4 w-4" />
            <span>Partager via WhatsApp</span>
          </a>

          <a
            href={smsHref}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#071026] hover:bg-slate-50"
          >
            <Send className="h-4 w-4 text-[#1D6BFF]" />
            <span>Envoyer par SMS</span>
          </a>
        </div>

        {/* Referral stats footer */}
        <div className="flex items-center justify-between rounded-2xl bg-slate-50 px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-slate-600">
            <Users className="h-4 w-4 text-[#1D6BFF]" />
            <span>Filleuls inscrits via votre lien</span>
          </div>
          <span className="font-mono text-sm font-bold text-[#071026] tabular-nums">
            {referral.referralsCount}
          </span>
        </div>
      </div>
    </div>
  );
}
