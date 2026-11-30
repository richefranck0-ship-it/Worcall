import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Smartphone,
  X,
} from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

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
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installedNow, setInstalledNow] = useState(false);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalledNow(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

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

  const handleInstallNativeWeb = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstalledNow(true);
      setDeferredPrompt(null);
    }
  };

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
                WORLD CALL Android (APK)
              </h3>
              <p className="text-xs text-slate-500">
                Application mobile · Votre téléphone partout dans le monde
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
          {loadingStatus ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
              Vérification du fichier APK...
            </div>
          ) : apkStatus?.available && apkStatus.downloadUrl ? (
            <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-[#071026]">
                  {apkStatus.fileName}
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
                <span>Télécharger le fichier APK</span>
                <ExternalLink className="h-3.5 w-3.5 opacity-80" />
              </a>
              <p className="text-[11px] leading-relaxed text-slate-600">
                Une fois téléchargé, ouvrez le fichier APK sur votre téléphone Android et autorisez l’installation depuis votre navigateur.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <p className="text-xs font-bold text-[#071026]">
                Installer WORLD CALL directement sur Android
              </p>
              <p className="text-xs leading-relaxed text-slate-600">
                Aucun paquet <span className="font-mono">.apk</span> externe n’est encore hébergé sur ce serveur, mais vous pouvez installer l’application Android plein écran immédiatement sans téléchargement lourd :
              </p>

              {installedNow ? (
                <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-xs font-semibold text-emerald-700">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>Application WORLD CALL installée sur cet appareil.</span>
                </div>
              ) : deferredPrompt ? (
                <button
                  type="button"
                  onClick={handleInstallNativeWeb}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D6BFF] px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#1557D6]"
                >
                  <Download className="h-4 w-4" />
                  <span>Installer sur cet appareil</span>
                </button>
              ) : (
                <ol className="space-y-1.5 rounded-xl bg-white p-3 text-xs text-slate-700 border border-slate-200/80">
                  <li>
                    1. Ouvrez WORLD CALL dans <strong>Chrome sur Android</strong>.
                  </li>
                  <li>
                    2. Appuyez sur le menu <strong>⋮</strong> en haut à droite, puis sélectionnez{' '}
                    <strong>« Installer l’application »</strong> ou{' '}
                    <strong>« Ajouter à l’écran d’accueil »</strong>.
                  </li>
                  <li>
                    3. Votre numéro WORLD CALL et vos contacts restent enregistrés automatiquement.
                  </li>
                </ol>
              )}

              <p className="text-[11px] text-slate-500">
                Administrateur : pour distribuer un paquet compilé, définissez{' '}
                <span className="font-mono text-slate-700">ANDROID_APK_URL</span>{' '}
                ou placez <span className="font-mono text-slate-700">public/world-call.apk</span>.
              </p>
            </div>
          )}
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
