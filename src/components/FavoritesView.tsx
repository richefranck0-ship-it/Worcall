import { Phone, Star } from 'lucide-react';
import { Contact } from '../types/worldcall.ts';

interface FavoritesViewProps {
  contacts: Contact[];
  onCall: (number: string) => void;
  onToggleFavorite: (id: string) => void;
  onGoToContacts: () => void;
}

export function FavoritesView({
  contacts,
  onCall,
  onToggleFavorite,
  onGoToContacts,
}: FavoritesViewProps) {
  const favorites = contacts
    .filter((c) => c.isFavorite)
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#071026]">Favoris</h2>
          <p className="text-xs text-slate-500">
            Appel rapide en un seul toucher · {favorites.length} favori
            {favorites.length > 1 ? 's' : ''}
          </p>
        </div>
      </div>

      {favorites.length === 0 ? (
        <div className="rounded-3xl border border-slate-200/80 bg-white px-6 py-12 text-center shadow-xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-[#1D6BFF]">
            <Star className="h-6 w-6" />
          </div>
          <p className="mt-4 text-sm font-semibold text-[#071026]">
            Aucun contact favori pour le moment
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Ajoutez une étoile à vos contacts fréquents pour les appeler instantanément depuis cet onglet.
          </p>
          <button
            type="button"
            onClick={onGoToContacts}
            className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#1D6BFF] px-5 py-2 text-sm font-semibold text-white hover:bg-[#1557D6]"
          >
            Parcourir les contacts
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {favorites.map((fav) => {
            const initials = fav.name
              .split(' ')
              .map((p) => p[0])
              .join('')
              .slice(0, 2)
              .toUpperCase();

            return (
              <div
                key={fav.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs transition-colors hover:border-blue-200"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#0A1734] text-sm font-bold text-white">
                    {initials || 'WC'}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-[#071026]">
                      {fav.name}
                    </p>
                    <p className="font-mono text-xs font-medium text-slate-500 tabular-nums">
                      {fav.number}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(fav.id)}
                    aria-label="Retirer des favoris"
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-amber-500 hover:bg-amber-50"
                  >
                    <Star className="h-4 w-4" fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onCall(fav.number)}
                    aria-label={`Appeler ${fav.name}`}
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-[#1D6BFF] text-white shadow-sm hover:bg-[#1557D6] active:scale-95"
                  >
                    <Phone className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
