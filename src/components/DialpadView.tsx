import { useEffect, useMemo, useRef, useState } from 'react';
import { Delete, Phone, UserPlus, ChevronDown, ChevronUp } from 'lucide-react';
import { Contact, DialTargetStatus } from '../types/worldcall.ts';
import { soundEngine } from '../utils/audio.ts';
import {
  isValidDialTarget,
  normalizeDialTarget,
  numbersMatch,
} from '../utils/storage.ts';
import { AdSlot } from './AdSlot.tsx';

interface DialpadViewProps {
  myWorldNumber: string | null;
  wsConnected: boolean;
  contacts: Contact[];
  onCall: (targetNumber: string) => void;
  onQuickSaveContact: (number: string) => void;
  onCheckTarget?: (target: string) => Promise<DialTargetStatus | null>;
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
  myWorldNumber,
  wsConnected,
  contacts,
  onCall,
  onQuickSaveContact,
  onCheckTarget,
}: DialpadViewProps) {
  const [dialValue, setDialValue] = useState('');
  const [showLetters, setShowLetters] = useState(false);
  const [targetLookup, setTargetLookup] = useState<{
    target: string;
    status: DialTargetStatus | null;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);

  const normalized = normalizeDialTarget(dialValue);
  const isTargetValid = isValidDialTarget(normalized);
  const canCall = isTargetValid && wsConnected;

  useEffect(() => {
    if (!onCheckTarget || !isTargetValid || !wsConnected) {
      setTargetLookup(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const result = await onCheckTarget(normalized);
      if (!cancelled) {
        setTargetLookup({ target: normalized, status: result });
      }
    }, 320);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isTargetValid, normalized, onCheckTarget, wsConnected]);

  const activeTargetStatus =
    targetLookup && targetLookup.target === normalized
      ? targetLookup.status
      : null;

  const matchedContact = useMemo(() => {
    if (!normalized) return null;
    return contacts.find((c) => numbersMatch(c.number, normalized)) || null;
  }, [contacts, normalized]);

  const suggestedMatches = useMemo(() => {
    if (normalized.length < 2 || matchedContact) return [];
    const q = dialValue.trim().toLowerCase();
    return contacts
      .filter(
        (c) =>
          normalizeDialTarget(c.number).includes(normalized) ||
          c.name.toLowerCase().includes(q)
      )
      .slice(0, 3);
  }, [contacts, dialValue, matchedContact, normalized]);

  const appendChar = (char: string) => {
    soundEngine.playDtmf(char === '+' ? '0' : char);
    setDialValue((prev) => {
      if (prev.length >= 16) return prev;
      if (char === '+') {
        if (prev.length === 0) return '+';
        return prev;
      }
      if (/^[A-Z]$/.test(char)) {
        if (prev.startsWith('+')) return prev;
        const withoutTrailingLetter = prev.replace(/[A-Z]+$/, '');
        return `${withoutTrailingLetter}${char}`;
      }
      if (char === '*' || char === '#') return prev;
      const cleanDigits = prev.replace(/[A-Z]+$/, '');
      return `${cleanDigits}${char}`;
    });
  };

  const handleZeroPointerDown = () => {
    longPressFiredRef.current = false;
    longPressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      appendChar('+');
    }, 450);
  };

  const handleZeroPointerUp = () => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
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
            Numéro portable à composer
          </span>
          {normalized.length > 0 && !matchedContact && isTargetValid && (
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
          <button
            type="button"
            onClick={() => appendChar('+')}
            disabled={dialValue.length > 0}
            aria-label="Ajouter l'indicatif +"
            title="Ajouter + pour un numéro international"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-slate-100 font-mono text-lg font-bold text-[#071026] transition-colors hover:bg-blue-50 hover:text-[#1D6BFF] disabled:opacity-40"
          >
            +
          </button>

          <input
            type="tel"
            value={dialValue}
            onChange={(e) => {
              const raw = e.target.value.toUpperCase().replace(/[^0-9A-Z+]/g, '');
              const cleaned = raw.startsWith('+')
                ? `+${raw.slice(1).replace(/[+A-Z]/g, '')}`
                : raw.replace(/\+/g, '');
              if (cleaned.length <= 16) setDialValue(cleaned);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canCall) {
                onCall(normalized);
              }
            }}
            placeholder="+33 6 12 34 56 78"
            aria-label="Saisir un numéro de téléphone portable"
            className="w-full min-w-0 bg-transparent text-center font-mono text-2xl sm:text-3xl font-bold tracking-wide text-[#071026] placeholder:text-slate-300 focus:outline-none tabular-nums"
          />

          {dialValue.length > 0 ? (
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
          ) : (
            <div className="min-w-[44px] shrink-0" />
          )}
        </div>

        <div className="mt-2 min-h-[24px] text-center space-y-0.5">
          {matchedContact && (
            <p className="text-sm font-semibold text-[#1D6BFF]">
              {matchedContact.name}
            </p>
          )}
          {activeTargetStatus ? (
            activeTargetStatus.exists ? (
              activeTargetStatus.worldNumber === myWorldNumber ? (
                <p className="text-xs font-medium text-amber-600">
                  C’est votre propre numéro
                </p>
              ) : activeTargetStatus.isSuspended ? (
                <p className="text-xs font-medium text-red-600">
                  Ce numéro est temporairement indisponible
                </p>
              ) : activeTargetStatus.isFriend ? (
                <p
                  className={`inline-flex items-center justify-center gap-1.5 text-xs font-semibold ${
                    activeTargetStatus.isOnline
                      ? 'text-emerald-600'
                      : 'text-slate-500'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      activeTargetStatus.isOnline ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                  {activeTargetStatus.isBusy
                    ? 'Ami NETCALL · Ligne occupée'
                    : activeTargetStatus.isOnline
                      ? 'Ami NETCALL · En ligne'
                      : 'Ami NETCALL · Statut hors ligne ou masqué'}
                </p>
              ) : (
                <p className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[#1D6BFF]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#1D6BFF]" />
                  {activeTargetStatus.isVerified
                    ? 'Utilisateur NETCALL vérifié'
                    : 'Utilisateur NETCALL'}
                </p>
              )
            ) : (
              <p className="text-xs font-medium text-slate-500">
                Ce numéro n’utilise pas NETCALL (appels NETCALL uniquement)
              </p>
            )
          ) : !matchedContact && normalized.length > 0 && !isTargetValid ? (
            <p className="text-xs text-slate-500">
              Composez un numéro NETCALL complet (ex. +33612345678)
            </p>
          ) : !matchedContact ? (
            <p className="text-xs text-slate-400">
              Appels vocaux NETCALL via Internet · Maintenez 0 pour +
            </p>
          ) : null}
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

        {/* Optional WORLD CALL A-Z Suffix Selector (collapsed by default) */}
        <div className="mt-3 border-t border-slate-100 pt-2.5 flex flex-col items-center">
          <button
            type="button"
            onClick={() => setShowLetters((v) => !v)}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-slate-500 hover:bg-slate-50 hover:text-[#1D6BFF]"
          >
            <span>Composer un code interne (A–Z)</span>
            {showLetters ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {showLetters && (
            <div className="mt-2.5 grid w-full grid-cols-7 sm:grid-cols-9 gap-1.5">
              {QUICK_LETTERS.map((letter) => {
                const isSelected = normalized.endsWith(letter);
                return (
                  <button
                    key={letter}
                    type="button"
                    onClick={() => appendChar(letter)}
                    className={`flex min-h-[38px] items-center justify-center rounded-xl font-mono text-sm font-bold transition-all active:scale-95 ${
                      isSelected
                        ? 'bg-[#1D6BFF] text-white shadow-sm'
                        : 'bg-slate-100 text-[#071026] hover:bg-blue-50 hover:text-[#1D6BFF]'
                    }`}
                  >
                    {letter}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Android Numeric Keypad */}
      <div className="mt-5 grid w-full max-w-[340px] grid-cols-3 gap-3.5 sm:gap-4">
        {DIAL_KEYS.map((item) => {
          const isZero = item.digit === '0';
          return (
            <button
              key={item.digit}
              type="button"
              onPointerDown={isZero ? handleZeroPointerDown : undefined}
              onPointerUp={isZero ? handleZeroPointerUp : undefined}
              onPointerLeave={isZero ? handleZeroPointerUp : undefined}
              onClick={() => {
                if (isZero && longPressFiredRef.current) {
                  longPressFiredRef.current = false;
                  return;
                }
                appendChar(item.digit);
              }}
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
          );
        })}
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

