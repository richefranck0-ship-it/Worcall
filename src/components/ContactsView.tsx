import { useMemo, useRef, useState } from 'react';
import {
  Check,
  Contact as ContactIcon,
  Edit2,
  Flag,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldBan,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import {
  Contact,
  FriendItem,
  PendingIncomingFriend,
  PendingOutgoingFriend,
  VerifiedUserSearchResult,
} from '../types/worldcall.ts';
import {
  isValidDialTarget,
  normalizeDialTarget,
  parseVcfContacts,
} from '../utils/storage.ts';
import { AdSlot } from './AdSlot.tsx';

interface ContactsViewProps {
  contacts: Contact[];
  friends: FriendItem[];
  pendingIncomingFriends: PendingIncomingFriend[];
  pendingOutgoingFriends: PendingOutgoingFriend[];
  prefillNumber?: string | null;
  onClearPrefill?: () => void;
  onAddContact: (name: string, number: string, isFavorite: boolean) => void;
  onUpdateContact: (
    id: string,
    name: string,
    number: string,
    isFavorite: boolean
  ) => void;
  onDeleteContact: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onCall: (number: string) => void;
  onBlockNumber: (number: string) => void;
  onReportNumber: (number: string) => void;
  onImportContacts: (
    items: Array<{ name: string; number: string }>
  ) => Promise<void>;
  onCheckDirectory: () => Promise<void>;
  onSearchVerifiedUser: (
    query: string
  ) => Promise<VerifiedUserSearchResult | null>;
  onSendFriendRequest: (targetNumber: string) => Promise<boolean>;
  onRespondFriendRequest: (
    requestId: number,
    action: 'accept' | 'reject'
  ) => Promise<boolean>;
  onRemoveFriend: (worldNumber: string) => Promise<boolean>;
  onOpenShareInvite?: () => void;
}

interface DeviceContactEntry {
  name?: string[];
  tel?: string[];
}

export function ContactsView({
  contacts,
  friends,
  pendingIncomingFriends,
  pendingOutgoingFriends,
  prefillNumber,
  onClearPrefill,
  onAddContact,
  onUpdateContact,
  onDeleteContact,
  onToggleFavorite,
  onCall,
  onBlockNumber,
  onReportNumber,
  onImportContacts,
  onCheckDirectory,
  onSearchVerifiedUser,
  onSendFriendRequest,
  onRespondFriendRequest,
  onRemoveFriend,
  onOpenShareInvite,
}: ContactsViewProps) {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(Boolean(prefillNumber));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [numberInput, setNumberInput] = useState(prefillNumber || '');
  const [favInput, setFavInput] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [syncingContacts, setSyncingContacts] = useState(false);
  const vcfInputRef = useRef<HTMLInputElement | null>(null);

  // Friend search state
  const [friendQuery, setFriendQuery] = useState('');
  const [searchingFriend, setSearchingFriend] = useState(false);
  const [friendSearchResult, setFriendSearchResult] =
    useState<VerifiedUserSearchResult | null>(null);
  const [friendSearchDone, setFriendSearchDone] = useState(false);

  const supportsNativeContactPicker =
    typeof navigator !== 'undefined' &&
    'contacts' in navigator &&
    typeof (
      navigator as unknown as {
        contacts?: { select?: unknown };
      }
    ).contacts?.select === 'function';

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...contacts].sort((a, b) => {
      if (Boolean(a.isOnWorldCall) !== Boolean(b.isOnWorldCall)) {
        return a.isOnWorldCall ? -1 : 1;
      }
      return a.name.localeCompare(b.name, 'fr');
    });
    if (!q) return sorted;
    return sorted.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.number.toLowerCase().includes(q)
    );
  }, [contacts, search]);

  const openAddModal = () => {
    setEditingId(null);
    setNameInput('');
    setNumberInput('');
    setFavInput(false);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (contact: Contact) => {
    setEditingId(contact.id);
    setNameInput(contact.name);
    setNumberInput(contact.number);
    setFavInput(contact.isFavorite);
    setFormError(null);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingId(null);
    setFormError(null);
    onClearPrefill?.();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = nameInput.trim();
    const normalizedNum = normalizeDialTarget(numberInput);

    if (trimmedName.length < 1) {
      setFormError('Veuillez saisir un nom pour ce contact.');
      return;
    }
    if (!isValidDialTarget(normalizedNum)) {
      setFormError('Numéro invalide (ex. +33612345678 ou 0612345678).');
      return;
    }

    if (editingId) {
      onUpdateContact(editingId, trimmedName, normalizedNum, favInput);
    } else {
      onAddContact(trimmedName, normalizedNum, favInput);
    }
    closeModal();
  };

  const handleFriendSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = friendQuery.trim();
    if (!trimmed) return;
    setSearchingFriend(true);
    const res = await onSearchVerifiedUser(trimmed);
    setFriendSearchResult(res);
    setFriendSearchDone(true);
    setSearchingFriend(false);
  };

  const handleNativeSync = async () => {
    if (!supportsNativeContactPicker) {
      vcfInputRef.current?.click();
      return;
    }
    setSyncingContacts(true);
    try {
      const picker = (
        navigator as unknown as {
          contacts: {
            select: (
              props: string[],
              options: { multiple: boolean }
            ) => Promise<DeviceContactEntry[]>;
          };
        }
      ).contacts;
      const selected = await picker.select(['name', 'tel'], { multiple: true });
      const items: Array<{ name: string; number: string }> = [];
      for (const entry of selected) {
        const name = (entry.name?.[0] || '').trim();
        for (const tel of entry.tel || []) {
          const clean = normalizeDialTarget(tel);
          if (isValidDialTarget(clean)) {
            items.push({ name: name || clean, number: clean });
          }
        }
      }
      if (items.length > 0) {
        await onImportContacts(items);
      }
    } catch {
      // User cancelled picker
    } finally {
      setSyncingContacts(false);
    }
  };

  const handleVcfChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSyncingContacts(true);
    try {
      const text = await file.text();
      const parsed = parseVcfContacts(text);
      if (parsed.length > 0) {
        await onImportContacts(parsed);
      }
    } finally {
      setSyncingContacts(false);
    }
  };

  const handleRefreshDirectory = async () => {
    setSyncingContacts(true);
    try {
      await onCheckDirectory();
    } finally {
      setSyncingContacts(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#071026]">Contacts &amp; Amis</h2>
          <p className="text-xs text-slate-500">
            {friends.length} ami{friends.length > 1 ? 's' : ''} NETCALL ·{' '}
            {contacts.length} contact{contacts.length > 1 ? 's' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenShareInvite && (
            <button
              type="button"
              onClick={onOpenShareInvite}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#071026] hover:bg-slate-50 whitespace-nowrap"
            >
              <Share2 className="h-4 w-4 text-[#1D6BFF]" />
              <span>Inviter (lien)</span>
            </button>
          )}
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#1D6BFF] px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#1557D6] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Ajouter un contact</span>
          </button>
        </div>
      </div>

      {/* Pending Friend Requests */}
      {pendingIncomingFriends.length > 0 && (
        <section className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-[#071026]">
              Demandes d’ajout reçues ({pendingIncomingFriends.length})
            </p>
          </div>
          <ul className="space-y-2">
            {pendingIncomingFriends.map((req) => (
              <li
                key={req.requestId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3 border border-blue-100"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#071026]">
                    {req.displayName || req.mobileNumber || req.worldNumber}
                  </p>
                  {req.mobileNumber && (
                    <p className="font-mono text-xs text-slate-500 tabular-nums">
                      {req.mobileNumber}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onRespondFriendRequest(req.requestId, 'reject')}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Refuser</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRespondFriendRequest(req.requestId, 'accept')}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[#1D6BFF] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1557D6]"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Accepter</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Search Verified NETCALL User & Add Friend */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs space-y-3">
        <div>
          <h3 className="text-xs font-bold text-[#071026]">
            Rechercher un utilisateur NETCALL vérifié
          </h3>
          <p className="text-[11px] text-slate-500">
            Saisissez un numéro de téléphone portable vérifié pour l’ajouter à vos amis.
          </p>
        </div>

        <form onSubmit={handleFriendSearch} className="flex gap-2">
          <input
            type="tel"
            value={friendQuery}
            onChange={(e) => {
              setFriendQuery(e.target.value);
              setFriendSearchDone(false);
            }}
            placeholder="+33 6 12 34 56 78"
            className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 px-3.5 font-mono text-sm font-semibold text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
          />
          <button
            type="submit"
            disabled={searchingFriend || !friendQuery.trim()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#071026] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0A1734] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Search className="h-3.5 w-3.5" />
            <span>{searchingFriend ? '...' : 'Chercher'}</span>
          </button>
        </form>

        {friendSearchDone && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            {!friendSearchResult || !friendSearchResult.found || !friendSearchResult.user ? (
              <p className="text-xs text-slate-600">
                Aucun utilisateur NETCALL vérifié trouvé pour ce numéro.
              </p>
            ) : friendSearchResult.user.self ? (
              <p className="text-xs text-slate-600">
                Ce numéro correspond à votre propre compte NETCALL.
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-[#071026]">
                    <span>
                      {friendSearchResult.user.displayName || 'Utilisateur NETCALL'}
                    </span>
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  </p>
                  <p className="text-[11px] text-emerald-700 font-medium">
                    Compte vérifié sur NETCALL
                  </p>
                </div>

                {friendSearchResult.user.relationStatus === 'accepted' ? (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-100 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                    <UserCheck className="h-3.5 w-3.5" />
                    Déjà ami
                  </span>
                ) : friendSearchResult.user.relationStatus === 'pending_sent' ? (
                  <span className="rounded-lg bg-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700">
                    Demande envoyée
                  </span>
                ) : friendSearchResult.user.relationStatus === 'pending_received' &&
                  friendSearchResult.user.requestId ? (
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await onRespondFriendRequest(
                        friendSearchResult.user!.requestId!,
                        'accept'
                      );
                      if (ok) setFriendSearchDone(false);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1D6BFF] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1557D6]"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Accepter</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!friendSearchResult.user?.worldNumber) return;
                      const ok = await onSendFriendRequest(
                        friendSearchResult.user.worldNumber
                      );
                      if (ok) setFriendSearchDone(false);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1D6BFF] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1557D6]"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Ajouter en ami</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Accepted Friends Quick List */}
        {friends.length > 0 && (
          <div className="border-t border-slate-100 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-[#071026]">
                Amis NETCALL ({friends.length})
              </p>
              {pendingOutgoingFriends.length > 0 && (
                <span className="text-[11px] text-slate-500">
                  {pendingOutgoingFriends.length} demande
                  {pendingOutgoingFriends.length > 1 ? 's' : ''} en attente
                </span>
              )}
            </div>
            <ul className="divide-y divide-slate-100">
              {friends.map((friend) => {
                const dialTarget = friend.mobileNumber || friend.worldNumber;
                return (
                  <li
                    key={friend.worldNumber}
                    className="flex items-center justify-between gap-2 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 truncate text-sm font-semibold text-[#071026]">
                        <span className="truncate">
                          {friend.displayName || dialTarget}
                        </span>
                        {friend.isVerified && (
                          <ShieldCheck
                            className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                            aria-label="Numéro vérifié"
                          />
                        )}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 text-[11px]">
                        <span className="font-mono text-slate-500 tabular-nums">
                          {dialTarget}
                        </span>
                        {friend.shareStatus ? (
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              friend.isOnline ? 'text-emerald-600' : 'text-slate-400'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                friend.isOnline ? 'bg-emerald-500' : 'bg-slate-300'
                              }`}
                            />
                            {friend.isOnline ? 'Disponible' : 'Hors ligne'}
                          </span>
                        ) : (
                          <span className="text-slate-400">Statut privé</span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onReportNumber(dialTarget)}
                        title="Signaler cet utilisateur"
                        className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl text-slate-400 hover:bg-amber-50 hover:text-amber-600"
                      >
                        <Flag className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveFriend(friend.worldNumber)}
                        title="Retirer des amis"
                        className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <UserX className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onCall(dialTarget)}
                        aria-label={`Appeler ${friend.displayName || dialTarget}`}
                        className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-[#1D6BFF] text-white hover:bg-[#1557D6] active:scale-95"
                      >
                        <Phone className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      {/* Phone Book Sync Strip */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
        <input
          ref={vcfInputRef}
          type="file"
          accept=".vcf,text/vcard"
          onChange={handleVcfChange}
          className="hidden"
        />
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#071026]">
              Importer les contacts du téléphone
            </p>
            <p className="text-[11px] text-slate-500">
              Sauvegarde sécurisée et détection de vos proches sur NETCALL
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {supportsNativeContactPicker && (
              <button
                type="button"
                disabled={syncingContacts}
                onClick={handleNativeSync}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#071026] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0A1734] disabled:opacity-60 whitespace-nowrap"
              >
                <ContactIcon className="h-3.5 w-3.5 text-blue-300" />
                <span>Importer du téléphone</span>
              </button>
            )}
            <button
              type="button"
              disabled={syncingContacts}
              onClick={() => vcfInputRef.current?.click()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#071026] hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5 text-[#1D6BFF]" />
              <span>Importer (.vcf)</span>
            </button>
            {contacts.length > 0 && (
              <button
                type="button"
                disabled={syncingContacts}
                onClick={handleRefreshDirectory}
                title="Actualiser les contacts actifs sur NETCALL"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#1D6BFF] hover:bg-blue-50 disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncingContacts ? 'animate-spin' : ''}`}
                />
                <span>Actualiser</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Search Bar */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher un nom ou un numéro..."
          className="h-12 w-full rounded-2xl border border-slate-200 bg-white pl-10 pr-4 text-sm text-[#071026] placeholder:text-slate-400 focus:border-[#1D6BFF] focus:outline-none"
        />
      </div>

      {/* Contact List */}
      <div className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-xs">
        {filteredContacts.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-[#071026]">
              {search
                ? 'Aucun contact ne correspond à votre recherche.'
                : 'Votre répertoire est vide.'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Synchronisez vos contacts du téléphone ou ajoutez un numéro portable pour appeler sur NETCALL.
            </p>
            {!search && (
              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  onClick={handleNativeSync}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#071026] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0A1734]"
                >
                  <ContactIcon className="h-4 w-4 text-blue-300" />
                  Synchroniser mes contacts
                </button>
                <button
                  type="button"
                  onClick={openAddModal}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-50 px-4 py-2 text-sm font-semibold text-[#1D6BFF] hover:bg-blue-100"
                >
                  <Plus className="h-4 w-4" />
                  Ajouter manuellement
                </button>
              </div>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {filteredContacts.map((contact) => {
              const initials = contact.name
                .split(' ')
                .map((p) => p[0])
                .join('')
                .slice(0, 2)
                .toUpperCase();

              return (
                <li
                  key={contact.id}
                  className="flex items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50/70"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#0A1734] text-sm font-bold text-white">
                      {initials || 'NC'}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#071026]">
                        {contact.name}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <p className="font-mono text-xs font-medium text-slate-500 tabular-nums">
                          {contact.number}
                        </p>
                        {contact.isOnWorldCall ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                contact.isOnline ? 'bg-emerald-500' : 'bg-blue-500'
                              }`}
                            />
                            {contact.isFriend && contact.isOnline
                              ? 'Ami · En ligne'
                              : contact.isVerified
                                ? 'Vérifié NETCALL'
                                : 'Sur NETCALL'}
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium text-slate-400">
                            Hors NETCALL
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {contact.isOnWorldCall && !contact.isFriend && contact.matchedWorldNumber && (
                      <button
                        type="button"
                        onClick={() => onSendFriendRequest(contact.matchedWorldNumber!)}
                        title="Ajouter comme ami NETCALL"
                        aria-label="Ajouter comme ami NETCALL"
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#1D6BFF] hover:bg-blue-50"
                      >
                        <UserPlus className="h-4 w-4" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onToggleFavorite(contact.id)}
                      aria-label={
                        contact.isFavorite
                          ? 'Retirer des favoris'
                          : 'Ajouter aux favoris'
                      }
                      className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors ${
                        contact.isFavorite
                          ? 'text-amber-500 hover:bg-amber-50'
                          : 'text-slate-400 hover:bg-slate-100 hover:text-amber-500'
                      }`}
                    >
                      <Star
                        className="h-4 w-4"
                        fill={contact.isFavorite ? 'currentColor' : 'none'}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(contact)}
                      aria-label="Modifier le contact"
                      className="hidden sm:flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-slate-100 hover:text-[#071026]"
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onReportNumber(contact.number)}
                      aria-label="Signaler ce numéro"
                      title="Signaler ce numéro"
                      className="hidden sm:flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-amber-50 hover:text-amber-600"
                    >
                      <Flag className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onBlockNumber(contact.number)}
                      aria-label="Bloquer ce numéro"
                      title="Bloquer ce numéro"
                      className="hidden sm:flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
                    >
                      <ShieldBan className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteContact(contact.id)}
                      aria-label="Supprimer le contact"
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onCall(contact.number)}
                      aria-label={`Appeler ${contact.name}`}
                      className="ml-1 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-[#1D6BFF] text-white shadow-sm transition-transform hover:bg-[#1557D6] active:scale-95"
                    >
                      <Phone className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Required Ad Slot at bottom of Contacts */}
      <div className="pt-2">
        <AdSlot slotId="contacts-bottom" />
      </div>

      {/* Add/Edit Contact Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#071026]/60 p-0 sm:p-4 backdrop-blur-xs">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#071026]">
                {editingId ? 'Modifier le contact' : 'Nouveau contact'}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Fermer"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-[#071026]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600">
                  Nom du contact
                </label>
                <input
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="Ex : Marc Dupont"
                  className="mt-1.5 h-12 w-full rounded-xl border border-slate-200 px-3.5 text-sm text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600">
                  Numéro de téléphone portable
                </label>
                <input
                  type="tel"
                  value={numberInput}
                  onChange={(e) =>
                    setNumberInput(
                      e.target.value.toUpperCase().replace(/[^0-9A-Z+ ]/g, '')
                    )
                  }
                  placeholder="Ex : +33 6 12 34 56 78"
                  className="mt-1.5 h-12 w-full rounded-xl border border-slate-200 px-3.5 font-mono text-sm font-semibold text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
                />
              </div>

              <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-slate-200 px-3.5 py-2">
                <input
                  type="checkbox"
                  checked={favInput}
                  onChange={(e) => setFavInput(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#1D6BFF]"
                />
                <span className="text-sm font-medium text-[#071026]">
                  Ajouter aux Favoris (appel rapide)
                </span>
              </label>

              {formError && (
                <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="min-h-[44px] rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] rounded-xl bg-[#1D6BFF] px-5 py-2 text-sm font-semibold text-white hover:bg-[#1557D6]"
                >
                  Enregistrer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
