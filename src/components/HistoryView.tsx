import { useEffect, useMemo, useState } from 'react';
import {
  Flag,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  RefreshCw,
  ShieldBan,
  UserPlus,
} from 'lucide-react';
import { CallLogItem, Contact } from '../types/worldcall.ts';
import {
  formatDuration,
  formatFrenchDateTime,
  numbersMatch,
} from '../utils/storage.ts';
import { AdSlot } from './AdSlot.tsx';

export type HistoryFilter = 'all' | 'incoming' | 'outgoing' | 'missed';

interface HistoryViewProps {
  myWorldNumber: string | null;
  calls: CallLogItem[];
  contacts: Contact[];
  initialFilter?: HistoryFilter;
  onRefresh: () => void;
  onMarkSeen: () => void;
  onCall: (number: string) => void;
  onSaveContact: (number: string) => void;
  onBlockNumber: (number: string) => void;
  onReportNumber: (number: string) => void;
}

export function HistoryView({
  myWorldNumber,
  calls,
  contacts,
  initialFilter = 'all',
  onRefresh,
  onMarkSeen,
  onCall,
  onSaveContact,
  onBlockNumber,
  onReportNumber,
}: HistoryViewProps) {
  const [filter, setFilter] = useState<HistoryFilter>(initialFilter);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  useEffect(() => {
    onMarkSeen();
  }, [calls.length, onMarkSeen]);

  const enrichedCalls = useMemo(() => {
    return calls.map((call) => {
      const isOutgoing = call.callerNumber === myWorldNumber;
      const peerWorld = isOutgoing ? call.calleeNumber : call.callerNumber;
      const peerMobile = isOutgoing ? call.calleeMobile : call.callerMobile;
      const peer = peerMobile || peerWorld;
      const isMissed =
        call.status === 'missed' ||
        call.status === 'rejected' ||
        call.status === 'busy' ||
        call.status === 'blocked';
      const direction: 'incoming' | 'outgoing' = isOutgoing
        ? 'outgoing'
        : 'incoming';
      const contact =
        contacts.find(
          (c) =>
            numbersMatch(c.number, peerMobile) ||
            numbersMatch(c.number, peerWorld)
        ) || null;

      return {
        ...call,
        peer,
        direction,
        isMissed,
        contact,
      };
    });
  }, [calls, contacts, myWorldNumber]);

  const missedIncomingCount = useMemo(
    () =>
      enrichedCalls.filter((c) => c.isMissed && c.direction === 'incoming')
        .length,
    [enrichedCalls]
  );

  const filteredCalls = useMemo(() => {
    if (filter === 'all') return enrichedCalls;
    if (filter === 'incoming') {
      return enrichedCalls.filter((c) => c.direction === 'incoming' && !c.isMissed);
    }
    if (filter === 'outgoing') {
      return enrichedCalls.filter((c) => c.direction === 'outgoing');
    }
    return enrichedCalls.filter((c) => c.isMissed && c.direction === 'incoming');
  }, [enrichedCalls, filter]);

  const statusText = (call: (typeof enrichedCalls)[number]) => {
    if (call.status === 'completed') {
      return call.direction === 'outgoing' ? 'Appel sortant' : 'Appel entrant';
    }
    if (call.status === 'rejected') return 'Appel refusé';
    if (call.status === 'busy') return 'Ligne occupée';
    if (call.status === 'blocked') return 'Bloqué';
    if (call.status === 'active' || call.status === 'ringing') return 'En cours';
    return call.direction === 'incoming' ? 'Appel manqué' : 'Sans réponse';
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#071026]">Historique</h2>
          <p className="text-xs text-slate-500">
            {calls.length} appel{calls.length > 1 ? 's' : ''} ·{' '}
            {missedIncomingCount} manqué{missedIncomingCount > 1 ? 's' : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          aria-label="Actualiser l'historique"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#071026] hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className="h-4 w-4 text-[#1D6BFF]" />
          <span>Actualiser</span>
        </button>
      </div>

      {/* Interactive Segmented Filter */}
      <div className="grid grid-cols-4 gap-1 rounded-2xl bg-slate-200/70 p-1">
        {(
          [
            { id: 'all', label: 'Tous' },
            { id: 'incoming', label: 'Entrants' },
            { id: 'outgoing', label: 'Sortants' },
            {
              id: 'missed',
              label:
                missedIncomingCount > 0
                  ? `Manqués (${missedIncomingCount})`
                  : 'Manqués',
            },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`min-h-[40px] rounded-xl px-2 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
              filter === tab.id
                ? 'bg-white text-[#071026] shadow-xs'
                : 'text-slate-600 hover:text-[#071026]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Required Ad Slot inside Call History */}
      <AdSlot slotId="history-inline" compact />

      {/* Call List */}
      <div className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-xs">
        {filteredCalls.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-[#071026]">
              Aucun appel dans cette catégorie
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Vos appels entrants, sortants et manqués s’afficheront ici avec leur durée exacte.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {filteredCalls.map((call) => {
              const Icon = call.isMissed
                ? PhoneMissed
                : call.direction === 'outgoing'
                  ? PhoneOutgoing
                  : PhoneIncoming;

              const iconColor = call.isMissed
                ? 'bg-red-50 text-red-600'
                : call.direction === 'outgoing'
                  ? 'bg-blue-50 text-[#1D6BFF]'
                  : 'bg-emerald-50 text-emerald-600';

              return (
                <li
                  key={call.id}
                  className="flex items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50/70"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${iconColor}`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p
                        className={`truncate text-sm font-semibold ${
                          call.isMissed ? 'text-red-700' : 'text-[#071026]'
                        }`}
                      >
                        {call.contact ? call.contact.name : call.peer}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                        {call.contact && (
                          <>
                            <span className="font-mono tabular-nums">
                              {call.peer}
                            </span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span>{statusText(call)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {formatFrenchDateTime(call.startedAt)}
                        </span>
                        {call.durationSeconds > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono font-semibold text-slate-700 tabular-nums">
                              {formatDuration(call.durationSeconds)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {!call.contact && (
                      <button
                        type="button"
                        onClick={() => onSaveContact(call.peer)}
                        aria-label="Ajouter aux contacts"
                        title="Ajouter aux contacts"
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 hover:bg-blue-50 hover:text-[#1D6BFF]"
                      >
                        <UserPlus className="h-4 w-4" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onReportNumber(call.peer)}
                      aria-label="Signaler ce numéro"
                      title="Signaler ce numéro"
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 hover:bg-amber-50 hover:text-amber-600"
                    >
                      <Flag className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onBlockNumber(call.peer)}
                      aria-label="Bloquer ce numéro"
                      title="Bloquer ce numéro"
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <ShieldBan className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onCall(call.peer)}
                      aria-label={`Rappeler ${call.contact ? call.contact.name : call.peer}`}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-[#1D6BFF] text-white shadow-xs hover:bg-[#1557D6] active:scale-95"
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
    </div>
  );
}
