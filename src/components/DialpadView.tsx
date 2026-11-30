import { useMemo, useState } from 'react';
import { Delete, Phone, UserPlus, ChevronDown, ChevronUp } from 'lucide-react';
import { Contact } from '../types/worldcall.ts';
import { soundEngine } from '../utils/audio.ts';
import { isValidWorldNumber, normalizeWorldNumber } from '../utils/storage.ts';
import { AdSlot } from './AdSlot.tsx';

interface DialpadViewProps {
  myWorldNumber: string | null;
  wsConnected: boolean;
  contacts: Contact[];
  onCall: (targetNumber: string) => void;
  onQuickSaveContact: (number: string) => void;
}

const DIAL_KEYS = [
  { digit: '1', sub: '' },
  { digit: '2', sub: 'ABC' },
  { digit: '3', sub: 'DEF' },
  { digit: '4', sub: 'GHI' },
  { digit: '5', sub: 'JKL' },
  { digit: '6', sub: 'MNO' },
  { digit: '7', sub: 'PQRS' },
  { digit: '8', sub: 'TUV' },
  { digit: '9', sub: 'WXYZ' },
  { digit: '*', sub: '' },
  { digit: '0', sub: '+' },
  { digit: '#', sub: '' },
];

const QUICK_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export function DialpadView({
  wsConnected,
  contacts,
  onCall,
  onQuickSaveContact,
}: DialpadViewProps) {
  const [dialValue, setDialValue] = useState('');
  const [showAllLetters, setShowAllLetters] = useState(false);

  const normalized = normalizeWorldNumber(dialValue);
  const canCall = isValidWorldNumber(normalized) && wsConnected;

  const matchedContact = useMemo(() => {
    if (!normalized) return null;
    return (
      contacts.find((c) => normalizeWorldNumber(c.number) === normalized) ||
      null
    );
  }, [contacts, normalized]);

  const suggestedMatches = useMemo(() => {
    if (normalized.length < 2 || matchedContact) return [];
    return contacts
      .filter(
        (c) =>
          normalizeWorldNumber(c.number).includes(normalized) ||
          c.name.toLowerCase().includes(dialValue.trim().toLowerCase())
      )
      .slice(0, 3);
  }, [contacts, dialValue, matchedContact, normalized]);

  const appendChar = (char: string) => {
    soundEngine.playDtmf(char);
    setDialValue((prev) => {
      if (prev.length >= 12) return prev;
      // If appending a letter, replace trailing letter or append at end
      if (/^[A-Z]$/.test(char)) {
        const withoutTrailingLetter = prev.replace(/[A-Z]+$/, '');
        return `${withoutTrailingLetter}${char}`;
      }
      if (char === '*' || char === '#') return prev;
      // Only allow digits before any trailing letter
      const cleanDigits = prev.replace(/[A-Z]+$/, '');
      return `${cleanDigits}${char}`;
    });
  };

  const handleBackspace = () => {
    setDialValue((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setDialValue('');
  };

  return (
    <div className="flex flex-col items-center">
      {/* Android-style Number Display Area */}
      <div className="w-full rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">
            Numéro WORLD CALL à composer
          </span>
          {normalized.length > 0 && !matchedContact && isValidWorldNumber(normalized) && (
            <button
              type="button"
              onClick={() => onQuickSaveContact(normalized)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold text-[#1D6BFF] transition-colors hover:bg-blue-50 whitespace-nowrap shrink-0"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Enregistrer
            </button>
          )}
        </div>

        <div className="mt-2 flex items-center gap-2">
          <input
            type="text"
            value={dialValue}
            onChange={(e) => {
              const next = e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '');
              if (next.length <= 12) setDialValue(next);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canCall) {
                onCall(normalized);
              }
            }}
            placeholder="Ex : 100002B"
            aria-label="Saisir un numéro WORLD CALL"
            className="w-full bg-transparent text-center font-mono text-3xl sm:text-4xl font-bold tracking-wider text-[#071026] placeholder:text-slate-300 focus:outline-none tabular-nums"
          />
          {dialValue.length > 0 && (
            <button
              type="button"
              onClick={handleBackspace}
              onDoubleClick={handleClear}
              aria-label="Effacer un caractère"
              title="Effacer (double-clic pour tout effacer)"
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-[#071026] active:scale-95"
            >
              <Delete className="h-5 w-5" />
            </button>
          )}
        </div>

        <div className="mt-2 min-h-[24px] text-center">
          {matchedContact ? (
            <p className="text-sm font-semibold text-[#1D6BFF]">
              {matchedContact.name}
            </p>
          ) : normalized.length > 0 && !isValidWorldNumber(normalized) ? (
            <p className="text-xs text-slate-500">
              Composez les chiffres puis sélectionnez la lettre finale (ex. 100002B)
            </p>
          ) : (
            <p className="text-xs text-slate-400">
              Appels vocaux gratuits en haute définition via Internet
            </p>
          )}
        </div>

        {/* Contact Suggestions while dialing */}
        {suggestedMatches.length > 0 && (
          <div className="mt-3 flex flex-col gap-1 border-t border-slate-100 pt-2.5">
            {suggestedMatches.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setDialValue(c.number)}
                className="flex min-h-[44px] items-center justify-between rounded-xl px-3 py-2 text-left transition-colors hover:bg-slate-50"
              >
                <span className="truncate text-sm font-semibold text-[#071026]">
                  {c.name}
                </span>
                <span className="font-mono text-xs font-semibold text-[#1D6BFF] tabular-nums">
                  {c.number}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Quick Final Letter Selector (Essential for WORLD CALL numbers like 100001A) */}
        <div className="mt-4 border-t border-slate-100 pt-3">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-medium text-slate-500">
              Lettre finale du numéro
            </span>
            <button
              type="button"
              onClick={() => setShowAllLetters((v) => !v)}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[#1D6BFF] hover:bg-blue-50 whitespace-nowrap shrink-0"
            >
              {showAllLetters ? (
                <>
                  Réduire <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Toutes (A–Z) <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>

          <div
            className={
              showAllLetters
                ? 'grid grid-cols-7 sm:grid-cols-9 gap-1.5'
                : 'flex items-center gap-1.5 overflow-x-auto pb-1'
            }
          >
            {(showAllLetters ? QUICK_LETTERS : QUICK_LETTERS.slice(0, 8)).map(
              (letter) => {
                const isSelected = normalized.endsWith(letter);
                return (
                  <button
                    key={letter}
                    type="button"
                    onClick={() => appendChar(letter)}
                    className={`flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl font-mono text-sm font-bold transition-all active:scale-95 ${
                      isSelected
                        ? 'bg-[#1D6BFF] text-white shadow-sm'
                        : 'bg-slate-100 text-[#071026] hover:bg-blue-50 hover:text-[#1D6BFF]'
                    }`}
                  >
                    {letter}
                  </button>
                );
              }
            )}
          </div>
        </div>
      </div>

      {/* Android Numeric Keypad */}
      <div className="mt-5 grid w-full max-w-[340px] grid-cols-3 gap-3.5 sm:gap-4">
        {DIAL_KEYS.map((item) => (
          <button
            key={item.digit}
            type="button"
            onClick={() => appendChar(item.digit)}
            className="group flex h-[64px] sm:h-[68px] flex-col items-center justify-center rounded-full border border-slate-200/80 bg-white text-[#071026] shadow-xs transition-all duration-150 hover:border-blue-200 hover:bg-blue-50/70 active:scale-95 active:bg-[#1D6BFF] active:text-white"
          >
            <span className="font-mono text-2xl font-bold leading-none tabular-nums">
              {item.digit}
            </span>
            {item.sub && (
              <span className="mt-1 text-[10px] font-semibold tracking-widest text-slate-400 group-active:text-blue-100">
                {item.sub}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Primary Call CTA */}
      <div className="mt-6 flex w-full max-w-[340px] items-center justify-center gap-4">
        <button
          type="button"
          disabled={!canCall}
          onClick={() => onCall(normalized)}
          className={`flex h-14 w-full items-center justify-center gap-2.5 rounded-full text-base font-bold transition-all active:scale-[0.98] ${
            canCall
              ? 'bg-[#1D6BFF] text-white shadow-lg shadow-blue-600/25 hover:bg-[#1557D6]'
              : 'cursor-not-allowed bg-slate-200 text-slate-400'
          }`}
        >
          <Phone className="h-5 w-5" />
          <span>Appeler</span>
        </button>
      </div>

      {/* Required Ad Slot directly under the dialpad */}
      <div className="mt-6 w-full">
        <AdSlot slotId="dialpad-bottom" compact />
      </div>
    </div>
  );
}
