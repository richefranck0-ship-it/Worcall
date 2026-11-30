import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface ApkStatus {
  available: boolean;
  downloadUrl: string | null;
  fileName: string;
  version: string;
}

interface ApkDownloadModalProps {
  open: boolean;
  onClose: () => void;
}

export function ApkDownloadModal({ open, onClose }: ApkDownloadModalProps) {
  const [apkStatus, setApkStatus] = useState<ApkStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoadingStatus(true);
    fetch('/api/apk/status')
      .then((r) => r.json())
      .then((data) => {
        if (active) setApkStatus(data);
      })
      .catch(() => {
        if (active) {
          setApkStatus({
            available: false,
            downloadUrl: null,
            fileName: 'WORLD-CALL.apk',
            version: '1.0.0',
          });
        }
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Télécharger WORLD CALL pour Android"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#071026]/65 p-0 sm:p-4 backdrop-blur-xs"
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#071026] text-white">
              <Smartphone className="h-5 w-5 text-[#3B82F6]" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-[#071026]">
                WORLD CALL · APK &amp; PWA
              </h3>
              <p className="text-xs text-slate-500">
                Application mobile Android et installation directe (PWA)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-[#071026]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {/* Direct APK Download Section */}
          {loadingStatus ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
              Vérification du paquet APK...
            </div>
          ) : apkStatus?.available && apkStatus.downloadUrl ? (
            <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-[#071026]">
                  Paquet Android ({apkStatus.fileName})
                </span>
                <span className="font-mono text-slate-600">
                  v{apkStatus.version}
                </span>
              </div>
              <a
                href={apkStatus.downloadUrl}
                download={apkStatus.fileName}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D6BFF] px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#1557D6]"
              >
                <Download className="h-4 w-4" />
                <span>Télécharger l’APK</span>
                <ExternalLink className="h-3.5 w-3.5 opacity-80" />
              </a>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-1.5">
              <p className="text-xs font-bold text-[#071026]">
                Fichier APK dédié
              </p>
              <p className="text-xs text-slate-600">
                Aucun fichier <span className="font-mono">.apk</span> n’est encore attaché sur le serveur (variable{' '}
                <span className="font-mono">ANDROID_APK_URL</span> ou{' '}
                <span className="font-mono">public/world-call.apk</span>). Utilisez l’installation PWA ci-dessous pour installer l’application immédiatement sur votre téléphone.
              </p>
            </div>
          )}

          {/* PWA Native Install Section */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <p className="text-xs font-bold text-[#071026]">
              Installation rapide sur mobile (PWA)
            </p>

            {isInstalled ? (
              <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>WORLD CALL est déjà installée sur cet appareil.</span>
              </div>
            ) : isInstallable ? (
              <button
                type="button"
                onClick={install}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#071026] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#0A1734]"
              >
                <Download className="h-4 w-4 text-[#3B82F6]" />
                <span>Installer l’application maintenant</span>
              </button>
            ) : isIOS ? (
              <ol className="space-y-1.5 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                <li>
                  1. Appuyez sur le bouton <strong>Partager</strong> dans Safari.
                </li>
                <li>
                  2. Sélectionnez <strong>« Sur l’écran d’accueil »</strong>.
                </li>
              </ol>
            ) : (
              <ol className="space-y-1.5 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                <li>
                  1. Ouvrez le menu <strong>⋮</strong> de Chrome sur Android.
                </li>
                <li>
                  2. Appuyez sur <strong>« Installer l’application »</strong> ou{' '}
                  <strong>« Ajouter à l’écran d’accueil »</strong>.
                </li>
              </ol>
            )}
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-200 px-5 py-2 text-xs font-semibold text-[#071026] hover:bg-slate-50"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}
