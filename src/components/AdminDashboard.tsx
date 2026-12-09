import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  Activity,
  ArrowLeft,
  Ban,
  CheckCircle2,
  Flag,
  LogOut,
  PhoneCall,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { formatDuration, formatFrenchDateTime } from '../utils/storage.ts';

interface AdminDashboardProps {
  onBackToPhone: () => void;
}

interface AdminOverview {
  totalUsers: number;
  suspendedUsers: number;
  totalCalls: number;
  completedCalls: number;
  missedCalls: number;
  totalDurationSeconds: number;
  totalBlocked: number;
  onlineCount: number;
  activeCallCount: number;
  onlineNumbers: string[];
  activeCalls: Array<{
    callId: number | null;
    caller: string;
    callee: string;
    startedAt: number | null;
    answeredAt: number | null;
  }>;
}

interface AdminUserRow {
  id: number;
  worldNumber: string;
  mobileNumber: string | null;
  sequenceNum: number;
  isSuspended: boolean;
  isOnline: boolean;
  inCallWith: string | null;
  lastSeenAt: string;
  createdAt: string;
  totalCalls: number;
}

interface AdminCallRow {
  id: number;
  callerNumber: string;
  calleeNumber: string;
  status: string;
  startedAt: string;
  durationSeconds: number;
}

interface AdminReportRow {
  id: number;
  reporterNumber: string;
  reportedNumber: string;
  reason: string;
  details: string | null;
  createdAt: string;
}

export function AdminDashboard({ onBackToPhone }: AdminDashboardProps) {
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [usersList, setUsersList] = useState<AdminUserRow[]>([]);
  const [callsList, setCallsList] = useState<AdminCallRow[]>([]);
  const [reportsList, setReportsList] = useState<AdminReportRow[]>([]);
  const [dataError, setDataError] = useState<string | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [search, setSearch] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFbUser(user);
      if (user) {
        try {
          const token = await user.getIdToken();
          setIdToken(token);
        } catch {
          setIdToken(null);
        }
      } else {
        setIdToken(null);
      }
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  const loadAdminData = useCallback(async (token: string) => {
    setLoadingData(true);
    setDataError(null);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [ovRes, usrRes, callRes, repRes] = await Promise.all([
        fetch('/api/admin/overview', { headers }),
        fetch('/api/admin/users', { headers }),
        fetch('/api/admin/calls', { headers }),
        fetch('/api/admin/reports', { headers }),
      ]);

      if (!ovRes.ok) {
        const errData = await ovRes.json().catch(() => ({}));
        setDataError(
          errData.error || 'Accès administrateur refusé pour ce compte.'
        );
        setLoadingData(false);
        return;
      }

      const [ovData, usrData, callData, repData] = await Promise.all([
        ovRes.json(),
        usrRes.json(),
        callRes.json(),
        repRes.json(),
      ]);

      setOverview(ovData);
      setUsersList(Array.isArray(usrData.users) ? usrData.users : []);
      setCallsList(Array.isArray(callData.calls) ? callData.calls : []);
      setReportsList(Array.isArray(repData.reports) ? repData.reports : []);
    } catch {
      setDataError('Impossible de charger les données d’administration.');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (!idToken) return;
    loadAdminData(idToken);

    let closed = false;
    async function connectAdminWs() {
      try {
        const ticketRes = await fetch('/api/admin/ws-ticket', {
          method: 'POST',
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (!ticketRes.ok || closed) return;
        const { wsTicket } = await ticketRes.json();
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(JSON.stringify({ type: 'admin-auth', ticket: wsTicket }));
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'admin:live') {
              setOverview((prev) =>
                prev
                  ? {
                      ...prev,
                      onlineCount: msg.onlineCount,
                      activeCallCount: msg.activeCallCount,
                      onlineNumbers: msg.onlineNumbers,
                      activeCalls: msg.activeCalls,
                    }
                  : prev
              );
              const onlineSet = new Set<string>(msg.onlineNumbers || []);
              const callMap = new Map<string, string>();
              for (const c of msg.activeCalls || []) {
                callMap.set(c.caller, c.callee);
                callMap.set(c.callee, c.caller);
              }
              setUsersList((prev) =>
                prev.map((u) => ({
                  ...u,
                  isOnline: onlineSet.has(u.worldNumber),
                  inCallWith: callMap.get(u.worldNumber) ?? null,
                }))
              );
            }
          } catch {
            // Ignore malformed socket message
          }
        };
      } catch {
        // Ignore WS connection errors
      }
    }

    connectAdminWs();

    return () => {
      closed = true;
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [idToken, loadAdminData]);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const token = await result.user.getIdToken();
      setIdToken(token);
    } catch {
      setAuthError('Connexion Google annulée ou bloquée par le navigateur.');
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setIdToken(null);
    setOverview(null);
  };

  const handleToggleSuspend = async (worldNumber: string, suspend: boolean) => {
    if (!idToken) return;
    await fetch(`/api/admin/users/${encodeURIComponent(worldNumber)}/suspend`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ isSuspended: suspend }),
    });
    loadAdminData(idToken);
  };

  const handleDisconnect = async (worldNumber: string) => {
    if (!idToken) return;
    await fetch(
      `/api/admin/users/${encodeURIComponent(worldNumber)}/disconnect`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      }
    );
    loadAdminData(idToken);
  };

  const handleDeleteUser = async (worldNumber: string) => {
    if (!idToken) return;
    await fetch(`/api/admin/users/${encodeURIComponent(worldNumber)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    loadAdminData(idToken);
  };

  const handleResetAll = async () => {
    if (!idToken || resetting) return;
    setResetting(true);
    setResetNotice(null);
    try {
      const res = await fetch('/api/admin/reset-all', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (res.ok) {
        setConfirmReset(false);
        setResetNotice(
          'Tous les numéros liés, contacts et journaux ont été remis à zéro.'
        );
        await loadAdminData(idToken);
      } else {
        setResetNotice('Impossible de réinitialiser les données.');
      }
    } catch {
      setResetNotice('Erreur réseau lors de la réinitialisation.');
    } finally {
      setResetting(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = search.trim().toUpperCase();
    if (!q) return usersList;
    return usersList.filter(
      (u) =>
        u.worldNumber.includes(q) ||
        (u.mobileNumber && u.mobileNumber.toUpperCase().includes(q))
    );
  }, [search, usersList]);

  return (
    <div className="min-h-screen bg-[#F4F7FB] text-[#071026]">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToPhone}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#071026] hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Téléphone</span>
            </button>
            <h1 className="truncate text-base sm:text-lg font-bold text-[#071026]">
              NETCALL · Console Administrateur
            </h1>
          </div>

          {fbUser && (
            <div className="flex items-center gap-3 shrink-0">
              <span className="hidden md:inline text-xs font-medium text-slate-600">
                {fbUser.email}
              </span>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-semibold text-[#071026] hover:bg-slate-200 whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Déconnexion</span>
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-8">
        {authLoading ? (
          <div className="rounded-3xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            Vérification de la session administrateur...
          </div>
        ) : !fbUser || !idToken ? (
          <div className="mx-auto max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xs">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#071026] text-white">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-xl font-bold text-[#071026]">
              Accès Administration
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              Connectez-vous avec votre compte Google administrateur pour superviser les utilisateurs WORLD CALL et consulter les statistiques d’appels en temps réel.
            </p>
            {authError && (
              <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {authError}
              </p>
            )}
            <button
              type="button"
              onClick={handleSignIn}
              className="mt-6 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D6BFF] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1557D6]"
            >
              <span>Se connecter avec Google</span>
            </button>
          </div>
        ) : dataError ? (
          <div className="mx-auto max-w-lg rounded-3xl border border-red-200 bg-white p-8 text-center">
            <p className="text-base font-bold text-red-700">{dataError}</p>
            <p className="mt-2 text-xs text-slate-500">
              Compte connecté : {fbUser.email}
            </p>
            <div className="mt-5 flex justify-center gap-3">
              <button
                type="button"
                onClick={handleSignOut}
                className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-[#071026] hover:bg-slate-50"
              >
                Changer de compte
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Refresh & Reset Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
                <span>Flux temps réel actif</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmReset(true);
                      setResetNotice(null);
                    }}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Tout remettre à zéro</span>
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-red-300 bg-red-50 px-2.5 py-1.5">
                    <span className="text-[11px] font-semibold text-red-800">
                      Supprimer tous les numéros et historiques ?
                    </span>
                    <button
                      type="button"
                      onClick={handleResetAll}
                      disabled={resetting}
                      className="min-h-[32px] rounded-lg bg-red-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {resetting ? 'Suppression...' : 'Confirmer'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      disabled={resetting}
                      className="min-h-[32px] rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Annuler
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => loadAdminData(idToken)}
                  disabled={loadingData}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#071026] hover:bg-slate-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-[#1D6BFF] ${
                      loadingData ? 'animate-spin' : ''
                    }`}
                  />
                  <span>Actualiser</span>
                </button>
              </div>
            </div>

            {resetNotice && (
              <div className="rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold text-[#071026]">
                {resetNotice}
              </div>
            )}

            {/* Real-Time KPI Grid */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Utilisateurs en ligne</span>
                  <Activity className="h-4 w-4 text-emerald-600" />
                </div>
                <p className="mt-2 font-mono text-3xl font-bold text-[#071026] tabular-nums">
                  {overview?.onlineCount ?? 0}
                </p>
                <p className="mt-1 text-xs text-slate-500 tabular-nums">
                  sur {overview?.totalUsers ?? 0} numéros attribués
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Appels en cours</span>
                  <PhoneCall className="h-4 w-4 text-[#1D6BFF]" />
                </div>
                <p className="mt-2 font-mono text-3xl font-bold text-[#1D6BFF] tabular-nums">
                  {overview?.activeCallCount ?? 0}
                </p>
                <p className="mt-1 text-xs text-slate-500 tabular-nums">
                  communications WebRTC actives
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Total appels</span>
                  <Users className="h-4 w-4 text-slate-500" />
                </div>
                <p className="mt-2 font-mono text-3xl font-bold text-[#071026] tabular-nums">
                  {overview?.totalCalls ?? 0}
                </p>
                <p className="mt-1 text-xs text-slate-500 tabular-nums">
                  {overview?.completedCalls ?? 0} aboutis · {overview?.missedCalls ?? 0} manqués
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Durée cumulée</span>
                  <CheckCircle2 className="h-4 w-4 text-slate-500" />
                </div>
                <p className="mt-2 font-mono text-3xl font-bold text-[#071026] tabular-nums">
                  {formatDuration(overview?.totalDurationSeconds ?? 0)}
                </p>
                <p className="mt-1 text-xs text-slate-500 tabular-nums">
                  {overview?.suspendedUsers ?? 0} suspendus · {overview?.totalBlocked ?? 0} blocages
                </p>
              </div>
            </div>

            {/* Active Calls Live Monitor */}
            {overview && overview.activeCalls.length > 0 && (
              <section className="rounded-3xl border border-blue-200 bg-white p-5">
                <h2 className="text-sm font-bold text-[#071026]">
                  Conversations en direct ({overview.activeCalls.length})
                </h2>
                <div className="mt-3 divide-y divide-slate-100">
                  {overview.activeCalls.map((call, idx) => (
                    <div
                      key={`${call.caller}-${call.callee}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                    >
                      <div className="flex items-center gap-2 font-mono font-semibold text-[#071026] tabular-nums">
                        <span>{call.caller}</span>
                        <span className="text-slate-400">→</span>
                        <span>{call.callee}</span>
                      </div>
                      <span className="text-xs font-semibold text-[#1D6BFF]">
                        {call.answeredAt ? 'Conversation active' : 'Sonnerie en cours'}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Users Management Table */}
            <section className="rounded-3xl border border-slate-200/80 bg-white overflow-hidden">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                <div>
                  <h2 className="text-base font-bold text-[#071026]">
                    Gestion des utilisateurs WORLD CALL
                  </h2>
                  <p className="text-xs text-slate-500">
                    Supervision des lignes, suspension et déconnexion immédiate
                  </p>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filtrer par numéro..."
                    className="h-10 w-full rounded-xl border border-slate-200 pl-9 pr-3 text-xs font-mono text-[#071026] focus:border-[#1D6BFF] focus:outline-none"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-100 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Numéro</th>
                      <th className="px-4 py-3 font-semibold">État</th>
                      <th className="px-4 py-3 font-semibold text-right">Appels</th>
                      <th className="px-4 py-3 font-semibold">Créé le</th>
                      <th className="px-5 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3">
                          <div className="font-mono text-sm font-bold text-[#071026] tabular-nums">
                            {u.mobileNumber || u.worldNumber}
                          </div>
                          {u.mobileNumber && (
                            <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {u.worldNumber}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {u.isSuspended ? (
                            <span className="font-semibold text-red-600">
                              Suspendu
                            </span>
                          ) : u.inCallWith ? (
                            <span className="font-semibold text-[#1D6BFF]">
                              En appel ({u.inCallWith})
                            </span>
                          ) : u.isOnline ? (
                            <span className="font-semibold text-emerald-600">
                              En ligne
                            </span>
                          ) : (
                            <span className="text-slate-500">Hors ligne</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-[#071026] tabular-nums">
                          {u.totalCalls}
                        </td>
                        <td className="px-4 py-3 text-slate-500 tabular-nums">
                          {formatFrenchDateTime(u.createdAt)}
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            {u.isOnline && (
                              <button
                                type="button"
                                onClick={() => handleDisconnect(u.worldNumber)}
                                title="Déconnecter"
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                              >
                                <PowerOff className="h-3.5 w-3.5" />
                                <span className="hidden sm:inline">Déconnecter</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                handleToggleSuspend(u.worldNumber, !u.isSuspended)
                              }
                              className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold ${
                                u.isSuspended
                                  ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                  : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                              }`}
                            >
                              <Ban className="h-3.5 w-3.5" />
                              <span>{u.isSuspended ? 'Réactiver' : 'Suspendre'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(u.worldNumber)}
                              aria-label={`Supprimer ${u.worldNumber}`}
                              className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredUsers.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-5 py-8 text-center text-xs text-slate-500"
                        >
                          Aucun utilisateur trouvé.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Recent Platform Calls */}
            <section className="rounded-3xl border border-slate-200/80 bg-white overflow-hidden">
              <div className="border-b border-slate-100 px-5 py-4">
                <h2 className="text-base font-bold text-[#071026]">
                  Derniers appels sur le réseau
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-100 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Appelant</th>
                      <th className="px-4 py-3 font-semibold">Destinataire</th>
                      <th className="px-4 py-3 font-semibold">Statut</th>
                      <th className="px-4 py-3 font-semibold text-right">Durée</th>
                      <th className="px-5 py-3 font-semibold text-right">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {callsList.slice(0, 30).map((call) => (
                      <tr key={call.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-mono font-semibold text-[#071026] tabular-nums">
                          {call.callerNumber}
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-[#071026] tabular-nums">
                          {call.calleeNumber}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-600">
                          {call.status}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {formatDuration(call.durationSeconds)}
                        </td>
                        <td className="px-5 py-3 text-right text-slate-500 tabular-nums">
                          {formatFrenchDateTime(call.startedAt)}
                        </td>
                      </tr>
                    ))}
                    {callsList.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-5 py-8 text-center text-xs text-slate-500"
                        >
                          Aucun appel enregistré pour le moment.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Abuse Reports Moderation Section */}
            <section className="rounded-3xl border border-slate-200/80 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <div className="flex items-center gap-2">
                  <Flag className="h-4 w-4 text-red-600" />
                  <h2 className="text-base font-bold text-[#071026]">
                    Signalements d’abus ({reportsList.length})
                  </h2>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-100 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Signalé par</th>
                      <th className="px-4 py-3 font-semibold">Cible</th>
                      <th className="px-4 py-3 font-semibold">Motif</th>
                      <th className="px-4 py-3 font-semibold">Détails</th>
                      <th className="px-5 py-3 font-semibold text-right">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportsList.map((rep) => (
                      <tr key={rep.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-mono font-semibold text-[#071026] tabular-nums">
                          {rep.reporterNumber}
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-red-700 tabular-nums">
                          {rep.reportedNumber}
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-700">
                          {rep.reason}
                        </td>
                        <td className="px-4 py-3 text-slate-500 max-w-xs truncate">
                          {rep.details || '—'}
                        </td>
                        <td className="px-5 py-3 text-right text-slate-500 tabular-nums">
                          {formatFrenchDateTime(rep.createdAt)}
                        </td>
                      </tr>
                    ))}
                    {reportsList.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-5 py-8 text-center text-xs text-slate-500"
                        >
                          Aucun signalement d’abus enregistré.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
