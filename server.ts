import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import type { Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  addBlockedNumber,
  applyReferralForAccount,
  bulkImportContactsForOwner,
  createAbuseReport,
  createCallLog,
  createPhoneVerification,
  createUniquePhoneAccount,
  deleteContactById,
  deletePhoneAccount,
  findPhoneAccountByDialTarget,
  findPhoneAccountByNumber,
  getAdminAbuseReports,
  getAdminOverviewStats,
  getAdminPhoneUsers,
  getAdminRecentCalls,
  getBlockedNumbersForOwner,
  getCallHistoryForNumber,
  getContactsForOwner,
  getFriendsAndRequests,
  getReferralInfoForAccount,
  isNumberBlocked,
  matchMobileNumbers,
  normalizeDialTargetServer,
  normalizeMobileNumber,
  removeBlockedNumber,
  removeFriend,
  resetAllPhoneDataToZero,
  respondToFriendRequest,
  searchVerifiedUserByPhone,
  sendFriendRequest,
  setMobileNumberForAccount,
  setPhoneAccountOnline,
  setPhoneAccountSuspended,
  updateAccountPreferences,
  updateAccountProfile,
  updateCallLog,
  updateContactById,
  updateDeviceBinding,
  updateFcmToken,
  updateRecoveryHash,
  upsertContactForOwner,
  verifyPhoneCode,
} from './src/db/repository.ts';
import type {
  AdminAuthRequest,
  DeviceAuthRequest,
} from './src/middleware/auth.ts';
import {
  requireAdminAuth,
  requireDeviceAuth,
  verifyCsrfHeader,
} from './src/middleware/auth.ts';
import {
  generateDeviceToken,
  generateRecoveryCode,
  generateWakeToken,
  hashRecoveryCode,
  parseCookies,
  parseDeviceCookie,
  parseWakeToken,
  sha256Hex,
  signDeviceCookie,
  timingSafeHexEquals,
  verifyRecoveryCode,
  verifyWakeToken,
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

interface PendingWakeCall {
  callAttemptId: string;
  callId: number;
  callerNumber: string;
  callerMobile: string | null;
  callerName: string | null;
  calleeNumber: string;
  sdp: unknown;
  pendingCandidates: unknown[];
  startedAtMs: number;
  timeoutHandle: NodeJS.Timeout;
}

const wsTickets = new Map<string, WsTicket>();
const onlineClients = new Map<string, ClientSession>();
const wakeClients = new Map<string, Set<WebSocket>>();
const pendingWakeCalls = new Map<string, PendingWakeCall>();
const adminSockets = new Set<WebSocket>();

function sendWakeSignal(worldNumber: string, payload: unknown): number {
  const sockets = wakeClients.get(worldNumber);
  if (!sockets || sockets.size === 0) return 0;
  let delivered = 0;
  for (const ws of sockets) {
    if (ws.readyState === WebSocket.OPEN) {
      sendJson(ws, payload);
      delivered += 1;
    }
  }
  return delivered;
}

function disconnectWakeSockets(worldNumber: string, reason: string) {
  const sockets = wakeClients.get(worldNumber);
  if (!sockets) return;
  for (const ws of sockets) {
    try {
      ws.close(4008, reason);
    } catch {
      // Ignore close error
    }
  }
  wakeClients.delete(worldNumber);
}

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

function isHttpsRequest(req: Request): boolean {
  if (req.secure || process.env.NODE_ENV === 'production') {
    return true;
  }
  const forwardedProto = (req.headers['x-forwarded-proto'] || '')
    .toString()
    .toLowerCase();
  if (forwardedProto.split(',').some((p) => p.trim() === 'https')) {
    return true;
  }
  const cfVisitor = req.headers['cf-visitor'];
  if (typeof cfVisitor === 'string') {
    try {
      const parsed = JSON.parse(cfVisitor) as { scheme?: string };
      if (parsed.scheme === 'https') return true;
    } catch {
      // Ignore malformed cf-visitor header
    }
  }
  return false;
}

function setDeviceCookie(
  req: Request,
  res: Response,
  worldNumber: string,
  deviceToken: string
) {
  const value = signDeviceCookie(worldNumber, deviceToken);
  const isHttps = isHttpsRequest(req);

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

  if (callId !== null) {
    const now = new Date();
    const durationSeconds = answeredAt
      ? Math.max(1, Math.round((Date.now() - answeredAt) / 1000))
      : 0;
    const finalStatus = answeredAt ? 'completed' : 'missed';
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

  if (peerNumber) {
    const pendingWake = pendingWakeCalls.get(peerNumber);
    if (pendingWake && pendingWake.callerNumber === session.worldNumber) {
      clearTimeout(pendingWake.timeoutHandle);
      pendingWakeCalls.delete(peerNumber);
      sendWakeSignal(peerNumber, {
        type: 'wake:cancel',
        callAttemptId: pendingWake.callAttemptId,
        missed: !answeredAt,
        callerLabel:
          pendingWake.callerName ||
          pendingWake.callerMobile ||
          pendingWake.callerNumber,
      });
    }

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

  broadcastAdminSnapshot();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '128kb' }));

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
      const parrainTarget =
        typeof req.body?.parrain === 'string' ? req.body.parrain.trim() : '';
      const parrainName =
        typeof req.body?.parrainName === 'string' ? req.body.parrainName.trim() : '';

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

            let appliedReferral: Awaited<ReturnType<typeof applyReferralForAccount>> | null =
              null;
            if (parrainTarget) {
              appliedReferral = await applyReferralForAccount(
                existing.worldNumber,
                parrainTarget,
                parrainName
              );
            }
            const referralInfo = await getReferralInfoForAccount(existing.worldNumber);

            const wsTicket = issueWsTicket({
              kind: 'user',
              worldNumber: existing.worldNumber,
            });
            const wakeToken = generateWakeToken(
              existing.worldNumber,
              existing.deviceTokenHash
            );
            return res.json({
              worldNumber: existing.worldNumber,
              mobileNumber: existing.mobileNumber ?? null,
              displayName: existing.displayName ?? null,
              mobileVerified: existing.mobileVerified,
              shareStatus: existing.shareStatus,
              audioPrefs: {
                ringtoneEnabled: existing.ringtoneEnabled,
                ringtoneStyle: existing.ringtoneStyle || 'classic',
                speakerDefault: existing.speakerDefault,
                lowDataMode: existing.lowDataMode,
              },
              referral: referralInfo,
              appliedReferral: appliedReferral?.ok ? appliedReferral : null,
              isNew: false,
              isSuspended: false,
              wsTicket,
              wakeToken,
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

      let appliedReferral: Awaited<ReturnType<typeof applyReferralForAccount>> | null =
        null;
      if (parrainTarget) {
        appliedReferral = await applyReferralForAccount(
          created.worldNumber,
          parrainTarget,
          parrainName
        );
      }
      const referralInfo = await getReferralInfoForAccount(created.worldNumber);

      setDeviceCookie(req, res, created.worldNumber, deviceToken);
      const wsTicket = issueWsTicket({
        kind: 'user',
        worldNumber: created.worldNumber,
      });
      const wakeToken = generateWakeToken(
        created.worldNumber,
        created.deviceTokenHash
      );

      broadcastAdminSnapshot();

      return res.json({
        worldNumber: created.worldNumber,
        mobileNumber: created.mobileNumber ?? null,
        displayName: created.displayName ?? null,
        mobileVerified: created.mobileVerified,
        shareStatus: created.shareStatus,
        audioPrefs: {
          ringtoneEnabled: created.ringtoneEnabled,
          ringtoneStyle: created.ringtoneStyle || 'classic',
          speakerDefault: created.speakerDefault,
          lowDataMode: created.lowDataMode,
        },
        referral: referralInfo,
        appliedReferral: appliedReferral?.ok ? appliedReferral : null,
        recoveryCode,
        isNew: true,
        isSuspended: false,
        wsTicket,
        wakeToken,
      });
    } catch (error) {
      console.error('Error in /api/device/init:', error);
      return res.status(500).json({
        error: 'Impossible d’initialiser votre numéro WORLD CALL.',
      });
    }
  });

  app.post(
    '/api/device/sync-mobile',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const raw =
          typeof req.body?.mobileNumber === 'string'
            ? req.body.mobileNumber.trim()
            : '';

        if (!raw) {
          await setMobileNumberForAccount(req.worldNumber!, null);
          return res.json({
            worldNumber: req.worldNumber!,
            mobileNumber: null,
          });
        }

        const normalized = normalizeMobileNumber(raw);
        if (!normalized) {
          return res.status(400).json({
            error: 'Numéro de téléphone portable invalide (ex. +33612345678).',
          });
        }

        const result = await setMobileNumberForAccount(
          req.worldNumber!,
          normalized
        );
        if (result.conflict) {
          return res.status(409).json({
            error:
              'Ce numéro portable est déjà synchronisé sur un autre appareil. Utilisez la récupération dans Paramètres.',
          });
        }

        broadcastAdminSnapshot();
        return res.json({
          worldNumber: req.worldNumber!,
          mobileNumber: normalized,
        });
      } catch (error) {
        console.error('Error in /api/device/sync-mobile:', error);
        return res.status(500).json({
          error: 'Impossible de synchroniser ce numéro portable.',
        });
      }
    }
  );

  app.post(
    '/api/device/request-verification',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const raw =
          typeof req.body?.mobileNumber === 'string'
            ? req.body.mobileNumber.trim()
            : '';
        const normalized = normalizeMobileNumber(raw);
        if (!normalized) {
          return res.status(400).json({
            error: 'Numéro de téléphone portable invalide (ex. +33612345678).',
          });
        }

        const code = String(crypto.randomInt(100000, 1000000));
        const created = await createPhoneVerification(
          req.worldNumber!,
          normalized,
          code
        );
        if (created.conflict) {
          return res.status(403).json({
            error:
              'Ce numéro portable est actuellement suspendu sur NETCALL.',
          });
        }

        const smsWebhook = (process.env.SMS_WEBHOOK_URL || '').trim();
        let sentViaSms = false;
        if (smsWebhook) {
          try {
            const parsedUrl = new URL(smsWebhook);
            const host = parsedUrl.hostname.toLowerCase();
            const isPrivateHost =
              host === 'localhost' ||
              host === '127.0.0.1' ||
              host === '169.254.169.254' ||
              host.startsWith('10.') ||
              host.startsWith('192.168.') ||
              /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
            if (parsedUrl.protocol === 'https:' && !isPrivateHost) {
              const smsRes = await fetch(parsedUrl.toString(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  to: normalized,
                  code,
                  message: `Code de vérification NETCALL : ${code}`,
                }),
              });
              sentViaSms = smsRes.ok;
            }
          } catch {
            sentViaSms = false;
          }
        }

        return res.json({
          sent: true,
          mobileNumber: normalized,
          isExistingNumber: created.isExistingNumber,
          verificationMode: sentViaSms ? 'sms' : 'preview',
          previewCode: sentViaSms ? undefined : code,
          expiresAt: created.expiresAt.toISOString(),
        });
      } catch (error) {
        console.error('Error in /api/device/request-verification:', error);
        return res
          .status(500)
          .json({ error: 'Impossible de générer le code de vérification.' });
      }
    }
  );

  app.post(
    '/api/device/verify-mobile',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const raw =
          typeof req.body?.mobileNumber === 'string'
            ? req.body.mobileNumber.trim()
            : '';
        const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
        const normalized = normalizeMobileNumber(raw);
        if (!normalized || !/^\d{6}$/.test(code)) {
          return res.status(400).json({
            error: 'Saisissez un numéro valide et un code à 6 chiffres.',
          });
        }

        const newDeviceToken = generateDeviceToken();
        const newDeviceTokenHash = sha256Hex(newDeviceToken);
        const result = await verifyPhoneCode(
          req.worldNumber!,
          normalized,
          code,
          newDeviceTokenHash
        );
        if (!result.ok) {
          if (result.reason === 'expired') {
            return res.status(400).json({ error: 'Code expiré. Demandez un nouveau code.' });
          }
          if (result.reason === 'too_many_attempts') {
            return res.status(429).json({
              error: 'Trop de tentatives. Demandez un nouveau code de vérification.',
            });
          }
          if (result.reason === 'suspended') {
            return res.status(403).json({
              error: 'Ce numéro est actuellement suspendu.',
            });
          }
          return res.status(400).json({ error: 'Code de vérification incorrect.' });
        }

        const activeAccount = result.account;
        const activeWorldNumber = activeAccount?.worldNumber || req.worldNumber!;
        let wsTicket: string | undefined;

        if (result.reclaimedFrom && activeAccount) {
          // Disconnect old live sockets if any for both reclaimed and previous sessions
          const oldReclaimedSess = onlineClients.get(activeWorldNumber);
          if (oldReclaimedSess) {
            await finalizeActiveCall(oldReclaimedSess, 'disconnected');
            sendJson(oldReclaimedSess.ws, {
              type: 'session:replaced',
              message: 'Votre numéro a été lié sur un autre appareil.',
            });
            oldReclaimedSess.ws.close(4009, 'Re-linked on another device');
            onlineClients.delete(activeWorldNumber);
          }
          disconnectWakeSockets(activeWorldNumber, 'Re-linked on another device');

          const oldTempSess = onlineClients.get(result.reclaimedFrom);
          if (oldTempSess) {
            await finalizeActiveCall(oldTempSess, 'disconnected');
            oldTempSess.ws.close(4009, 'Migrated to reclaimed line');
            onlineClients.delete(result.reclaimedFrom);
          }
          disconnectWakeSockets(result.reclaimedFrom, 'Migrated to reclaimed line');

          setDeviceCookie(req, res, activeWorldNumber, newDeviceToken);
          wsTicket = issueWsTicket({
            kind: 'user',
            worldNumber: activeWorldNumber,
          });
        }

        const wakeToken = activeAccount
          ? generateWakeToken(activeWorldNumber, activeAccount.deviceTokenHash)
          : undefined;
        const referralInfo = await getReferralInfoForAccount(activeWorldNumber);

        broadcastAdminSnapshot();
        return res.json({
          worldNumber: activeWorldNumber,
          mobileNumber: activeAccount?.mobileNumber || normalized,
          mobileVerified: true,
          reclaimed: Boolean(result.reclaimedFrom),
          displayName: activeAccount?.displayName ?? null,
          shareStatus: activeAccount ? activeAccount.shareStatus : true,
          audioPrefs: activeAccount
            ? {
                ringtoneEnabled: activeAccount.ringtoneEnabled,
                ringtoneStyle: activeAccount.ringtoneStyle || 'classic',
                speakerDefault: activeAccount.speakerDefault,
                lowDataMode: activeAccount.lowDataMode,
              }
            : undefined,
          referral: referralInfo,
          wsTicket,
          wakeToken,
        });
      } catch (error) {
        console.error('Error in /api/device/verify-mobile:', error);
        return res
          .status(500)
          .json({ error: 'Impossible de vérifier ce numéro.' });
      }
    }
  );

  app.patch(
    '/api/device/profile',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const displayName =
          typeof req.body?.displayName === 'string'
            ? req.body.displayName
            : req.body?.displayName === null
              ? null
              : undefined;
        const shareStatus =
          typeof req.body?.shareStatus === 'boolean'
            ? req.body.shareStatus
            : undefined;
        const updated = await updateAccountProfile(req.worldNumber!, {
          displayName,
          shareStatus,
        });
        if (!updated) {
          return res.status(404).json({ error: 'Compte introuvable.' });
        }
        return res.json({
          displayName: updated.displayName ?? null,
          shareStatus: updated.shareStatus,
        });
      } catch (error) {
        console.error('Error in PATCH /api/device/profile:', error);
        return res
          .status(500)
          .json({ error: 'Impossible de mettre à jour votre profil.' });
      }
    }
  );

  app.post(
    '/api/device/fcm-token',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const token = typeof req.body?.token === 'string' ? req.body.token : null;
        await updateFcmToken(req.worldNumber!, token);
        return res.json({ ok: true });
      } catch (error) {
        console.error('Error in /api/device/fcm-token:', error);
        return res.status(500).json({ error: 'Erreur lors de la sauvegarde push.' });
      }
    }
  );

  app.patch(
    '/api/device/preferences',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const ringtoneEnabled = req.body?.ringtoneEnabled !== false;
        const ringtoneStyle =
          typeof req.body?.ringtoneStyle === 'string'
            ? req.body.ringtoneStyle
            : 'classic';
        const speakerDefault = Boolean(req.body?.speakerDefault);
        const lowDataMode = req.body?.lowDataMode !== false;
        const updated = await updateAccountPreferences(req.worldNumber!, {
          ringtoneEnabled,
          ringtoneStyle,
          speakerDefault,
          lowDataMode,
        });
        if (!updated) {
          return res.status(404).json({ error: 'Compte introuvable.' });
        }
        return res.json({
          audioPrefs: {
            ringtoneEnabled: updated.ringtoneEnabled,
            ringtoneStyle: updated.ringtoneStyle || 'classic',
            speakerDefault: updated.speakerDefault,
            lowDataMode: updated.lowDataMode,
          },
        });
      } catch (error) {
        console.error('Error in PATCH /api/device/preferences:', error);
        return res
          .status(500)
          .json({ error: 'Impossible de sauvegarder vos préférences.' });
      }
    }
  );

  app.get(
    '/api/device/referral',
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const info = await getReferralInfoForAccount(req.worldNumber!);
        return res.json(info);
      } catch (error) {
        console.error('Error in GET /api/device/referral:', error);
        return res.status(500).json({ error: 'Impossible de charger le parrainage.' });
      }
    }
  );

  app.post(
    '/api/device/referral',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const parrainNumber =
          typeof req.body?.parrainNumber === 'string'
            ? req.body.parrainNumber.trim()
            : '';
        const parrainName =
          typeof req.body?.parrainName === 'string'
            ? req.body.parrainName.trim()
            : '';
        if (!parrainNumber) {
          return res.status(400).json({ error: 'Numéro du parrain manquant.' });
        }

        const result = await applyReferralForAccount(
          req.worldNumber!,
          parrainNumber,
          parrainName
        );
        if (!result.ok) {
          if (result.reason === 'self') {
            return res
              .status(400)
              .json({ error: 'Vous ne pouvez pas être votre propre parrain.' });
          }
          return res.status(404).json({
            error: 'Aucun compte NETCALL actif trouvé pour ce numéro de parrain.',
          });
        }

        const referralInfo = await getReferralInfoForAccount(req.worldNumber!);
        broadcastAdminSnapshot();
        return res.json({
          ok: true,
          parrainSet: result.parrainSet,
          parrain: result.parrain,
          contact: result.contact,
          referral: referralInfo,
        });
      } catch (error) {
        console.error('Error in POST /api/device/referral:', error);
        return res.status(500).json({ error: 'Impossible d’enregistrer ce parrain.' });
      }
    }
  );

  app.post(
    '/api/device/ws-ticket',
    verifyCsrfHeader,
    requireDeviceAuth,
    (req: DeviceAuthRequest, res: Response) => {
      const wsTicket = issueWsTicket({
        kind: 'user',
        worldNumber: req.worldNumber!,
      });
      const wakeToken = req.deviceTokenHash
        ? generateWakeToken(req.worldNumber!, req.deviceTokenHash)
        : undefined;
      res.json({ wsTicket, wakeToken });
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
          ? req.body.worldNumber.trim()
          : '';
      const rawCode =
        typeof req.body?.recoveryCode === 'string' ? req.body.recoveryCode : '';

      if (!rawNumber || rawCode.trim().length < 8) {
        return res.status(400).json({
          error: 'Numéro ou code de récupération invalide.',
        });
      }

      const account = await findPhoneAccountByDialTarget(rawNumber);
      if (!account) {
        return res.status(404).json({
          error: 'Numéro introuvable.',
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
      disconnectWakeSockets(account.worldNumber, 'Recovered on another device');

      setDeviceCookie(req, res, account.worldNumber, newDeviceToken);
      const wsTicket = issueWsTicket({
        kind: 'user',
        worldNumber: account.worldNumber,
      });
      const wakeToken = generateWakeToken(
        account.worldNumber,
        newDeviceTokenHash
      );

      const referralInfo = await getReferralInfoForAccount(account.worldNumber);

      return res.json({
        worldNumber: account.worldNumber,
        mobileNumber: account.mobileNumber ?? null,
        displayName: account.displayName ?? null,
        mobileVerified: account.mobileVerified,
        shareStatus: account.shareStatus,
        audioPrefs: {
          ringtoneEnabled: account.ringtoneEnabled,
          ringtoneStyle: account.ringtoneStyle || 'classic',
          speakerDefault: account.speakerDefault,
          lowDataMode: account.lowDataMode,
        },
        referral: referralInfo,
        wsTicket,
        wakeToken,
      });
    } catch (error) {
      console.error('Error in /api/device/recover:', error);
      return res.status(500).json({
        error: 'Échec de la récupération du numéro.',
      });
    }
  });

  app.post(
    '/api/directory/match-phones',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const phones = Array.isArray(req.body?.phones)
          ? req.body.phones.filter((p: unknown): p is string => typeof p === 'string')
          : [];
        if (phones.length === 0) {
          return res.json({ matches: [] });
        }
        const matched = await matchMobileNumbers(phones);
        return res.json({
          matches: matched.map((m) => ({
            worldNumber: m.worldNumber,
            mobileNumber: m.mobileNumber,
            isOnline: false,
          })),
        });
      } catch (error) {
        console.error('Error in /api/directory/match-phones:', error);
        return res.status(500).json({ error: 'Erreur lors de la synchronisation des contacts.' });
      }
    }
  );

  app.get(
    '/api/directory/check/:targetNumber',
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const target = String(req.params.targetNumber || '').trim();
        const account = await findPhoneAccountByDialTarget(target);
        if (!account) {
          return res.json({
            exists: false,
            isOnline: false,
            isBusy: false,
            isSuspended: false,
          });
        }

        const onlineSet = new Set(onlineClients.keys());
        const { friends } = await getFriendsAndRequests(req.worldNumber!, onlineSet);
        const friendMatch = friends.find((f) => f.worldNumber === account.worldNumber);
        const canSeePresence = Boolean(
          (friendMatch && account.shareStatus) || account.worldNumber === req.worldNumber
        );
        const live = onlineClients.get(account.worldNumber);

        return res.json({
          exists: true,
          worldNumber: account.worldNumber,
          isVerified: account.mobileVerified,
          isFriend: Boolean(friendMatch),
          isOnline: canSeePresence ? Boolean(live) : false,
          isBusy: canSeePresence ? Boolean(live?.inCallWith) : false,
          isSuspended: account.isSuspended,
        });
      } catch (error) {
        console.error('Error in /api/directory/check:', error);
        return res.status(500).json({ error: 'Erreur de vérification du numéro.' });
      }
    }
  );

  app.get(
    '/api/friends',
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const onlineSet = new Set(onlineClients.keys());
        const data = await getFriendsAndRequests(req.worldNumber!, onlineSet);
        return res.json(data);
      } catch (error) {
        console.error('Error in GET /api/friends:', error);
        return res.status(500).json({ error: 'Impossible de charger vos amis.' });
      }
    }
  );

  app.post(
    '/api/friends/search',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
        if (!query) {
          return res.status(400).json({ error: 'Saisissez un numéro vérifié.' });
        }
        const match = await searchVerifiedUserByPhone(req.worldNumber!, query);
        if (!match) {
          return res.json({ found: false });
        }
        return res.json({ found: true, user: match });
      } catch (error) {
        console.error('Error in POST /api/friends/search:', error);
        return res.status(500).json({ error: 'Erreur lors de la recherche.' });
      }
    }
  );

  app.post(
    '/api/friends/request',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const targetNumber =
          typeof req.body?.targetNumber === 'string'
            ? req.body.targetNumber.trim()
            : '';
        if (!targetNumber) {
          return res.status(400).json({ error: 'Numéro destinataire invalide.' });
        }

        const result = await sendFriendRequest(req.worldNumber!, targetNumber);
        if (!result.ok) {
          if (result.reason === 'self') {
            return res.status(400).json({ error: 'Vous ne pouvez pas vous ajouter vous-même.' });
          }
          if (result.reason === 'already_friends') {
            return res.status(409).json({ error: 'Cet utilisateur est déjà dans vos amis.' });
          }
          if (result.reason === 'already_pending') {
            return res.status(409).json({ error: 'Une demande d’ajout est déjà en attente.' });
          }
          return res.status(404).json({
            error: 'Aucun utilisateur NETCALL vérifié trouvé pour ce numéro.',
          });
        }

        const recipientLive = onlineClients.get(result.targetWorldNumber);
        if (recipientLive) {
          sendJson(recipientLive.ws, {
            type: result.autoAccepted ? 'friend:accepted' : 'friend:request',
            from: req.worldNumber!,
          });
        }

        return res.json({
          ok: true,
          autoAccepted: result.autoAccepted,
          requestId: result.request.id,
        });
      } catch (error) {
        console.error('Error in POST /api/friends/request:', error);
        return res
          .status(500)
          .json({ error: 'Impossible d’envoyer la demande d’ajout.' });
      }
    }
  );

  app.post(
    '/api/friends/:id/respond',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const requestId = Number(req.params.id);
        const action = req.body?.action === 'accept' ? 'accept' : req.body?.action === 'reject' ? 'reject' : null;
        if (!Number.isInteger(requestId) || requestId <= 0 || !action) {
          return res.status(400).json({ error: 'Requête invalide.' });
        }
        const updated = await respondToFriendRequest(req.worldNumber!, requestId, action);
        if (!updated) {
          return res.status(404).json({ error: 'Demande introuvable.' });
        }

        if (action === 'accept') {
          const requesterLive = onlineClients.get(updated.requesterNumber);
          if (requesterLive) {
            sendJson(requesterLive.ws, {
              type: 'friend:accepted',
              from: req.worldNumber!,
            });
          }
        }

        return res.json({ ok: true, status: updated.status });
      } catch (error) {
        console.error('Error in POST /api/friends/:id/respond:', error);
        return res.status(500).json({ error: 'Impossible de traiter la demande.' });
      }
    }
  );

  app.delete(
    '/api/friends/:worldNumber',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const peer = String(req.params.worldNumber || '').trim().toUpperCase();
        if (!peer) {
          return res.status(400).json({ error: 'Identifiant invalide.' });
        }
        await removeFriend(req.worldNumber!, peer);
        return res.json({ ok: true });
      } catch (error) {
        console.error('Error in DELETE /api/friends/:worldNumber:', error);
        return res.status(500).json({ error: 'Impossible de supprimer cet ami.' });
      }
    }
  );

  app.post(
    '/api/reports',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const rawTarget =
          typeof req.body?.targetNumber === 'string' ? req.body.targetNumber.trim() : '';
        const reason =
          typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
        const details =
          typeof req.body?.details === 'string' ? req.body.details.trim() : undefined;
        const alsoBlock = Boolean(req.body?.alsoBlock);

        if (!rawTarget || !reason) {
          return res.status(400).json({ error: 'Numéro ou motif de signalement manquant.' });
        }

        const targetAcc = await findPhoneAccountByDialTarget(rawTarget);
        const canonical = targetAcc ? targetAcc.worldNumber : rawTarget;

        await createAbuseReport({
          reporterNumber: req.worldNumber!,
          reportedNumber: canonical,
          reason,
          details,
        });

        if (alsoBlock && canonical !== req.worldNumber) {
          await addBlockedNumber(req.worldNumber!, canonical, `Signalement : ${reason}`);
        }

        return res.json({ ok: true });
      } catch (error) {
        console.error('Error in POST /api/reports:', error);
        return res.status(500).json({ error: 'Impossible d’enregistrer le signalement.' });
      }
    }
  );

  app.get(
    '/api/contacts',
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const onlineSet = new Set(onlineClients.keys());
        const list = await getContactsForOwner(req.worldNumber!, onlineSet);
        return res.json({ contacts: list });
      } catch (error) {
        console.error('Error in GET /api/contacts:', error);
        return res
          .status(500)
          .json({ error: 'Impossible de charger vos contacts.' });
      }
    }
  );

  app.post(
    '/api/contacts',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        const rawNumber =
          typeof req.body?.number === 'string' ? req.body.number.trim() : '';
        const isFavorite = Boolean(req.body?.isFavorite);
        const cleanNumber = normalizeDialTargetServer(rawNumber);

        if (!name || !cleanNumber) {
          return res
            .status(400)
            .json({ error: 'Nom ou numéro de contact invalide.' });
        }

        const saved = await upsertContactForOwner(req.worldNumber!, {
          name,
          number: cleanNumber,
          isFavorite,
        });
        if (!saved) {
          return res.status(400).json({ error: 'Impossible d’enregistrer ce contact.' });
        }
        return res.json({
          contact: {
            ...saved,
            isOnline: saved.matchedWorldNumber
              ? onlineClients.has(saved.matchedWorldNumber)
              : false,
          },
        });
      } catch (error) {
        console.error('Error in POST /api/contacts:', error);
        return res
          .status(500)
          .json({ error: 'Erreur lors de la sauvegarde du contact.' });
      }
    }
  );

  app.post(
    '/api/contacts/bulk',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const rawItems = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
        const sanitized: Array<{
          name: string;
          number: string;
          isFavorite?: boolean;
        }> = [];
        for (const item of rawItems) {
          if (typeof item !== 'object' || item === null) continue;
          const r = item as { name?: unknown; number?: unknown; isFavorite?: unknown };
          if (typeof r.number !== 'string') continue;
          sanitized.push({
            name: typeof r.name === 'string' ? r.name : '',
            number: r.number,
            isFavorite: Boolean(r.isFavorite),
          });
        }

        const { importedCount } = await bulkImportContactsForOwner(
          req.worldNumber!,
          sanitized
        );
        const onlineSet = new Set(onlineClients.keys());
        const refreshed = await getContactsForOwner(req.worldNumber!, onlineSet);
        return res.json({ importedCount, contacts: refreshed });
      } catch (error) {
        console.error('Error in POST /api/contacts/bulk:', error);
        return res
          .status(500)
          .json({ error: 'Impossible d’importer les contacts.' });
      }
    }
  );

  app.patch(
    '/api/contacts/:id',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const contactId = Number(req.params.id);
        if (!Number.isInteger(contactId) || contactId <= 0) {
          return res.status(400).json({ error: 'Identifiant contact invalide.' });
        }

        const updates: { name?: string; number?: string; isFavorite?: boolean } = {};
        if (typeof req.body?.name === 'string') updates.name = req.body.name;
        if (typeof req.body?.number === 'string') {
          const clean = normalizeDialTargetServer(req.body.number);
          if (!clean) {
            return res.status(400).json({ error: 'Numéro invalide.' });
          }
          updates.number = clean;
        }
        if (typeof req.body?.isFavorite === 'boolean') {
          updates.isFavorite = req.body.isFavorite;
        }

        const updated = await updateContactById(
          req.worldNumber!,
          contactId,
          updates
        );
        if (!updated) {
          return res.status(404).json({ error: 'Contact introuvable.' });
        }

        return res.json({
          contact: {
            ...updated,
            isOnline: updated.matchedWorldNumber
              ? onlineClients.has(updated.matchedWorldNumber)
              : false,
          },
        });
      } catch (error: unknown) {
        if (error instanceof Error && error.message === 'DUPLICATE_CONTACT') {
          return res
            .status(409)
            .json({ error: 'Un contact avec ce numéro existe déjà.' });
        }
        console.error('Error in PATCH /api/contacts/:id:', error);
        return res
          .status(500)
          .json({ error: 'Impossible de modifier ce contact.' });
      }
    }
  );

  app.delete(
    '/api/contacts/:id',
    verifyCsrfHeader,
    requireDeviceAuth,
    async (req: DeviceAuthRequest, res: Response) => {
      try {
        const contactId = Number(req.params.id);
        if (!Number.isInteger(contactId) || contactId <= 0) {
          return res.status(400).json({ error: 'Identifiant contact invalide.' });
        }
        await deleteContactById(req.worldNumber!, contactId);
        return res.json({ ok: true });
      } catch (error) {
        console.error('Error in DELETE /api/contacts/:id:', error);
        return res
          .status(500)
          .json({ error: 'Impossible de supprimer ce contact.' });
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
        const rawTarget =
          typeof req.body?.targetNumber === 'string'
            ? req.body.targetNumber.trim()
            : '';
        const reason =
          typeof req.body?.reason === 'string'
            ? req.body.reason.trim().slice(0, 120)
            : undefined;

        const targetAccount = await findPhoneAccountByDialTarget(rawTarget);
        const normalizedMobile = normalizeMobileNumber(rawTarget);
        const canonicalTarget = targetAccount
          ? targetAccount.worldNumber
          : WORLD_NUMBER_REGEX.test(rawTarget.toUpperCase())
            ? rawTarget.toUpperCase()
            : normalizedMobile || '';

        if (!canonicalTarget) {
          return res.status(400).json({ error: 'Numéro invalide.' });
        }
        if (canonicalTarget === req.worldNumber) {
          return res
            .status(400)
            .json({ error: 'Vous ne pouvez pas bloquer votre propre numéro.' });
        }

        const item = await addBlockedNumber(req.worldNumber!, canonicalTarget, reason);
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
        const rawTarget = String(req.params.targetNumber || '').trim();
        const normalizedMobile = normalizeMobileNumber(rawTarget);
        const target = WORLD_NUMBER_REGEX.test(rawTarget.toUpperCase())
          ? rawTarget.toUpperCase()
          : normalizedMobile || '';
        if (!target) {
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

  app.get(
    '/api/admin/reports',
    requireAdminAuth,
    async (_req: AdminAuthRequest, res: Response) => {
      try {
        const reports = await getAdminAbuseReports();
        res.json({ reports });
      } catch (error) {
        console.error('Error in /api/admin/reports:', error);
        res.status(500).json({ error: 'Impossible de charger les signalements.' });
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
          disconnectWakeSockets(target, 'Account suspended');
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
        disconnectWakeSockets(target, 'Disconnected by admin');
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
        disconnectWakeSockets(target, 'Account deleted');
        await deletePhoneAccount(target);
        broadcastAdminSnapshot();
        res.json({ ok: true });
      } catch (error) {
        console.error('Error deleting user:', error);
        res.status(500).json({ error: 'Impossible de supprimer le compte.' });
      }
    }
  );

  app.post(
    '/api/admin/reset-all',
    requireAdminAuth,
    async (_req: AdminAuthRequest, res: Response) => {
      try {
        for (const [worldNum, sess] of onlineClients.entries()) {
          sendJson(sess.ws, {
            type: 'session:revoked',
            message: 'Le réseau NETCALL a été réinitialisé à zéro par un administrateur.',
          });
          sess.ws.close(4003, 'Platform reset');
          onlineClients.delete(worldNum);
        }
        for (const [worldNum] of wakeClients.entries()) {
          disconnectWakeSockets(worldNum, 'Platform reset');
        }
        for (const [callee, pending] of pendingWakeCalls.entries()) {
          clearTimeout(pending.timeoutHandle);
          pendingWakeCalls.delete(callee);
        }
        for (const [token, ticket] of wsTickets.entries()) {
          if (ticket.kind === 'user') wsTickets.delete(token);
        }
        await resetAllPhoneDataToZero();
        broadcastAdminSnapshot();
        res.json({ ok: true });
      } catch (error) {
        console.error('Error resetting all data:', error);
        res.status(500).json({ error: 'Impossible de réinitialiser la base.' });
      }
    }
  );

  const server = http.createServer(app);
  // Keep HTTP connections alive cleanly behind Cloudflare / reverse proxies
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });
  const wsAliveMap = new WeakMap<WebSocket, boolean>();

  // Protocol-level WebSocket ping every 25s to prevent Cloudflare 100s idle timeout drops
  const wsKeepAliveInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (wsAliveMap.get(client) === false) {
        client.terminate();
        continue;
      }
      wsAliveMap.set(client, false);
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
  }, 25_000);

  wss.on('close', () => {
    clearInterval(wsKeepAliveInterval);
  });

  wss.on('connection', (ws: WebSocket) => {
    let boundSession: ClientSession | null = null;
    let boundWakeWorldNumber: string | null = null;
    let isAdminSocket = false;
    wsAliveMap.set(ws, true);

    ws.on('pong', () => {
      wsAliveMap.set(ws, true);
    });

    ws.on('error', () => {
      // Ignore abrupt proxy socket resets
    });

    const authTimeout = setTimeout(() => {
      if (!boundSession && !boundWakeWorldNumber && !isAdminSocket) {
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

      if (!boundSession && !boundWakeWorldNumber && !isAdminSocket) {
        if (type === 'wake-auth') {
          const wakeToken =
            typeof msg.wakeToken === 'string' ? msg.wakeToken.trim() : '';
          const parsedWake = parseWakeToken(wakeToken);
          if (!parsedWake) {
            ws.close(4001, 'Invalid wake token');
            return;
          }
          const account = await findPhoneAccountByNumber(parsedWake.worldNumber);
          if (
            !account ||
            account.isSuspended ||
            !verifyWakeToken(wakeToken, account.deviceTokenHash)
          ) {
            ws.close(4003, 'Wake unauthorized');
            return;
          }

          clearTimeout(authTimeout);
          boundWakeWorldNumber = account.worldNumber;
          let set = wakeClients.get(account.worldNumber);
          if (!set) {
            set = new Set();
            wakeClients.set(account.worldNumber, set);
          }
          set.add(ws);

          sendJson(ws, {
            type: 'wake:ok',
            worldNumber: account.worldNumber,
            mobileNumber: account.mobileNumber ?? null,
          });

          const activePending = pendingWakeCalls.get(account.worldNumber);
          if (activePending) {
            sendJson(ws, {
              type: 'wake:incoming_call',
              callAttemptId: activePending.callAttemptId,
              callId: activePending.callId,
              from: activePending.callerNumber,
              fromMobile: activePending.callerMobile,
              fromName: activePending.callerName,
            });
          }
          return;
        }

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
            mobileNumber: account.mobileNumber ?? null,
          });

          // Deliver any pending wake-up call immediately once WebView connects
          const pendingWake = pendingWakeCalls.get(ticket.worldNumber);
          if (pendingWake) {
            clearTimeout(pendingWake.timeoutHandle);
            pendingWakeCalls.delete(ticket.worldNumber);
            const callerSession = onlineClients.get(pendingWake.callerNumber);
            if (callerSession && callerSession.inCallWith === ticket.worldNumber) {
              boundSession.inCallWith = pendingWake.callerNumber;
              boundSession.activeCallId = pendingWake.callId;
              boundSession.callStartedAt = pendingWake.startedAtMs;
              boundSession.callAnsweredAt = null;

              sendJson(ws, {
                type: 'call:incoming',
                from: pendingWake.callerNumber,
                fromMobile: pendingWake.callerMobile,
                fromName: pendingWake.callerName,
                callId: pendingWake.callId,
                sdp: pendingWake.sdp,
              });

              for (const candidate of pendingWake.pendingCandidates) {
                sendJson(ws, {
                  type: 'call:ice-candidate',
                  from: pendingWake.callerNumber,
                  candidate,
                });
              }

              sendWakeSignal(ticket.worldNumber, {
                type: 'wake:handoff',
                callAttemptId: pendingWake.callAttemptId,
              });
            }
          }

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

      if (boundWakeWorldNumber) {
        if (type === 'ping') {
          sendJson(ws, { type: 'pong' });
          return;
        }
        if (type === 'wake:reject') {
          const pending = pendingWakeCalls.get(boundWakeWorldNumber);
          if (!pending) return;
          const requestedId =
            typeof msg.callAttemptId === 'string' ? msg.callAttemptId : '';
          if (requestedId && requestedId !== pending.callAttemptId) return;

          clearTimeout(pending.timeoutHandle);
          pendingWakeCalls.delete(boundWakeWorldNumber);

          await updateCallLog(pending.callId, {
            status: 'rejected',
            endedAt: new Date(),
            durationSeconds: 0,
          });

          const callerSession = onlineClients.get(pending.callerNumber);
          if (callerSession && callerSession.inCallWith === boundWakeWorldNumber) {
            callerSession.inCallWith = null;
            callerSession.activeCallId = null;
            callerSession.callStartedAt = null;
            callerSession.callAnsweredAt = null;
            sendJson(callerSession.ws, {
              type: 'call:rejected',
              from: boundWakeWorldNumber,
            });
          }

          sendWakeSignal(boundWakeWorldNumber, {
            type: 'wake:cancel',
            callAttemptId: pending.callAttemptId,
            missed: false,
          });
          broadcastAdminSnapshot();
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
        const rawTarget = typeof msg.to === 'string' ? msg.to.trim() : '';
        const sdp = msg.sdp;

        if (!rawTarget || !sdp) {
          sendJson(ws, {
            type: 'call:error',
            message: 'Numéro destinataire invalide.',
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

        const targetAccount = await findPhoneAccountByDialTarget(rawTarget);
        if (!targetAccount) {
          sendJson(ws, {
            type: 'call:unavailable',
            to: rawTarget,
            reason: 'not_found',
            message:
              'Ce numéro n’utilise pas NETCALL. Les appels sont réservés aux utilisateurs NETCALL.',
          });
          return;
        }

        const target = targetAccount.worldNumber;
        if (target === boundSession.worldNumber) {
          sendJson(ws, {
            type: 'call:error',
            message: 'Vous ne pouvez pas appeler votre propre numéro.',
          });
          return;
        }

        if (targetAccount.isSuspended) {
          sendJson(ws, {
            type: 'call:unavailable',
            to: target,
            reason: 'suspended',
            message: 'Ce correspondant est temporairement indisponible.',
          });
          return;
        }

        const callerAccount = await findPhoneAccountByNumber(boundSession.worldNumber);
        const blockedByTarget = await isNumberBlocked(
          target,
          boundSession.worldNumber,
          callerAccount?.mobileNumber
        );
        if (blockedByTarget) {
          await createCallLog({
            callerNumber: boundSession.worldNumber,
            calleeNumber: target,
            status: 'blocked',
          });
          sendJson(ws, {
            type: 'call:unavailable',
            to: target,
            reason: 'blocked',
            message: 'Correspondant indisponible.',
          });
          broadcastAdminSnapshot();
          return;
        }

        const targetSession = onlineClients.get(target);
        if (!targetSession) {
          // Check if target has an active Android background wake-up listener
          const wakeSet = wakeClients.get(target);
          const hasOpenWakeSocket = Boolean(
            wakeSet && Array.from(wakeSet).some((s) => s.readyState === WebSocket.OPEN)
          );

          if (hasOpenWakeSocket) {
            if (pendingWakeCalls.has(target)) {
              await createCallLog({
                callerNumber: boundSession.worldNumber,
                calleeNumber: target,
                status: 'busy',
              });
              sendJson(ws, {
                type: 'call:busy',
                to: target,
                message: 'Ligne occupée : un appel est déjà en cours de présentation.',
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
            const callAttemptId = crypto.randomBytes(12).toString('hex');
            boundSession.inCallWith = target;
            boundSession.activeCallId = callLog.id;
            boundSession.callStartedAt = startedAtMs;
            boundSession.callAnsweredAt = null;

            const callerMobile = callerAccount?.mobileNumber ?? null;
            const callerName = callerAccount?.displayName ?? null;

            const timeoutHandle = setTimeout(async () => {
              const currentPending = pendingWakeCalls.get(target);
              if (!currentPending || currentPending.callAttemptId !== callAttemptId) {
                return;
              }
              pendingWakeCalls.delete(target);

              await updateCallLog(callLog.id, {
                status: 'missed',
                endedAt: new Date(),
                durationSeconds: 0,
              }).catch(() => undefined);

              const callerSess = onlineClients.get(currentPending.callerNumber);
              if (callerSess && callerSess.inCallWith === target) {
                callerSess.inCallWith = null;
                callerSess.activeCallId = null;
                callerSess.callStartedAt = null;
                callerSess.callAnsweredAt = null;
                sendJson(callerSess.ws, {
                  type: 'call:unavailable',
                  to: target,
                  reason: 'offline',
                  message: 'Aucune réponse du correspondant.',
                });
              }

              sendWakeSignal(target, {
                type: 'wake:cancel',
                callAttemptId,
                missed: true,
                callerLabel: callerName || callerMobile || currentPending.callerNumber,
              });
              broadcastAdminSnapshot();
            }, 30_000);

            pendingWakeCalls.set(target, {
              callAttemptId,
              callId: callLog.id,
              callerNumber: boundSession.worldNumber,
              callerMobile,
              callerName,
              calleeNumber: target,
              sdp,
              pendingCandidates: [],
              startedAtMs,
              timeoutHandle,
            });

            sendWakeSignal(target, {
              type: 'wake:incoming_call',
              callAttemptId,
              callId: callLog.id,
              from: boundSession.worldNumber,
              fromMobile: callerMobile,
              fromName: callerName,
            });

            sendJson(ws, {
              type: 'call:ringing',
              to: target,
              toMobile: targetAccount.mobileNumber ?? null,
              toName: targetAccount.displayName ?? null,
              callId: callLog.id,
            });

            broadcastAdminSnapshot();
            return;
          }

          // Optionally send FCM background wake-up push if device registered token
          const fcmKey = (process.env.FCM_SERVER_KEY || '').trim();
          if (targetAccount.fcmToken && fcmKey) {
            fetch('https://fcm.googleapis.com/fcm/send', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `key=${fcmKey}`,
              },
              body: JSON.stringify({
                to: targetAccount.fcmToken,
                priority: 'high',
                data: {
                  type: 'incoming_call',
                  from: boundSession.worldNumber,
                  fromMobile: callerAccount?.mobileNumber || '',
                  fromName: callerAccount?.displayName || '',
                },
              }),
            }).catch(() => undefined);
          }

          await createCallLog({
            callerNumber: boundSession.worldNumber,
            calleeNumber: target,
            status: 'missed',
          });
          sendJson(ws, {
            type: 'call:unavailable',
            to: target,
            reason: 'offline',
            message: 'La personne est hors ligne ou indisponible pour le moment.',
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
            message: 'Ligne occupée : le correspondant est déjà en appel.',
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
          fromMobile: callerAccount?.mobileNumber ?? null,
          fromName: callerAccount?.displayName ?? null,
          callId: callLog.id,
          sdp,
        });

        sendJson(ws, {
          type: 'call:ringing',
          to: target,
          toMobile: targetAccount.mobileNumber ?? null,
          toName: targetAccount.displayName ?? null,
          callId: callLog.id,
        });

        broadcastAdminSnapshot();
        return;
      }

      if (type === 'call:answer') {
        const sdp = msg.sdp;
        const target = boundSession.inCallWith;
        if (!target || !sdp) {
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

      if (type === 'call:renegotiate-offer' || type === 'call:renegotiate-answer') {
        const target = boundSession.inCallWith;
        if (!target || !msg.sdp) return;
        const peer = onlineClients.get(target);
        if (peer) {
          sendJson(peer.ws, {
            type,
            from: boundSession.worldNumber,
            sdp: msg.sdp,
          });
        }
        return;
      }

      if (type === 'call:ice-candidate') {
        const target = boundSession.inCallWith;
        if (!target || !msg.candidate) {
          return;
        }
        const peer = onlineClients.get(target);
        if (peer) {
          sendJson(peer.ws, {
            type: 'call:ice-candidate',
            from: boundSession.worldNumber,
            candidate: msg.candidate,
          });
        } else {
          const pendingWake = pendingWakeCalls.get(target);
          if (
            pendingWake &&
            pendingWake.callerNumber === boundSession.worldNumber &&
            pendingWake.pendingCandidates.length < 40
          ) {
            pendingWake.pendingCandidates.push(msg.candidate);
          }
        }
        return;
      }

      if (type === 'call:reject') {
        const target = boundSession.inCallWith;
        if (!target) {
          return;
        }
        const callId = boundSession.activeCallId;
        const peer = onlineClients.get(target);

        boundSession.inCallWith = null;
        boundSession.activeCallId = null;
        boundSession.callStartedAt = null;
        boundSession.callAnsweredAt = null;

        if (callId !== null) {
          await updateCallLog(callId, {
            status: 'rejected',
            endedAt: new Date(),
            durationSeconds: 0,
          });
        }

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
      if (boundWakeWorldNumber) {
        const set = wakeClients.get(boundWakeWorldNumber);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            wakeClients.delete(boundWakeWorldNumber);
          }
        }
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
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    if (hmrDisabled) {
      const noopViteClientJs = [
        'import "/node_modules/vite/dist/client/env.mjs";',
        'const sheetsMap = new Map();',
        'let lastInsertedStyle;',
        'export class ErrorOverlay extends HTMLElement {',
        '  close() { this.parentNode?.removeChild(this); }',
        '}',
        'if (typeof customElements !== "undefined" && !customElements.get("vite-error-overlay")) {',
        '  customElements.define("vite-error-overlay", ErrorOverlay);',
        '}',
        'export function updateStyle(id, content) {',
        '  let style = sheetsMap.get(id);',
        '  if (!style) {',
        '    style = document.createElement("style");',
        '    style.setAttribute("type", "text/css");',
        '    style.setAttribute("data-vite-dev-id", id);',
        '    style.textContent = content;',
        '    if (!lastInsertedStyle) {',
        '      document.head.appendChild(style);',
        '      setTimeout(() => { lastInsertedStyle = undefined; }, 0);',
        '    } else {',
        '      lastInsertedStyle.insertAdjacentElement("afterend", style);',
        '    }',
        '    lastInsertedStyle = style;',
        '  } else if (style.textContent !== content) {',
        '    style.textContent = content;',
        '  }',
        '  sheetsMap.set(id, style);',
        '}',
        'export function removeStyle(id) {',
        '  const style = sheetsMap.get(id);',
        '  if (style) { style.remove(); sheetsMap.delete(id); }',
        '}',
        'export function createHotContext() {',
        '  return { data: {}, accept() {}, acceptExports() {}, dispose() {}, prune() {}, invalidate() {}, on() {}, off() {}, send() {} };',
        '}',
        'export function injectQuery(url, queryToInject) {',
        '  if (url[0] !== "." && url[0] !== "/") return url;',
        '  const pathname = url.replace(/[?#].*$/, "");',
        '  const { search, hash } = new URL(url, "http://vite.dev");',
        '  return `${pathname}?${queryToInject}${search ? "&" + search.slice(1) : ""}${hash || ""}`;',
        '}',
      ].join('\n');

      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(noopViteClientJs);
      });
    }
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server },
        ws: hmrDisabled ? false : { server },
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
