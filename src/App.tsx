import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Download,
  Globe,
  Mic,
  Phone,
  Settings,
  Star,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { ActiveCallOverlay } from './components/ActiveCallOverlay.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { AdSlot } from './components/AdSlot.tsx';
import { ApkDownloadModal } from './components/ApkDownloadModal.tsx';
import { ContactsView } from './components/ContactsView.tsx';
import { DialpadView } from './components/DialpadView.tsx';
import { FavoritesView } from './components/FavoritesView.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { useWorldCall } from './hooks/useWorldCall.ts';
import { Contact, NavTab } from './types/worldcall.ts';
import {
  formatDuration,
  loadLocalContacts,
  normalizeWorldNumber,
  saveLocalContacts,
} from './utils/storage.ts';

export default function App() {
  const [viewMode, setViewMode] = useState<'phone' | 'admin'>(() =>
    window.location.search.includes('admin=1') ? 'admin' : 'phone'
  );
  const [activeTab, setActiveTab] = useState<NavTab>('phone');
  const [contacts, setContacts] = useState<Contact[]>(() => loadLocalContacts());
  const [prefillContactNumber, setPrefillContactNumber] = useState<string | null>(
    null
  );
  const [copiedNumber, setCopiedNumber] = useState(false);
  const [apkModalOpen, setApkModalOpen] = useState(false);

  const wc = useWorldCall();

  useEffect(() => {
    saveLocalContacts(contacts);
  }, [contacts]);

  const isInCall = wc.callState !== 'idle';

  const handleAddContact = (
    name: string,
    number: string,
    isFavorite: boolean
  ) => {
    const cleanNum = normalizeWorldNumber(number);
    setContacts((prev) => {
      const existing = prev.find(
        (c) => normalizeWorldNumber(c.number) === cleanNum
      );
      if (existing) {
        return prev.map((c) =>
          c.id === existing.id ? { ...c, name, isFavorite } : c
        );
      }
      return [
        ...prev,
        {
          id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
          name,
          number: cleanNum,
          isFavorite,
          createdAt: new Date().toISOString(),
        },
      ];
    });
    wc.showNotice(`Contact « ${name} » enregistré sur cet appareil.`);
  };

  const handleUpdateContact = (
    id: string,
    name: string,
    number: string,
    isFavorite: boolean
  ) => {
    const cleanNum = normalizeWorldNumber(number);
    setContacts((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, name, number: cleanNum, isFavorite } : c
      )
    );
    wc.showNotice('Contact mis à jour.');
  };

  const handleDeleteContact = (id: string) => {
    setContacts((prev) => prev.filter((c) => c.id !== id));
    wc.showNotice('Contact supprimé.');
  };

  const handleToggleFavorite = (id: string) => {
    setContacts((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, isFavorite: !c.isFavorite } : c
      )
    );
  };

  const handleQuickSaveContact = (number: string) => {
    setPrefillContactNumber(normalizeWorldNumber(number));
    setActiveTab('contacts');
  };

  const copyMyNumber = async () => {
    if (!wc.worldNumber) return;
    try {
      await navigator.clipboard.writeText(wc.worldNumber);
      setCopiedNumber(true);
      window.setTimeout(() => setCopiedNumber(false), 2000);
    } catch {
      // Ignore clipboard error
    }
  };

  const quickFavorites = useMemo(
    () => contacts.filter((c) => c.isFavorite).slice(0, 5),
    [contacts]
  );

  const recentPreview = useMemo(() => wc.history.slice(0, 4), [wc.history]);

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof Phone;
  }> = [
    { id: 'phone', label: 'Téléphone', icon: Phone },
    { id: 'contacts', label: 'Contacts', icon: Users },
    { id: 'favorites', label: 'Favoris', icon: Star },
    { id: 'history', label: 'Historique', icon: Clock },
    { id: 'settings', label: 'Paramètres', icon: Settings },
  ];

  if (viewMode === 'admin') {
    return (
      <>
        <audio ref={wc.remoteAudioRef} autoPlay playsInline className="hidden" />
        <AdminDashboard onBackToPhone={() => setViewMode('phone')} />
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7FB] text-[#071026]">
      {/* Hidden WebRTC Remote Voice Output */}
      <audio ref={wc.remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Top Navigation Bar (Desktop 3-zone contract + Compact Mobile Header) */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 lg:h-16 max-w-7xl items-center justify-between gap-4 lg:gap-8 px-4 sm:px-6">
          {/* Zone 1: Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('phone')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#071026] text-white">
              <Globe className="h-4 w-4 text-[#3B82F6]" />
            </span>
            <span className="text-base sm:text-lg font-extrabold tracking-tight text-[#071026]">
              WORLD CALL
            </span>
          </button>

          {/* Zone 2: Desktop 5-tab links */}
          <nav
            aria-label="Navigation principale"
            className="hidden lg:flex items-center gap-6"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-[#1D6BFF]'
                      : 'text-slate-600 hover:text-[#071026]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 -bottom-[17px] h-0.5 bg-[#1D6BFF]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Compact APK Button & User's Active Line */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setApkModalOpen(true)}
              title="Télécharger l'APK Android ou installer l'application"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-bold text-[#071026] transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-[#1D6BFF] whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-[#1D6BFF]" />
              <span>APK</span>
            </button>

            <button
              type="button"
              onClick={copyMyNumber}
              disabled={!wc.worldNumber}
              title="Copier votre numéro WORLD CALL"
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#071026] px-3 sm:px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#0A1734] whitespace-nowrap shrink-0"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  wc.wsConnected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span className="font-mono tracking-wider tabular-nums">
                {wc.isInitializing ? '...' : wc.worldNumber || 'Hors ligne'}
              </span>
              {copiedNumber ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-blue-300" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Alerts / Conflict / Suspension Banners */}
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6">
        {wc.isSuspended && (
          <div className="mt-4 flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <AlertTriangle className="h-5 w-5 shrink-0 text-red-600" />
            <p>
              Ce numéro WORLD CALL a été suspendu par un administrateur. Les appels sont désactivés.
            </p>
          </div>
        )}

        {wc.sessionConflict && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-900">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>{wc.sessionConflict}</span>
            </div>
            <button
              type="button"
              onClick={wc.takeOverSession}
              className="min-h-[38px] rounded-xl bg-[#071026] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0A1734] whitespace-nowrap shrink-0"
            >
              Utiliser sur cet appareil
            </button>
          </div>
        )}

        {wc.statusNotice && (
          <div
            role="status"
            className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-[#071026] px-4 py-3 text-xs sm:text-sm font-medium text-white shadow-sm"
          >
            <span>{wc.statusNotice}</span>
          </div>
        )}
      </div>

      {/* Main Responsive Workspace */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 py-5 sm:py-7 pb-24 lg:pb-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Home & Identity Column (Visible on Desktop, and compact Home strip on Mobile Téléphone tab) */}
          <div
            className={`lg:col-span-4 space-y-5 ${
              activeTab === 'phone' ? 'block' : 'hidden lg:block'
            }`}
          >
            <section className="rounded-3xl bg-[#071026] p-5 sm:p-6 text-white shadow-sm">
              <p className="text-xs font-semibold text-blue-300">
                WORLD CALL · Sans inscription
              </p>
              <h1 className="mt-1.5 text-xl sm:text-2xl font-extrabold tracking-tight text-white text-balance">
                Votre téléphone, partout dans le monde.
              </h1>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">
                Appelez gratuitement n’importe quel utilisateur WORLD CALL directement depuis votre navigateur grâce à votre numéro personnel unique.
              </p>

              <div className="mt-5 rounded-2xl bg-[#0E1C3D] p-4 border border-white/10">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-blue-200/80">
                    Votre numéro attribué
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-200">
                    {wc.wsConnected ? (
                      <>
                        <Wifi className="h-3.5 w-3.5 text-emerald-400" />
                        En ligne
                      </>
                    ) : (
                      <>
                        <WifiOff className="h-3.5 w-3.5 text-amber-400" />
                        Connexion...
                      </>
                    )}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-2xl font-bold tracking-wider text-white tabular-nums">
                    {wc.isInitializing ? 'Chargement...' : wc.worldNumber || '—'}
                  </span>
                  <button
                    type="button"
                    onClick={copyMyNumber}
                    disabled={!wc.worldNumber}
                    className="min-h-[38px] rounded-xl bg-[#1D6BFF] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1557D6]"
                  >
                    {copiedNumber ? 'Copié' : 'Partager'}
                  </button>
                </div>
              </div>

              {wc.micStatus !== 'granted' && (
                <button
                  type="button"
                  onClick={wc.checkMicPermission}
                  className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20"
                >
                  <Mic className="h-4 w-4 text-blue-300" />
                  <span>Autoriser le microphone pour appeler</span>
                </button>
              )}
            </section>

            {/* Required Ad Slot on Home / Welcome Section (Hidden during active calls) */}
            {!isInCall && <AdSlot slotId="home-banner" />}
          </div>

          {/* Center Main Phone Workspace */}
          <div className="lg:col-span-5">
            {activeTab === 'phone' && (
              <DialpadView
                myWorldNumber={wc.worldNumber}
                wsConnected={wc.wsConnected}
                contacts={contacts}
                onCall={wc.startCall}
                onQuickSaveContact={handleQuickSaveContact}
              />
            )}

            {activeTab === 'contacts' && (
              <ContactsView
                contacts={contacts}
                prefillNumber={prefillContactNumber}
                onClearPrefill={() => setPrefillContactNumber(null)}
                onAddContact={handleAddContact}
                onUpdateContact={handleUpdateContact}
                onDeleteContact={handleDeleteContact}
                onToggleFavorite={handleToggleFavorite}
                onCall={wc.startCall}
                onBlockNumber={(num) => wc.blockNumber(num)}
              />
            )}

            {activeTab === 'favorites' && (
              <FavoritesView
                contacts={contacts}
                onCall={wc.startCall}
                onToggleFavorite={handleToggleFavorite}
                onGoToContacts={() => setActiveTab('contacts')}
              />
            )}

            {activeTab === 'history' && (
              <HistoryView
                myWorldNumber={wc.worldNumber}
                calls={wc.history}
                contacts={contacts}
                onRefresh={wc.refreshHistory}
                onCall={wc.startCall}
                onSaveContact={handleQuickSaveContact}
                onBlockNumber={(num) => wc.blockNumber(num)}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsView
                myWorldNumber={wc.worldNumber}
                recoveryCode={wc.recoveryCode}
                micStatus={wc.micStatus}
                audioPrefs={wc.audioPrefs}
                blockedNumbers={wc.blockedNumbers}
                onCheckMic={wc.checkMicPermission}
                onUpdateAudioPrefs={wc.updateAudioPreferences}
                onBlockNumber={wc.blockNumber}
                onUnblockNumber={wc.unblockNumber}
                onRegenerateRecoveryCode={wc.regenerateRecoveryCode}
                onRecoverAccount={wc.recoverAccount}
                onOpenAdmin={() => setViewMode('admin')}
                onOpenApkDownload={() => setApkModalOpen(true)}
              />
            )}
          </div>

          {/* Right Contextual Column on Desktop */}
          <aside className="hidden lg:block lg:col-span-3 space-y-5">
            <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#071026]">
                  Favoris rapides
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('favorites')}
                  className="text-xs font-semibold text-[#1D6BFF] hover:underline"
                >
                  Tout voir
                </button>
              </div>
              {quickFavorites.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">
                  Marquez vos contacts favoris d’une étoile pour les appeler en un clic ici.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {quickFavorites.map((fav) => (
                    <li
                      key={fav.id}
                      className="flex items-center justify-between gap-2 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[#071026]">
                          {fav.name}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {fav.number}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => wc.startCall(fav.number)}
                        aria-label={`Appeler ${fav.name}`}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#1D6BFF] text-white hover:bg-[#1557D6]"
                      >
                        <Phone className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#071026]">
                  Appels récents
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('history')}
                  className="text-xs font-semibold text-[#1D6BFF] hover:underline"
                >
                  Historique
                </button>
              </div>
              {recentPreview.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">
                  Aucun appel récent enregistré.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {recentPreview.map((call) => {
                    const peer =
                      call.callerNumber === wc.worldNumber
                        ? call.calleeNumber
                        : call.callerNumber;
                    const contact = contacts.find(
                      (c) =>
                        normalizeWorldNumber(c.number) ===
                        normalizeWorldNumber(peer)
                    );
                    return (
                      <li
                        key={call.id}
                        className="flex items-center justify-between gap-2 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[#071026]">
                            {contact ? contact.name : peer}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {call.durationSeconds > 0
                              ? formatDuration(call.durationSeconds)
                              : call.status === 'missed'
                                ? 'Manqué'
                                : call.status}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => wc.startCall(peer)}
                          aria-label={`Rappeler ${peer}`}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[#071026] hover:bg-[#1D6BFF] hover:text-white transition-colors"
                        >
                          <Phone className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </aside>
        </div>
      </main>

      {/* Footer with Exact Required Signature */}
      <footer className="border-t border-slate-200/80 bg-white py-6 pb-24 lg:pb-6">
        <div className="mx-auto flex max-w-7xl flex-col sm:flex-row items-center justify-between gap-3 px-4 sm:px-6 text-center sm:text-left">
          <div className="space-y-0.5 text-xs text-slate-500">
            <p>© 2026 WORLD CALL. Tous droits réservés.</p>
            <p className="font-medium text-slate-600">Created by Franck Dtn</p>
          </div>
          <button
            type="button"
            onClick={() => setViewMode('admin')}
            className="text-xs font-medium text-slate-400 hover:text-[#1D6BFF] transition-colors"
          >
            Administration
          </button>
        </div>
      </footer>

      {/* Mobile Bottom 5-Tab Navigation Bar */}
      {!isInCall && (
        <nav
          aria-label="Navigation mobile"
          className="fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-5 items-center border-t border-slate-200 bg-white/95 backdrop-blur-md lg:hidden"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex h-full flex-col items-center justify-center gap-1 transition-colors ${
                  active ? 'text-[#1D6BFF]' : 'text-slate-500 hover:text-[#071026]'
                }`}
              >
                <Icon className="h-5 w-5" strokeWidth={active ? 2.4 : 1.9} />
                <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Real-Time WebRTC Active & Incoming Call Overlay (Ad-Free) */}
      <ActiveCallOverlay
        callState={wc.callState}
        peerNumber={wc.peerNumber}
        callSeconds={wc.callSeconds}
        isMuted={wc.isMuted}
        isSpeakerOn={wc.isSpeakerOn}
        contacts={contacts}
        onAccept={wc.acceptIncomingCall}
        onReject={wc.rejectIncomingCall}
        onHangup={wc.hangupCall}
        onToggleMute={wc.toggleMute}
        onToggleSpeaker={wc.toggleSpeaker}
      />

      <ApkDownloadModal
        open={apkModalOpen}
        onClose={() => setApkModalOpen(false)}
      />

      <OfflineIndicator />
    </div>
  );
}
