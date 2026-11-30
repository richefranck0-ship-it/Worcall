import { useMemo, useState } from 'react';
import {
  Edit2,
  Phone,
  Plus,
  Search,
  ShieldBan,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { Contact } from '../types/worldcall.ts';
import { isValidWorldNumber, normalizeWorldNumber } from '../utils/storage.ts';
import { AdSlot } from './AdSlot.tsx';

interface ContactsViewProps {
  contacts: Contact[];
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
}

export function ContactsView({
  contacts,
  prefillNumber,
  onClearPrefill,
  onAddContact,
  onUpdateContact,
  onDeleteContact,
  onToggleFavorite,
  onCall,
  onBlockNumber,
}: ContactsViewProps) {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(Boolean(prefillNumber));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [numberInput, setNumberInput] = useState(prefillNumber || '');
  const [favInput, setFavInput] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...contacts].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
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
    const normalizedNum = normalizeWorldNumber(numberInput);

    if (trimmedName.length < 1) {
      setFormError('Veuillez saisir un nom pour ce contact.');
      return;
    }
    if (!isValidWorldNumber(normalizedNum)) {
      setFormError('Numéro WORLD CALL invalide (ex. 100002B).');
      return;
    }

    if (editingId) {
      onUpdateContact(editingId, trimmedName, normalizedNum, favInput);
    } else {
      onAddContact(trimmedName, normalizedNum, favInput);
    }
    closeModal();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#071026]">Contacts</h2>
          <p className="text-xs text-slate-500">
            Enregistrés localement sur cet appareil · {contacts.length} contact
            {contacts.length > 1 ? 's' : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#1D6BFF] px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#1557D6] whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>Ajouter un contact</span>
        </button>
      </div>

      {/* Search Bar */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher un nom ou un numéro WORLD CALL..."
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
                : 'Votre répertoire WORLD CALL est vide.'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Ajoutez les numéros de vos proches pour les appeler en un clic.
            </p>
            {!search && (
              <button
                type="button"
                onClick={openAddModal}
                className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-50 px-4 py-2 text-sm font-semibold text-[#1D6BFF] hover:bg-blue-100"
              >
                <Plus className="h-4 w-4" />
                Créer un premier contact
              </button>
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
                      {initials || 'WC'}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#071026]">
                        {contact.name}
                      </p>
                      <p className="font-mono text-xs font-medium text-slate-500 tabular-nums">
                        {contact.number}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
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
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-slate-100 hover:text-[#071026]"
                    >
                      <Edit2 className="h-4 w-4" />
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
                  Numéro WORLD CALL
                </label>
                <input
                  type="text"
                  value={numberInput}
                  onChange={(e) =>
                    setNumberInput(
                      e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '')
                    )
                  }
                  placeholder="Ex : 100002B"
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
