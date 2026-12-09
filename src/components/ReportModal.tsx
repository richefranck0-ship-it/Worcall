import { useState } from 'react';
import { Flag, X } from 'lucide-react';

interface ReportModalProps {
  targetNumber: string | null;
  onClose: () => void;
  onSubmit: (
    targetNumber: string,
    reason: string,
    details: string | undefined,
    alsoBlock: boolean
  ) => Promise<boolean>;
}

const REPORT_REASONS = [
  'Appels indésirables / Spam',
  'Harcèlement ou menaces',
  'Usurpation d’identité',
  'Contenu abusif',
  'Autre motif',
];

export function ReportModal({ targetNumber, onClose, onSubmit }: ReportModalProps) {
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  if (!targetNumber) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    const ok = await onSubmit(
      targetNumber,
      reason,
      details.trim() || undefined,
      alsoBlock
    );
    setSubmitting(false);
    if (ok) {
      setDetails('');
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Signaler un numéro"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#071026]/65 p-0 sm:p-4 backdrop-blur-xs"
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-red-50 text-red-600">
              <Flag className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#071026]">
                Signaler un abus
              </h3>
              <p className="font-mono text-xs text-slate-500">{targetNumber}</p>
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

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600">
              Motif du signalement
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
            >
              {REPORT_REASONS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600">
              Précisions (optionnel)
            </label>
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder="Décrivez brièvement le problème rencontré..."
              className="mt-1.5 w-full rounded-xl border border-slate-200 p-3 text-sm text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
            />
          </div>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-slate-200 px-3.5 py-2">
            <input
              type="checkbox"
              checked={alsoBlock}
              onChange={(e) => setAlsoBlock(e.target.checked)}
              className="h-4 w-4 rounded accent-red-600"
            />
            <span className="text-xs font-medium text-[#071026]">
              Bloquer également ce numéro pour ne plus recevoir ses appels
            </span>
          </label>

          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] rounded-xl bg-red-600 px-5 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
            >
              {submitting ? 'Envoi...' : 'Envoyer le signalement'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
