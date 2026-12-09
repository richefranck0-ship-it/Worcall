import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Download,
  Globe,
  Mic,
  Phone,
  PhoneMissed,
  Settings,
  Share2,
  ShieldCheck,
  Smartphone,
  Star,
  UserPlus,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { ActiveCallOverlay } from './components/ActiveCallOverlay.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { AdSlot } from './components/AdSlot.tsx';
import { ApkDownloadModal } from './components/ApkDownloadModal.tsx';
import { ContactsView } from './components/ContactsView.tsx';
import { DialpadView } from './components/DialpadView.tsx';
import { FavoritesView } from './components/FavoritesView.tsx';
import { HistoryFilter, HistoryView } from './components/HistoryView.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { ReportModal } from './components/ReportModal.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { ShareInviteModal } from './components/ShareInviteModal.tsx';
import { useWorldCall } from './hooks/useWorldCall.ts';
import { NavTab } from './types/worldcall.ts';
import {
  formatDuration,
  formatFrenchDateTime,
  normalizeDialTarget,
  numbersMatch,
} from './utils/storage.ts';

export default function App() {
  const [viewMode, setViewMode] = useState<'phone' | 'admin'>(() =>
    window.location.search.includes('admin=1') ? 'admin' : 'phone'
  );
  const [activeTab, setActiveTab] = useState<NavTab>('phone');
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [prefillContactNumber, setPrefillContactNumber] = useState<string | null>(
    null
  );
  const [copiedNumber, setCopiedNumber] = useState(false);
  const [apkModalOpen, setApkModalOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<string | null>(null);
  const verifySectionFocusRef = useRef<boolean>(false);

  const wc = useWorldCall();
  const contacts = wc.contacts;

  const isInCall = wc.callState !== 'idle';

  const handleAddContact = (
    name: string,
    number: string,
    isFavorite: boolean
  ) => {
    void wc.saveContact(name, number, isFavorite);
  };

  const handleUpdateContact = (
    id: string,
    name: string,
    number: string,
    isFavorite: boolean
  ) => {
    void wc.updateContact(id, name, number, isFavorite);
  };

  const handleImportContacts = async (
    imported: Array<{ name: string; number: string }>
  ) => {
    await wc.importContacts(imported);
  };

  const handleCheckDirectory = async () => {
    const refreshed = await wc.refreshContacts();
    await wc.refreshFriends();
    const linked = refreshed.filter((c) => c.isOnWorldCall).length;
    wc.showNotice(
      `Répertoire synchronisé · ${linked} contact${linked > 1 ? 's' : ''} sur NETCALL.`
    );
  };

  const handleDeleteContact = (id: string) => {
    void wc.deleteContact(id);
  };

  const handleToggleFavorite = (id: string) => {
    void wc.toggleFavoriteContact(id);
  };

  const handleQuickSaveContact = (number: string) => {
    setPrefillContactNumber(normalizeDialTarget(number));
    setActiveTab('contacts');
  };

  const goToPhoneVerification = () => {
    verifySectionFocusRef.current = true;
    setActiveTab('settings');
  };

  const copyMyNumber = async () => {
    if (!wc.mobileNumber) {
      goToPhoneVerification();
      return;
    }
    try {
      await navigator.clipboard.writeText(wc.mobileNumber);
      setCopiedNumber(true);
      window.setTimeout(() => setCopiedNumber(false), 2000);
    } catch {
      // Ignore clipboard error
    }
  };

  const openTab = (tab: NavTab, nextHistoryFilter: HistoryFilter = 'all') => {
    if (tab === 'history') {
      setHistoryFilter(nextHistoryFilter);
    }
    setActiveTab(tab);
  };

  const quickFavorites = useMemo(
    () => contacts.filter((c) => c.isFavorite).slice(0, 5),
    [contacts]
  );

  const recentPreview = useMemo(() => wc.history.slice(0, 4), [wc.history]);

  const recentMissedCalls = useMemo(() => {
    if (!wc.worldNumber) return [];
    return wc.history
      .filter((call) => {
        const isIncoming = call.calleeNumber === wc.worldNumber;
        const isMissed =
          call.status === 'missed' ||
          call.status === 'rejected' ||
          call.status === 'busy' ||
          call.status === 'blocked';
        return isIncoming && isMissed;
      })
      .slice(0, 3);
  }, [wc.history, wc.worldNumber]);

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof Phone;
    badge?: number;
  }> = [
    { id: 'phone', label: 'Téléphone', icon: Phone },
    {
      id: 'contacts',
      label: 'Contacts',
      icon: Users,
      badge: wc.pendingIncomingFriends.length,
    },
    { id: 'favorites', label: 'Favoris', icon: Star },
    {
      id: 'history',
      label: 'Historique',
      icon: Clock,
      badge: wc.unseenMissedCount,
    },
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

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 lg:h-16 max-w-7xl items-center justify-between gap-4 lg:gap-8 px-4 sm:px-6">
          {/* Zone 1: Wordmark */}
          <button
            type="button"
            onClick={() => openTab('phone')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#071026] text-white">
              <Globe className="h-4 w-4 text-[#3B82F6]" />
            </span>
            <span className="text-base sm:text-lg font-extrabold tracking-tight text-[#071026]">
              NETCALL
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
                  onClick={() => openTab(item.id, 'all')}
                  className={`relative flex items-center gap-1.5 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-[#1D6BFF]'
                      : 'text-slate-600 hover:text-[#071026]'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.badge && item.badge > 0 ? (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
                      {item.badge}
                    </span>
                  ) : null}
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
              disabled={wc.isInitializing}
              title={
                wc.mobileNumber
                  ? 'Copier votre numéro portable'
                  : 'Vérifier votre numéro portable'
              }
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#071026] px-3 sm:px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#0A1734] whitespace-nowrap shrink-0"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  wc.wsConnected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span className="font-mono tracking-wide tabular-nums">
                {wc.isInitializing
                  ? '...'
                  : wc.mobileNumber || 'Vérifier n°'}
              </span>
              {wc.mobileNumber ? (
                copiedNumber ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-blue-300" />
                )
              ) : (
                <Smartphone className="h-3.5 w-3.5 text-blue-300" />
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
              Ce compte NETCALL a été suspendu par un administrateur. Les appels sont désactivés.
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

        {wc.statusNotice && wc.callState === 'idle' && (
          <div
            role="status"
            className="fixed top-16 left-4 right-4 sm:left-auto sm:right-6 sm:max-w-md z-40 flex items-center justify-between gap-3 rounded-2xl border border-blue-400/20 bg-[#071026] px-4 py-3 text-xs sm:text-sm font-medium text-white shadow-lg"
          >
            <span>{wc.statusNotice}</span>
          </div>
        )}
      </div>

      {/* Main Responsive Workspace */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 py-5 sm:py-7 pb-24 lg:pb-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Home & Identity Column */}
          <div
            className={`lg:col-span-4 space-y-5 ${
              activeTab === 'phone' ? 'block' : 'hidden lg:block'
            }`}
          >
            <section className="rounded-3xl bg-[#071026] p-5 sm:p-6 text-white shadow-sm">
              <p className="text-xs font-semibold text-blue-300">
                NETCALL · Appels Internet chiffrés
              </p>
              <h1 className="mt-1.5 text-xl sm:text-2xl font-extrabold tracking-tight text-white text-balance">
                Appelez vos proches NETCALL en toute confidentialité.
              </h1>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">
                Vérifiez votre numéro portable, ajoutez vos amis NETCALL et profitez d’un audio optimisé pour les réseaux mobiles.
              </p>

              <div className="mt-5 rounded-2xl bg-[#0E1C3D] p-4 border border-white/10">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-blue-200/80">
                    {wc.mobileNumber
                      ? wc.displayName || 'Votre numéro NETCALL'
                      : 'Numéro portable non vérifié'}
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

                {wc.mobileNumber && wc.mobileVerified ? (
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-xl sm:text-2xl font-bold tracking-wide text-white tabular-nums">
                        {wc.mobileNumber}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-emerald-300">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Numéro vérifié
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShareModalOpen(true)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1D6BFF] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1557D6] shrink-0"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      <span>Partager</span>
                    </button>
                  </div>
                ) : (
                  <div className="mt-2.5 space-y-2.5">
                    <p className="text-xs text-slate-300">
                      {wc.mobileNumber
                        ? `${wc.mobileNumber} (en attente de code)`
                        : 'Confirmez votre numéro par code à 6 chiffres.'}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={goToPhoneVerification}
                        className="min-h-[38px] rounded-xl bg-[#1D6BFF] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1557D6] whitespace-nowrap"
                      >
                        Vérifier mon numéro
                      </button>
                      {(wc.mobileNumber || wc.worldNumber) && (
                        <button
                          type="button"
                          onClick={() => setShareModalOpen(true)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 whitespace-nowrap"
                        >
                          <Share2 className="h-3.5 w-3.5 text-blue-300" />
                          <span>Partager</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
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
          <div className="lg:col-span-5 space-y-4">
            {activeTab === 'phone' && wc.invitedBanner && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/90 px-4 py-3 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#1D6BFF] text-white">
                    <UserPlus className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-bold text-[#071026] truncate">
                      Parrain ajouté aux contacts
                    </p>
                    <p className="text-slate-600 truncate">
                      {wc.invitedBanner.name
                        ? `${wc.invitedBanner.name} (${wc.invitedBanner.number})`
                        : wc.invitedBanner.number}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => wc.startCall(wc.invitedBanner!.number)}
                    className="min-h-[34px] rounded-lg bg-[#1D6BFF] px-3 py-1 text-xs font-semibold text-white hover:bg-[#1557D6]"
                  >
                    Appeler
                  </button>
                  <button
                    type="button"
                    onClick={wc.dismissInvitedBanner}
                    aria-label="Fermer"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-blue-100 hover:text-[#071026]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'phone' &&
              wc.unseenMissedCount > 0 &&
              recentMissedCalls.length > 0 && (
                <section
                  aria-label="Appels manqués récents"
                  className="rounded-2xl border border-red-200 bg-red-50/85 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-red-600 text-white">
                        <PhoneMissed className="h-4 w-4" />
                      </span>
                      <div>
                        <p className="text-xs font-bold text-red-900">
                          {wc.unseenMissedCount} appel
                          {wc.unseenMissedCount > 1 ? 's' : ''} manqué
                          {wc.unseenMissedCount > 1 ? 's' : ''}
                        </p>
                        <p className="text-[11px] text-red-700">
                          Appuyez pour rappeler ou consulter l’historique
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openTab('history', 'missed')}
                        className="min-h-[32px] rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                      >
                        Voir manqués
                      </button>
                      <button
                        type="button"
                        onClick={wc.markMissedCallsSeen}
                        className="min-h-[32px] rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                      >
                        Marquer vu
                      </button>
                    </div>
                  </div>

                  <ul className="divide-y divide-red-200/70 rounded-xl bg-white/90 px-3">
                    {recentMissedCalls.map((call) => {
                      const peer = call.callerMobile || call.callerNumber;
                      const contact = contacts.find(
                        (c) =>
                          numbersMatch(c.number, call.callerMobile) ||
                          numbersMatch(c.number, call.callerNumber)
                      );
                      return (
                        <li
                          key={call.id}
                          className="flex items-center justify-between gap-2 py-2"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-[#071026]">
                              {contact ? contact.name : peer}
                            </p>
                            <p className="text-[11px] text-red-600 tabular-nums">
                              {formatFrenchDateTime(call.startedAt)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => wc.startCall(peer)}
                            aria-label={`Rappeler ${peer}`}
                            className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg bg-[#1D6BFF] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1557D6]"
                          >
                            <Phone className="h-3 w-3" />
                            <span>Rappeler</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

            {activeTab === 'phone' && (
              <DialpadView
                myWorldNumber={wc.worldNumber}
                wsConnected={wc.wsConnected}
                contacts={contacts}
                onCall={wc.startCall}
                onQuickSaveContact={handleQuickSaveContact}
                onCheckTarget={wc.checkDialTarget}
              />
            )}

            {activeTab === 'contacts' && (
              <ContactsView
                contacts={contacts}
                friends={wc.friends}
                pendingIncomingFriends={wc.pendingIncomingFriends}
                pendingOutgoingFriends={wc.pendingOutgoingFriends}
                prefillNumber={prefillContactNumber}
                onClearPrefill={() => setPrefillContactNumber(null)}
                onAddContact={handleAddContact}
                onUpdateContact={handleUpdateContact}
                onDeleteContact={handleDeleteContact}
                onToggleFavorite={handleToggleFavorite}
                onCall={wc.startCall}
                onBlockNumber={(num) => wc.blockNumber(num)}
                onReportNumber={(num) => setReportTarget(num)}
                onImportContacts={handleImportContacts}
                onCheckDirectory={handleCheckDirectory}
                onSearchVerifiedUser={wc.searchVerifiedUser}
                onSendFriendRequest={wc.sendFriendRequest}
                onRespondFriendRequest={wc.respondFriendRequest}
                onRemoveFriend={wc.removeFriend}
                onOpenShareInvite={() => setShareModalOpen(true)}
              />
            )}

            {activeTab === 'favorites' && (
              <FavoritesView
                contacts={contacts}
                onCall={wc.startCall}
                onToggleFavorite={handleToggleFavorite}
                onGoToContacts={() => openTab('contacts')}
              />
            )}

            {activeTab === 'history' && (
              <HistoryView
                myWorldNumber={wc.worldNumber}
                calls={wc.history}
                contacts={contacts}
                initialFilter={historyFilter}
                onRefresh={wc.refreshHistory}
                onMarkSeen={wc.markMissedCallsSeen}
                onCall={wc.startCall}
                onSaveContact={handleQuickSaveContact}
                onBlockNumber={(num) => wc.blockNumber(num)}
                onReportNumber={(num) => setReportTarget(num)}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsView
                myWorldNumber={wc.worldNumber}
                myMobileNumber={wc.mobileNumber}
                displayName={wc.displayName}
                mobileVerified={wc.mobileVerified}
                shareStatus={wc.shareStatus}
                recoveryCode={wc.recoveryCode}
                micStatus={wc.micStatus}
                notificationPermission={wc.notificationPermission}
                lastCallBytes={wc.lastCallBytes}
                audioPrefs={wc.audioPrefs}
                blockedNumbers={wc.blockedNumbers}
                referral={wc.referral}
                onCheckMic={wc.checkMicPermission}
                onRequestNotifications={wc.requestNotificationPermission}
                onUpdateAudioPrefs={wc.updateAudioPreferences}
                onRequestPhoneVerification={wc.requestPhoneVerification}
                onVerifyPhoneCode={wc.verifyPhoneCode}
                onUpdateProfile={wc.updateProfile}
                onApplyReferral={wc.applyReferral}
                onOpenShareInvite={() => setShareModalOpen(true)}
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
                  onClick={() => openTab('history', 'all')}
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
                    const isOutgoing = call.callerNumber === wc.worldNumber;
                    const peerWorld = isOutgoing
                      ? call.calleeNumber
                      : call.callerNumber;
                    const peerMobile = isOutgoing
                      ? call.calleeMobile
                      : call.callerMobile;
                    const peer = peerMobile || peerWorld;
                    const contact = contacts.find(
                      (c) =>
                        numbersMatch(c.number, peerMobile) ||
                        numbersMatch(c.number, peerWorld)
                    );
                    const isMissedIncoming =
                      !isOutgoing &&
                      (call.status === 'missed' ||
                        call.status === 'rejected' ||
                        call.status === 'busy' ||
                        call.status === 'blocked');
                    const statusText =
                      call.durationSeconds > 0
                        ? formatDuration(call.durationSeconds)
                        : call.status === 'missed'
                          ? 'Appel manqué'
                          : call.status === 'rejected'
                            ? 'Appel refusé'
                            : call.status === 'busy'
                              ? 'Ligne occupée'
                              : call.status === 'blocked'
                                ? 'Bloqué'
                                : call.status === 'ringing'
                                  ? 'En cours'
                                  : 'Non abouti';
                    return (
                      <li
                        key={call.id}
                        className="flex items-center justify-between gap-2 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[#071026]">
                            {contact ? contact.name : peer}
                          </p>
                          <p
                            className={`text-[11px] tabular-nums ${
                              isMissedIncoming
                                ? 'font-semibold text-red-600'
                                : 'text-slate-500'
                            }`}
                          >
                            {statusText}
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

      {/* Footer */}
      <footer className="border-t border-slate-200/80 bg-white py-6 pb-24 lg:pb-6">
        <div className="mx-auto flex max-w-7xl flex-col sm:flex-row items-center justify-between gap-3 px-4 sm:px-6 text-center sm:text-left">
          <div className="space-y-0.5 text-xs text-slate-500">
            <p>© 2026 NETCALL. Tous droits réservés.</p>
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
                onClick={() => openTab(item.id, 'all')}
                className={`relative flex h-full flex-col items-center justify-center gap-1 transition-colors ${
                  active ? 'text-[#1D6BFF]' : 'text-slate-500 hover:text-[#071026]'
                }`}
              >
                <div className="relative">
                  <Icon className="h-5 w-5" strokeWidth={active ? 2.4 : 1.9} />
                  {item.badge && item.badge > 0 ? (
                    <span className="absolute -right-2 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-600 px-1 text-[9px] font-bold text-white">
                      {item.badge}
                    </span>
                  ) : null}
                </div>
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
        peerName={wc.peerName}
        callEndInfo={wc.callEndInfo}
        callSeconds={wc.callSeconds}
        callStats={wc.callStats}
        isMuted={wc.isMuted}
        isSpeakerOn={wc.isSpeakerOn}
        isVideoEnabled={wc.isVideoEnabled}
        hasRemoteVideo={wc.hasRemoteVideo}
        localVideoRef={wc.localVideoRef}
        remoteVideoRef={wc.remoteVideoRef}
        contacts={contacts}
        onAccept={wc.acceptIncomingCall}
        onReject={wc.rejectIncomingCall}
        onHangup={wc.hangupCall}
        onDismiss={wc.dismissEndedCall}
        onRetry={(target) => wc.startCall(target)}
        onToggleMute={wc.toggleMute}
        onToggleSpeaker={wc.toggleSpeaker}
        onToggleVideo={wc.toggleVideo}
        onReportNumber={(num) => setReportTarget(num)}
      />

      <ReportModal
        targetNumber={reportTarget}
        onClose={() => setReportTarget(null)}
        onSubmit={wc.reportAbuse}
      />

      <ApkDownloadModal
        open={apkModalOpen}
        onClose={() => setApkModalOpen(false)}
      />

      <ShareInviteModal
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        shareNumber={wc.mobileNumber || wc.worldNumber}
        displayName={wc.displayName}
        referral={wc.referral}
      />

      <OfflineIndicator />
    </div>
  );
}
