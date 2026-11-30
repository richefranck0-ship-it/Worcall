import { useEffect } from 'react';

interface AdSlotProps {
  slotId: 'home-banner' | 'dialpad-bottom' | 'contacts-bottom' | 'history-inline';
  label?: string;
  compact?: boolean;
}

const SLOT_CONFIG: Record<
  AdSlotProps['slotId'],
  { adSlot: string; format: string; title: string; subtitle: string }
> = {
  'home-banner': {
    adSlot: '1000000001',
    format: 'horizontal',
    title: 'Espace partenaire WORLD CALL',
    subtitle: 'Emplacement Google AdSense · Accueil',
  },
  'dialpad-bottom': {
    adSlot: '1000000002',
    format: 'horizontal',
    title: 'Annonce sponsorisée',
    subtitle: 'Emplacement Google AdSense · Sous le clavier',
  },
  'contacts-bottom': {
    adSlot: '1000000003',
    format: 'horizontal',
    title: 'Annonce sponsorisée',
    subtitle: 'Emplacement Google AdSense · Bas des contacts',
  },
  'history-inline': {
    adSlot: '1000000004',
    format: 'fluid',
    title: 'Annonce sponsorisée',
    subtitle: 'Emplacement Google AdSense · Historique',
  },
};

export function AdSlot({ slotId, label, compact = false }: AdSlotProps) {
  const clientId = import.meta.env.VITE_ADSENSE_CLIENT_ID as string | undefined;
  const config = SLOT_CONFIG[slotId];

  useEffect(() => {
    if (!clientId) return;
    try {
      const w = window as unknown as { adsbygoogle?: unknown[] };
      w.adsbygoogle = w.adsbygoogle || [];
      w.adsbygoogle.push({});
    } catch {
      // Ignore AdSense script initialization errors in dev
    }
  }, [clientId, slotId]);

  if (clientId) {
    return (
      <div
        className="w-full overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-2"
        data-ad-placement={slotId}
      >
        <ins
          className="adsbygoogle block w-full"
          style={{ display: 'block', minHeight: compact ? '60px' : '90px' }}
          data-ad-client={clientId}
          data-ad-slot={config.adSlot}
          data-ad-format={config.format}
          data-full-width-responsive="true"
        />
      </div>
    );
  }

  return (
    <aside
      aria-label={label || config.title}
      data-ad-placement={slotId}
      data-ad-slot={config.adSlot}
      className={`w-full rounded-2xl border border-slate-200/90 bg-slate-50/90 ${
        compact ? 'px-4 py-3' : 'px-4 py-3.5'
      } text-left transition-colors`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-wide text-slate-500">
            Publicité · AdSense Ready
          </p>
          <p className="mt-0.5 truncate text-xs font-medium text-slate-700">
            {label || config.subtitle}
          </p>
        </div>
        <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
          #{config.adSlot}
        </span>
      </div>
    </aside>
  );
}
