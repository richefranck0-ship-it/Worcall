import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express, { Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  addBlockedNumber,
  createCallLog,
  createUniquePhoneAccount,
  deletePhoneAccount,
  findPhoneAccountByNumber,
  getAdminOverviewStats,
  getAdminPhoneUsers,
  getAdminRecentCalls,
  getBlockedNumbersForOwner,
  getCallHistoryForNumber,
  isNumberBlocked,
  removeBlockedNumber,
  setPhoneAccountOnline,
  setPhoneAccountSuspended,
  updateCallLog,
  updateDeviceBinding,
  updateRecoveryHash,
} from './src/db/repository.ts';
import {
  AdminAuthRequest,
  DeviceAuthRequest,
  requireAdminAuth,
  requireDeviceAuth,
  verifyCsrfHeader,
} from './src/middleware/auth.ts';
import {
  generateDeviceToken,
  generateRecoveryCode,
  hashRecoveryCode,
  parseCookies,
  parseDeviceCookie,
  sha256Hex,
  signDeviceCookie,
  timingSafeHexEquals,
  verifyRecoveryCode,
} from './src/server/crypto.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WORLD_NUMBER_REGEX = /^\d{6,10}[A-Z]$/;

interface WsTicket {
  kind: 'user' | 'admin';
  worldNumber?: string;
  email?: string;
  expiresAt: number;
}

interface ClientSession {
  ws: WebSocket;
  worldNumber: string;
  inCallWith: string | null;
  activeCallId: number | null;
  callStartedAt: number | null;
  callAnsweredAt: number | null;
  connectedAt: number;
  msgCountWindow: number;
  windowResetAt: number;
}

const wsTickets = new Map<string, WsTicket>();
const onlineClients = new Map<string, ClientSession>();
const adminSockets = new Set<WebSocket>();

function issueWsTicket(ticket: Omit<WsTicket, 'expiresAt'>): string {
  const token = crypto.randomBytes(24).toString('hex');
  wsTickets.set(token, {
    ...ticket,
    expiresAt: Date.now() + 60_000,
  });
  return token;
}

setInterval(() => {
  const now = Date.now();
  for (const [token, ticket] of wsTickets.entries()) {
    if (ticket.expiresAt <= now) {
      wsTickets.delete(token);
    }
  }
}, 30_000);

function setDeviceCookie(
  req: Request,
  res: Response,
  worldNumber: string,
  deviceToken: string
) {
  const value = signDeviceCookie(worldNumber, deviceToken);
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production';

  const parts = [
    `wc_device=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${60 * 60 * 24 * 365 * 2}`,
  ];

  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }

  res.setHeader('Set-Cookie', parts.join('; '));
}

function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function getLiveSnapshot() {
  const onlineNumbers: string[] = [];
  const activeCalls: Array<{
    callId: number | null;
    caller: string;
    callee: string;
    startedAt: number | null;
    answeredAt: number | null;
  }> = [];
  const seenCalls = new Set<string>();

  for (const [num, sess] of onlineClients.entries()) {
    onlineNumbers.push(num);
    if (sess.inCallWith && sess.activeCallId !== null) {
      const key = [num, sess.inCallWith].sort().join(':');
      if (!seenCalls.has(key)) {
        seenCalls.add(key);
        activeCalls.push({
          callId: sess.activeCallId,
          caller: num,
          callee: sess.inCallWith,
          startedAt: sess.callStartedAt,
          answeredAt: sess.callAnsweredAt,
        });
      }
    }
  }

  return {
    onlineCount: onlineNumbers.length,
    activeCallCount: activeCalls.length,
    onlineNumbers,
    activeCalls,
  };
}

function broadcastAdminSnapshot() {
  if (adminSockets.size === 0) return;
  const snapshot = getLiveSnapshot();
  const message = JSON.stringify({ type: 'admin:live', ...snapshot });
  for (const ws of adminSockets) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(message);
    }
  }
}

async function finalizeActiveCall(
  session: ClientSession,
  reason: 'hangup' | 'disconnected' | 'cancelled'
) {
  const peerNumber = session.inCallWith;
  const callId = session.activeCallId;
  const answeredAt = session.callAnsweredAt;

  session.inCallWith = null;
  session.activeCallId = null;
  session.callStartedAt = null;
  session.callAnsweredAt = null;

  if (peerNumber) {
    const peer = onlineClients.get(peerNumber);
    if (peer && peer.inCallWith === session.worldNumber) {
      peer.inCallWith = null;
      peer.activeCallId = null;
      peer.callStartedAt = null;
      peer.callAnsweredAt = null;
      sendJson(peer.ws, {
        type: 'call:ended',
        peerNumber: session.worldNumber,
        reason,
      });
    }
  }

  if (callId !== null) {
    const now = new Date();
    const durationSeconds = answeredAt
      ? Math.max(1, Math.round((Date.now() - answeredAt) / 1000))
      : 0;
    const finalStatus = answeredAt
      ? 'completed'
      : reason === 'cancelled' || reason === 'hangup' || reason === 'disconnected'
        ? 'missed'
        : 'missed';
    try {
      await updateCallLog(callId, {
        status: finalStatus,
        endedAt: now,
        durationSeconds,
      });
    } catch (error) {
      console.error('Failed to finalize call log:', error);
    }
  }

  broadcastAdminSnapshot();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'world-call' });
  });

  app.get('/api/apk/status', (_req, res) => {
    const localApkPath = path.resolve(__dirname, 'public', 'world-call.apk');
    const hasLocalApk = fs.existsSync(localApkPath);
    const envApkUrl = (process.env.ANDROID_APK_URL || '').trim();
    let safeEnvUrl: string | null = null;
    if (envApkUrl) {
      try {
        const parsed = new URL(envApkUrl);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          safeEnvUrl = parsed.toString();
        }
      } catch {
        safeEnvUrl = null;
      }
    }

    const available = hasLocalApk || Boolean(safeEnvUrl);
    res.json({
      available,
      downloadUrl: hasLocalApk ? '/api/apk/download' : safeEnvUrl,
      fileName: 'WORLD-CALL.apk',
      version: '1.0.0',
    });
  });

  app.get('/api/apk/download', (_req, res) => {
    const localApkPath = path.resolve(__dirname, 'public', 'world-call.apk');
    if (fs.existsSync(localApkPath)) {
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      return res.download(localApkPath, 'WORLD-CALL.apk');
    }

    const envApkUrl = (process.env.ANDROID_APK_URL || '').trim();
    if (envApkUrl) {
      try {
        const parsed = new URL(envApkUrl);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          return res.redirect(parsed.toString());
        }
      } catch {
        // Ignore invalid URL
      }
    }

    return res.status(404).json({
      error: 'Aucun fichier APK n’est actuellement hébergé sur ce serveur.',
    });
  });

  // Auto-provision or restore WORLD CALL number without registration
  app.post('/api/device/init', verifyCsrfHeader, async (req: Request, res: Response) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const parsed = parseDeviceCookie(cookies['wc_device']);

      if (parsed) {
        const existing = await findPhoneAccountByNumber(parsed.worldNumber);
        if (existing) {
          const incomingHash = sha256Hex(parsed.deviceToken);
          if (timingSafeHexEquals(incomingHash, existing.deviceTokenHash)) {
            if (existing.isSuspended) {
              return res.status(403).json({
                error: 'Ce numéro WORLD CALL a été suspendu.',
                worldNumber: existing.worldNumber,
                isSuspended: true,
              });
            }
            const wsTicket = issueWsTicket({
              kind: 'user',
              worldNumber: existing.worldNumber,
            });
            return res.json({
              worldNumber: existing.worldNumber,
              isNew: false,
              isSuspended: false,
              wsTicket,
            });
          }
        }
      }

      const deviceToken = generateDeviceToken();
      const deviceTokenHash = sha256Hex(deviceToken);
      const recoveryCode = generateRecoveryCode();
      const recoveryCodeHash = hashRecoveryCode(recoveryCode);

      const created = await createUniquePhoneAccount(
        deviceTokenHash,
        recoveryCodeHash
      );

      setDeviceCookie(req, res, created.worldNumber, deviceToken);
      const wsTicket = issueWsTicket({
        kind: 'user',
        worldNumber: created.worldNumber,
      });

      broadcastAdminSnapshot();

      return res.json({
        worldNumber: created.worldNumber,
        recoveryCode,
        isNew: true,
        isSuspended: false,
        wsTicket,
      });
    } catch (error) {
      console.error('Error in /api/device/init:', error);
      return res.status(500).json({
        error: 'Impossible d’initialiser votre numéro WORLD CALL.',
      });
    }
  });

  app.post(
    '/api/device/ws-ticket',
    verifyCsrfHeader,
    requireDeviceAuth,
    (req: DeviceAuthRequest, res: Response) => {
      const wsTicket = issueWsTicket({
        kind: 'user',
        worldNumber: req.worldNumber!,
      });
      res.json({ wsTicket });
    }
  );

  app.post(
    '/api/device/regenerate-recovery',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const recoveryCode = generateRecoveryCode();
        const recoveryCodeHash = hashRecoveryCode(recoveryCode);
        await updateRecoveryHash(req.worldNumber!, recoveryCodeHash);
        res.json({ recoveryCode });
      } catch (error) {
        console.error('Error regenerating recovery code:', error);
        res.status(500).json({
          error: 'Impossible de générer un nouveau code de récupération.',
        });
      }
    }
  );

  app.post('/api/device/recover', verifyCsrfHeader, async (req: Request, res: Response) => {
    try {
      const rawNumber =
        typeof req.body?.worldNumber === 'string'
          ? req.body.worldNumber.trim().toUpperCase()
          : '';
      const rawCode =
        typeof req.body?.recoveryCode === 'string' ? req.body.recoveryCode : '';

      if (!WORLD_NUMBER_REGEX.test(rawNumber) || rawCode.trim().length < 8) {
        return res.status(400).json({
          error: 'Numéro WORLD CALL ou code de récupération invalide.',
        });
      }

      const account = await findPhoneAccountByNumber(rawNumber);
      if (!account) {
        return res.status(404).json({
          error: 'Numéro WORLD CALL introuvable.',
        });
      }

      if (account.isSuspended) {
        return res.status(403).json({
          error: 'Ce numéro est actuellement suspendu.',
        });
      }

      if (!verifyRecoveryCode(rawCode, account.recoveryCodeHash)) {
        return res.status(403).json({
          error: 'Code de récupération incorrect.',
        });
      }

      const newDeviceToken = generateDeviceToken();
      const newDeviceTokenHash = sha256Hex(newDeviceToken);
      await updateDeviceBinding(account.worldNumber, newDeviceTokenHash);

      // Invalidate any previous active WebSocket on old phone
      const oldSession = onlineClients.get(account.worldNumber);
      if (oldSession) {
        await finalizeActiveCall(oldSession, 'disconnected');
        sendJson(oldSession.ws, {
          type: 'session:revoked',
          message: 'Ce numéro a été transféré vers un nouvel appareil.',
        });
        oldSession.ws.close(4008, 'Recovered on another device');
        onlineClients.delete(account.worldNumber);
      }

      setDeviceCookie(req, res, account.worldNumber, newDeviceToken);
      const wsTicket = issueWsTicket({
        kind: 'user',
        worldNumber: account.worldNumber,
      });

      return res.json({
        worldNumber: account.worldNumber,
        wsTicket,
      });
    } catch (error) {
      console.error('Error in /api/device/recover:', error);
      return res.status(500).json({
        error: 'Échec de la récupération du numéro.',
      });
    }
  });

  app.get(
    '/api/directory/check/:targetNumber',
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const target = String(req.params.targetNumber || '').trim().toUpperCase();
        if (!WORLD_NUMBER_REGEX.test(target)) {
          return res.status(400).json({ error: 'Format de numéro invalide.' });
        }

        const account = await findPhoneAccountByNumber(target);
        if (!account) {
          return res.json({
            exists: false,
            isOnline: false,
            isBusy: false,
            isSuspended: false,
          });
        }

        const live = onlineClients.get(target);
        return res.json({
          exists: true,
          isOnline: Boolean(live),
          isBusy: Boolean(live?.inCallWith),
          isSuspended: account.isSuspended,
        });
      } catch (error) {
        console.error('Error in /api/directory/check:', error);
        return res.status(500).json({ error: 'Erreur de vérification du numéro.' });
      }
    }
  );

  app.get(
    '/api/history',
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const logs = await getCallHistoryForNumber(req.worldNumber!);
        res.json({ calls: logs });
      } catch (error) {
        console.error('Error in /api/history:', error);
        res.status(500).json({ error: 'Impossible de charger l’historique.' });
      }
    }
  );

  app.get(
    '/api/blocked',
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const items = await getBlockedNumbersForOwner(req.worldNumber!);
        res.json({ blocked: items });
      } catch (error) {
        console.error('Error in GET /api/blocked:', error);
        res.status(500).json({ error: 'Impossible de charger la liste de blocage.' });
      }
    }
  );

  app.post(
    '/api/blocked',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const targetNumber =
          typeof req.body?.targetNumber === 'string'
            ? req.body.targetNumber.trim().toUpperCase()
            : '';
        const reason =
          typeof req.body?.reason === 'string'
            ? req.body.reason.trim().slice(0, 120)
            : undefined;

        if (!WORLD_NUMBER_REGEX.test(targetNumber)) {
          return res.status(400).json({ error: 'Numéro WORLD CALL invalide.' });
        }
        if (targetNumber === req.worldNumber) {
          return res
            .status(400)
            .json({ error: 'Vous ne pouvez pas bloquer votre propre numéro.' });
        }

        const item = await addBlockedNumber(req.worldNumber!, targetNumber, reason);
        res.json({ blockedItem: item });
      } catch (error) {
        console.error('Error in POST /api/blocked:', error);
        res.status(500).json({ error: 'Impossible de bloquer ce numéro.' });
      }
    }
  );

  app.delete(
    '/api/blocked/:targetNumber',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const target = String(req.params.targetNumber || '').trim().toUpperCase();
        if (!WORLD_NUMBER_REGEX.test(target)) {
          return res.status(400).json({ error: 'Numéro invalide.' });
        }
        await removeBlockedNumber(req.worldNumber!, target);
        res.json({ ok: true });
      } catch (error) {
        console.error('Error in DELETE /api/blocked:', error);
        res.status(500).json({ error: 'Impossible de débloquer ce numéro.' });
      }
    }
  );

  // Admin API routes (protected by Firebase ID Token verification)
  app.get(
    '/api/admin/overview',
    requireAdminAuth,
    async (_req: AdminAuthRequest, res: Response) => {
      try {
        const dbStats = await getAdminOverviewStats();
        const live = getLiveSnapshot();
        res.json({
          ...dbStats,
          ...live,
        });
      } catch (error) {
        console.error('Error in /api/admin/overview:', error);
        res.status(500).json({ error: 'Impossible de charger les statistiques.' });
      }
    }
  );

  app.get(
    '/api/admin/users',
    requireAdminAuth,
    async (_req: AdminAuthRequest, res: Response) => {
      try {
        const dbUsers = await getAdminPhoneUsers();
        const enriched = dbUsers.map((u) => {
          const live = onlineClients.get(u.worldNumber);
          return {
            ...u,
            isOnline: Boolean(live),
            inCallWith: live?.inCallWith ?? null,
          };
        });
        res.json({ users: enriched });
      } catch (error) {
        console.error('Error in /api/admin/users:', error);
        res.status(500).json({ error: 'Impossible de charger les utilisateurs.' });
      }
    }
  );

  app.get(
    '/api/admin/calls',
    requireAdminAuth,
    async (_req: AdminAuthRequest, res: Response) => {
      try {
        const calls = await getAdminRecentCalls();
        const live = getLiveSnapshot();
        res.json({ calls, activeCalls: live.activeCalls });
      } catch (error) {
        console.error('Error in /api/admin/calls:', error);
        res.status(500).json({ error: 'Impossible de charger les appels.' });
      }
    }
  );

  app.post(
    '/api/admin/ws-ticket',
    requireAdminAuth,
    (req: AdminAuthRequest, res: Response) => {
      const wsTicket = issueWsTicket({
        kind: 'admin',
        email: req.adminUser?.email,
      });
      res.json({ wsTicket });
    }
  );

  app.post(
    '/api/admin/users/:worldNumber/suspend',
    requireAdminAuth,
    async (req: AdminAuthRequest, res: Response) => {
      try {
        const target = String(req.params.worldNumber || '').trim().toUpperCase();
        const isSuspended = Boolean(req.body?.isSuspended);
        if (!WORLD_NUMBER_REGEX.test(target)) {
          return res.status(400).json({ error: 'Numéro invalide.' });
        }

        const updated = await setPhoneAccountSuspended(target, isSuspended);
        if (!updated) {
          return res.status(404).json({ error: 'Compte introuvable.' });
        }

        if (isSuspended) {
          const live = onlineClients.get(target);
          if (live) {
            await finalizeActiveCall(live, 'disconnected');
            sendJson(live.ws, {
              type: 'session:suspended',
              message: 'Votre numéro WORLD CALL a été suspendu par un administrateur.',
            });
            live.ws.close(4003, 'Account suspended');
            onlineClients.delete(target);
            await setPhoneAccountOnline(target, false);
          }
        }

        broadcastAdminSnapshot();
        res.json({ user: updated });
      } catch (error) {
        console.error('Error suspending user:', error);
        res.status(500).json({ error: 'Action impossible.' });
      }
    }
  );

  app.post(
    '/api/admin/users/:worldNumber/disconnect',
    requireAdminAuth,
    async (req: AdminAuthRequest, res: Response) => {
      try {
        const target = String(req.params.worldNumber || '').trim().toUpperCase();
        const live = onlineClients.get(target);
        if (live) {
          await finalizeActiveCall(live, 'disconnected');
          sendJson(live.ws, {
            type: 'session:revoked',
            message: 'Session déconnectée par l’administrateur.',
          });
          live.ws.close(4009, 'Disconnected by admin');
          onlineClients.delete(target);
          await setPhoneAccountOnline(target, false);
          broadcastAdminSnapshot();
        }
        res.json({ ok: true });
      } catch (error) {
        console.error('Error disconnecting user:', error);
        res.status(500).json({ error: 'Impossible de déconnecter l’utilisateur.' });
      }
    }
  );

  app.delete(
    '/api/admin/users/:worldNumber',
    requireAdminAuth,
    async (req: AdminAuthRequest, res: Response) => {
      try {
        const target = String(req.params.worldNumber || '').trim().toUpperCase();
        if (!WORLD_NUMBER_REGEX.test(target)) {
          return res.status(400).json({ error: 'Numéro invalide.' });
        }
        const live = onlineClients.get(target);
        if (live) {
          await finalizeActiveCall(live, 'disconnected');
          live.ws.close(4003, 'Account deleted');
          onlineClients.delete(target);
        }
        await deletePhoneAccount(target);
        broadcastAdminSnapshot();
        res.json({ ok: true });
      } catch (error) {
        console.error('Error deleting user:', error);
        res.status(500).json({ error: 'Impossible de supprimer le compte.' });
      }
    }
  );

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: WebSocket) => {
    let boundSession: ClientSession | null = null;
    let isAdminSocket = false;

    const authTimeout = setTimeout(() => {
      if (!boundSession && !isAdminSocket) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 10_000);

    ws.on('message', async (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString());
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      if (!boundSession && !isAdminSocket) {
        if (type === 'auth') {
          const ticketToken = typeof msg.ticket === 'string' ? msg.ticket : '';
          const forceTakeover = Boolean(msg.forceTakeover);
          const ticket = wsTickets.get(ticketToken);

          if (!ticket || ticket.kind !== 'user' || !ticket.worldNumber || ticket.expiresAt <= Date.now()) {
            wsTickets.delete(ticketToken);
            sendJson(ws, { type: 'auth:error', message: 'Ticket de connexion expiré ou invalide.' });
            ws.close(4001, 'Invalid ticket');
            return;
          }
          wsTickets.delete(ticketToken);

          const account = await findPhoneAccountByNumber(ticket.worldNumber);
          if (!account || account.isSuspended) {
            sendJson(ws, {
              type: 'session:suspended',
              message: 'Ce numéro WORLD CALL est suspendu.',
            });
            ws.close(4003, 'Suspended');
            return;
          }

          const existingSession = onlineClients.get(ticket.worldNumber);
          if (existingSession && existingSession.ws !== ws) {
            if (!forceTakeover) {
              sendJson(ws, {
                type: 'auth:conflict',
                worldNumber: ticket.worldNumber,
                message: 'Ce numéro est déjà actif dans un autre onglet ou appareil.',
              });
              ws.close(4009, 'Conflict');
              return;
            }
            await finalizeActiveCall(existingSession, 'disconnected');
            sendJson(existingSession.ws, {
              type: 'session:replaced',
              message: 'Votre ligne a été reprise dans un autre onglet.',
            });
            existingSession.ws.close(4009, 'Taken over');
            onlineClients.delete(ticket.worldNumber);
          }

          clearTimeout(authTimeout);
          boundSession = {
            ws,
            worldNumber: ticket.worldNumber,
            inCallWith: null,
            activeCallId: null,
            callStartedAt: null,
            callAnsweredAt: null,
            connectedAt: Date.now(),
            msgCountWindow: 0,
            windowResetAt: Date.now() + 10_000,
          };
          onlineClients.set(ticket.worldNumber, boundSession);
          await setPhoneAccountOnline(ticket.worldNumber, true);

          sendJson(ws, {
            type: 'auth:ok',
            worldNumber: ticket.worldNumber,
          });
          broadcastAdminSnapshot();
          return;
        }

        if (type === 'admin-auth') {
          const ticketToken = typeof msg.ticket === 'string' ? msg.ticket : '';
          const ticket = wsTickets.get(ticketToken);
          if (!ticket || ticket.kind !== 'admin' || ticket.expiresAt <= Date.now()) {
            wsTickets.delete(ticketToken);
            ws.close(4001, 'Invalid admin ticket');
            return;
          }
          wsTickets.delete(ticketToken);
          clearTimeout(authTimeout);
          isAdminSocket = true;
          adminSockets.add(ws);
          sendJson(ws, { type: 'admin:live', ...getLiveSnapshot() });
          return;
        }

        return;
      }

      if (isAdminSocket) {
        if (type === 'ping') sendJson(ws, { type: 'pong' });
        return;
      }

      if (!boundSession) return;

      // Basic signaling rate limit
      const now = Date.now();
      if (now > boundSession.windowResetAt) {
        boundSession.msgCountWindow = 0;
        boundSession.windowResetAt = now + 10_000;
      }
      boundSession.msgCountWindow += 1;
      if (boundSession.msgCountWindow > 120) {
        sendJson(ws, {
          type: 'call:error',
          message: 'Trop de requêtes de signalisation. Veuillez patienter.',
        });
        return;
      }

      if (type === 'ping') {
        sendJson(ws, { type: 'pong' });
        return;
      }

      if (type === 'call:offer') {
        const target =
          typeof msg.to === 'string' ? msg.to.trim().toUpperCase() : '';
        const sdp = msg.sdp;

        if (!WORLD_NUMBER_REGEX.test(target) || !sdp) {
          sendJson(ws, {
            type: 'call:error',
            message: 'Numéro destinataire invalide.',
          });
          return;
        }

        if (target === boundSession.worldNumber) {
          sendJson(ws, {
            type: 'call:error',
            message: 'Vous ne pouvez pas appeler votre propre numéro.',
          });
          return;
        }

        if (boundSession.inCallWith) {
          sendJson(ws, {
            type: 'call:error',
            message: 'Vous êtes déjà en communication.',
          });
          return;
        }

        const targetAccount = await findPhoneAccountByNumber(target);
        if (!targetAccount) {
          sendJson(ws, {
            type: 'call:unavailable',
            to: target,
            reason: 'not_found',
            message: 'Ce numéro WORLD CALL n’existe pas.',
          });
          return;
        }

        if (targetAccount.isSuspended) {
          sendJson(ws, {
            type: 'call:unavailable',
            to: target,
            reason: 'suspended',
            message: 'Ce numéro est temporairement indisponible.',
          });
          return;
        }

        const blocked = await isNumberBlocked(target, boundSession.worldNumber);
        if (blocked) {
          await createCallLog({
            callerNumber: boundSession.worldNumber,
            calleeNumber: target,
            status: 'blocked',
          });
          sendJson(ws, {
            type: 'call:unavailable',
            to: target,
            reason: 'blocked',
            message: 'Appel refusé par le destinataire.',
          });
          broadcastAdminSnapshot();
          return;
        }

        const targetSession = onlineClients.get(target);
        if (!targetSession) {
          await createCallLog({
            callerNumber: boundSession.worldNumber,
            calleeNumber: target,
            status: 'missed',
          });
          sendJson(ws, {
            type: 'call:unavailable',
            to: target,
            reason: 'offline',
            message: 'Correspondant hors ligne pour le moment.',
          });
          broadcastAdminSnapshot();
          return;
        }

        if (targetSession.inCallWith) {
          await createCallLog({
            callerNumber: boundSession.worldNumber,
            calleeNumber: target,
            status: 'busy',
          });
          sendJson(ws, {
            type: 'call:busy',
            to: target,
            message: 'Ligne occupée. Le correspondant est déjà en appel.',
          });
          broadcastAdminSnapshot();
          return;
        }

        const callLog = await createCallLog({
          callerNumber: boundSession.worldNumber,
          calleeNumber: target,
          status: 'ringing',
        });

        const startedAtMs = Date.now();
        boundSession.inCallWith = target;
        boundSession.activeCallId = callLog.id;
        boundSession.callStartedAt = startedAtMs;
        boundSession.callAnsweredAt = null;

        targetSession.inCallWith = boundSession.worldNumber;
        targetSession.activeCallId = callLog.id;
        targetSession.callStartedAt = startedAtMs;
        targetSession.callAnsweredAt = null;

        sendJson(targetSession.ws, {
          type: 'call:incoming',
          from: boundSession.worldNumber,
          callId: callLog.id,
          sdp,
        });

        sendJson(ws, {
          type: 'call:ringing',
          to: target,
          callId: callLog.id,
        });

        broadcastAdminSnapshot();
        return;
      }

      if (type === 'call:answer') {
        const target =
          typeof msg.to === 'string' ? msg.to.trim().toUpperCase() : '';
        const sdp = msg.sdp;
        if (!boundSession.inCallWith || boundSession.inCallWith !== target || !sdp) {
          return;
        }

        const peer = onlineClients.get(target);
        if (!peer) {
          await finalizeActiveCall(boundSession, 'disconnected');
          return;
        }

        const nowMs = Date.now();
        boundSession.callAnsweredAt = nowMs;
        peer.callAnsweredAt = nowMs;

        if (boundSession.activeCallId !== null) {
          await updateCallLog(boundSession.activeCallId, {
            status: 'active',
            answeredAt: new Date(nowMs),
          });
        }

        sendJson(peer.ws, {
          type: 'call:answered',
          from: boundSession.worldNumber,
          sdp,
        });

        broadcastAdminSnapshot();
        return;
      }

      if (type === 'call:ice-candidate') {
        const target =
          typeof msg.to === 'string' ? msg.to.trim().toUpperCase() : '';
        if (!boundSession.inCallWith || boundSession.inCallWith !== target || !msg.candidate) {
          return;
        }
        const peer = onlineClients.get(target);
        if (peer) {
          sendJson(peer.ws, {
            type: 'call:ice-candidate',
            from: boundSession.worldNumber,
            candidate: msg.candidate,
          });
        }
        return;
      }

      if (type === 'call:reject') {
        const target =
          typeof msg.to === 'string' ? msg.to.trim().toUpperCase() : '';
        if (!boundSession.inCallWith || boundSession.inCallWith !== target) {
          return;
        }
        const callId = boundSession.activeCallId;
        const peer = onlineClients.get(target);

        boundSession.inCallWith = null;
        boundSession.activeCallId = null;
        boundSession.callStartedAt = null;
        boundSession.callAnsweredAt = null;

        if (peer && peer.inCallWith === boundSession.worldNumber) {
          peer.inCallWith = null;
          peer.activeCallId = null;
          peer.callStartedAt = null;
          peer.callAnsweredAt = null;
          sendJson(peer.ws, {
            type: 'call:rejected',
            from: boundSession.worldNumber,
          });
        }

        if (callId !== null) {
          await updateCallLog(callId, {
            status: 'rejected',
            endedAt: new Date(),
            durationSeconds: 0,
          });
        }

        broadcastAdminSnapshot();
        return;
      }

      if (type === 'call:cancel') {
        await finalizeActiveCall(boundSession, 'cancelled');
        return;
      }

      if (type === 'call:hangup') {
        await finalizeActiveCall(boundSession, 'hangup');
        return;
      }
    });

    ws.on('close', async () => {
      clearTimeout(authTimeout);
      if (isAdminSocket) {
        adminSockets.delete(ws);
        return;
      }
      if (boundSession) {
        const current = onlineClients.get(boundSession.worldNumber);
        if (current === boundSession) {
          await finalizeActiveCall(boundSession, 'disconnected');
          onlineClients.delete(boundSession.worldNumber);
          await setPhoneAccountOnline(boundSession.worldNumber, false);
          broadcastAdminSnapshot();
        }
      }
    });
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`WORLD CALL server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start WORLD CALL server:', err);
  process.exit(1);
});
