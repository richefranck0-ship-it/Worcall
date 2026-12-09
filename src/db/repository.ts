import { and, asc, desc, eq, inArray, isNull, like, ne, or, sql } from 'drizzle-orm';
import { sha256Hex, timingSafeHexEquals } from '../server/crypto.ts';
import { db } from './index.ts';
import {
  abuseReports,
  blockedNumbers,
  callLogs,
  contacts,
  friendRequests,
  phoneAccounts,
  phoneVerifications,
  users,
} from './schema.ts';

const WORLD_NUMBER_REGEX = /^\d{6,10}[A-Z]$/;

export function formatWorldNumber(sequenceNum: number): string {
  const letterIndex = (sequenceNum - 100001) % 26;
  const letter = String.fromCharCode(65 + Math.max(0, letterIndex));
  return `${sequenceNum}${letter}`;
}

export function normalizeMobileNumber(raw: string): string | null {
  let candidate = raw.trim();
  if (!candidate) return null;
  if (candidate.startsWith('00')) {
    candidate = `+${candidate.slice(2)}`;
  }
  if (candidate.startsWith('+')) {
    // Strip optional trunk (0) after country code, e.g. +33 (0) 6 12 34 56 78
    candidate = candidate.replace(/^(\+\d{1,3})[\s.-]*\(0\)[\s.-]*/, '$1');
  }
  const stripped = candidate.replace(/[\s().-]+/g, '');
  if (!stripped) return null;
  if (stripped.startsWith('+')) {
    const digits = stripped.slice(1).replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) return null;
    return `+${digits}`;
  }
  const digits = stripped.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return digits;
}

export function normalizeDialTargetServer(raw: string): string | null {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;
  if (WORLD_NUMBER_REGEX.test(trimmed)) return trimmed;
  return normalizeMobileNumber(raw);
}

export function mobileVariantsMatch(a: string, b: string): boolean {
  const na = normalizeDialTargetServer(a);
  const nb = normalizeDialTargetServer(b);
  if (!na || !nb) return false;
  if (na === nb) return true;

  const checkLocalToIntl = (local: string, intl: string): boolean => {
    if (!intl.startsWith('+') || local.startsWith('+')) return false;
    const intlDigits = intl.slice(1);
    const national = local.startsWith('0') ? local.slice(1) : local;
    if (national.length < 7 || !intlDigits.endsWith(national)) return false;
    const prefixLen = intlDigits.length - national.length;
    return prefixLen >= 1 && prefixLen <= 4;
  };

  return checkLocalToIntl(na, nb) || checkLocalToIntl(nb, na);
}

export async function createUniquePhoneAccount(
  deviceTokenHash: string,
  recoveryCodeHash: string
) {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const created = await db.transaction(async (tx) => {
        const maxRow = await tx
          .select({
            maxSeq: sql<number>`COALESCE(MAX(${phoneAccounts.sequenceNum}), 100000)`,
          })
          .from(phoneAccounts);
        const nextSeq = Number(maxRow[0]?.maxSeq ?? 100000) + 1;
        const worldNumber = formatWorldNumber(nextSeq);

        const inserted = await tx
          .insert(phoneAccounts)
          .values({
            worldNumber,
            sequenceNum: nextSeq,
            deviceTokenHash,
            recoveryCodeHash,
            isSuspended: false,
            isOnline: false,
            lastSeenAt: new Date(),
          })
          .returning();

        return inserted[0];
      });
      return created;
    } catch (error: unknown) {
      const pgCode =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: string }).code)
          : '';
      if (pgCode === '23505' && attempt < 7) {
        continue;
      }
      console.error('Failed to create unique phone account:', error);
      throw new Error('Unable to assign a WORLD CALL number.', { cause: error });
    }
  }
  throw new Error('Unable to assign a unique WORLD CALL number after retries.');
}

export async function findPhoneAccountByNumber(worldNumber: string) {
  try {
    const rows = await db
      .select()
      .from(phoneAccounts)
      .where(eq(phoneAccounts.worldNumber, worldNumber))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in findPhoneAccountByNumber:', error);
    throw new Error('Database query failed.', { cause: error });
  }
}

export async function findPhoneAccountByDialTarget(rawTarget: string) {
  const trimmed = rawTarget.trim().toUpperCase();
  if (WORLD_NUMBER_REGEX.test(trimmed)) {
    return findPhoneAccountByNumber(trimmed);
  }

  const normalized = normalizeMobileNumber(rawTarget);
  if (!normalized) return null;

  try {
    const exactRows = await db
      .select()
      .from(phoneAccounts)
      .where(eq(phoneAccounts.mobileNumber, normalized))
      .limit(1);
    if (exactRows[0]) return exactRows[0];

    // Variant fallback: local (0XXXXXXXX or XXXXXXXX) -> +CCXXXXXXXX
    if (!normalized.startsWith('+')) {
      const national = normalized.startsWith('0')
        ? normalized.slice(1)
        : normalized;
      if (/^\d{7,14}$/.test(national)) {
        const suffixRows = await db
          .select()
          .from(phoneAccounts)
          .where(like(phoneAccounts.mobileNumber, `+%${national}`))
          .limit(5);
        const matched = suffixRows.filter(
          (row) => row.mobileNumber && mobileVariantsMatch(row.mobileNumber, normalized)
        );
        if (matched.length === 1) {
          return matched[0];
        }
      }
    }

    // Variant fallback: +CCXXXXXXXX -> local (0XXXXXXXX or XXXXXXXX)
    if (normalized.startsWith('+') && normalized.length >= 9) {
      const candidates = new Set<string>();
      for (const ccLen of [1, 2, 3]) {
        const rest = normalized.slice(1 + ccLen);
        if (rest.length >= 7) {
          candidates.add(rest);
          candidates.add(`0${rest}`);
        }
      }
      if (candidates.size > 0) {
        const localMatches = await db
          .select()
          .from(phoneAccounts)
          .where(inArray(phoneAccounts.mobileNumber, Array.from(candidates)))
          .limit(5);
        if (localMatches.length === 1) {
          return localMatches[0];
        }
      }
    }

    return null;
  } catch (error) {
    console.error('Database query failed in findPhoneAccountByDialTarget:', error);
    throw new Error('Database query failed.', { cause: error });
  }
}

export async function relinkContactsForAccount(
  worldNumber: string,
  mobileNumber: string | null
) {
  try {
    // Clear stale links pointing to this worldNumber unless phoneNumber is the worldNumber itself
    await db
      .update(contacts)
      .set({ linkedWorldNumber: null, updatedAt: new Date() })
      .where(
        and(
          eq(contacts.linkedWorldNumber, worldNumber),
          ne(contacts.phoneNumber, worldNumber)
        )
      );

    // Ensure direct WORLD CALL ID contacts stay linked
    await db
      .update(contacts)
      .set({ linkedWorldNumber: worldNumber, updatedAt: new Date() })
      .where(eq(contacts.phoneNumber, worldNumber));

    if (!mobileNumber) return;

    // Link exact mobile matches
    await db
      .update(contacts)
      .set({ linkedWorldNumber: worldNumber, updatedAt: new Date() })
      .where(eq(contacts.phoneNumber, mobileNumber));

    // Link variant matches (local 0XXX / XXX vs +CCXXX)
    const unlinkedOrMatching = await db
      .select({ id: contacts.id, phoneNumber: contacts.phoneNumber })
      .from(contacts)
      .where(ne(contacts.ownerNumber, worldNumber));

    const matchingIds = unlinkedOrMatching
      .filter((c) => mobileVariantsMatch(c.phoneNumber, mobileNumber))
      .map((c) => c.id);

    if (matchingIds.length > 0) {
      await db
        .update(contacts)
        .set({ linkedWorldNumber: worldNumber, updatedAt: new Date() })
        .where(inArray(contacts.id, matchingIds));
    }
  } catch (error) {
    console.error('Failed to relink contacts for account:', error);
  }
}

export async function setMobileNumberForAccount(
  worldNumber: string,
  mobileNumber: string | null
) {
  try {
    if (mobileNumber) {
      const existingMatch = await findPhoneAccountByDialTarget(mobileNumber);
      if (existingMatch && existingMatch.worldNumber !== worldNumber) {
        return { account: null, conflict: true as const };
      }
    }

    const rows = await db
      .update(phoneAccounts)
      .set({ mobileNumber, mobileVerified: false })
      .where(eq(phoneAccounts.worldNumber, worldNumber))
      .returning();

    if (rows[0]) {
      await relinkContactsForAccount(worldNumber, mobileNumber);
    }

    return { account: rows[0] ?? null, conflict: false as const };
  } catch (error: unknown) {
    const pgCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: string }).code)
        : '';
    if (pgCode === '23505') {
      return { account: null, conflict: true as const };
    }
    console.error('Database update failed in setMobileNumberForAccount:', error);
    throw new Error('Failed to synchronize mobile number.', { cause: error });
  }
}

export async function updateAccountPreferences(
  worldNumber: string,
  prefs: {
    ringtoneEnabled: boolean;
    ringtoneStyle?: string;
    speakerDefault: boolean;
    lowDataMode: boolean;
  }
) {
  try {
    const safeStyle = ['classic', 'melody', 'crystal', 'gentle'].includes(
      prefs.ringtoneStyle || ''
    )
      ? prefs.ringtoneStyle!
      : 'classic';
    const rows = await db
      .update(phoneAccounts)
      .set({
        ringtoneEnabled: prefs.ringtoneEnabled,
        ringtoneStyle: safeStyle,
        speakerDefault: prefs.speakerDefault,
        lowDataMode: prefs.lowDataMode,
      })
      .where(eq(phoneAccounts.worldNumber, worldNumber))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database update failed in updateAccountPreferences:', error);
    throw new Error('Failed to save preferences.', { cause: error });
  }
}

export async function matchMobileNumbers(rawPhones: string[]) {
  const normalizedList = Array.from(
    new Set(
      rawPhones
        .map((p) => normalizeDialTargetServer(p))
        .filter((p): p is string => Boolean(p))
    )
  ).slice(0, 500);

  if (normalizedList.length === 0) return [];

  try {
    const allActiveAccounts = await db
      .select({
        worldNumber: phoneAccounts.worldNumber,
        mobileNumber: phoneAccounts.mobileNumber,
        isSuspended: phoneAccounts.isSuspended,
      })
      .from(phoneAccounts)
      .where(eq(phoneAccounts.isSuspended, false));

    const matched: Array<{
      worldNumber: string;
      mobileNumber: string | null;
      matchedInput: string;
    }> = [];
    const seenWorlds = new Set<string>();

    for (const input of normalizedList) {
      const hit = allActiveAccounts.find(
        (acc) =>
          acc.worldNumber === input ||
          (acc.mobileNumber !== null && mobileVariantsMatch(acc.mobileNumber, input))
      );
      if (hit && !seenWorlds.has(hit.worldNumber)) {
        seenWorlds.add(hit.worldNumber);
        matched.push({
          worldNumber: hit.worldNumber,
          mobileNumber: hit.mobileNumber,
          matchedInput: input,
        });
      }
    }

    return matched;
  } catch (error) {
    console.error('Database query failed in matchMobileNumbers:', error);
    throw new Error('Failed to match mobile contacts.', { cause: error });
  }
}

export async function getContactsForOwner(
  ownerNumber: string,
  onlineWorldNumbers: Set<string>
) {
  try {
    const ownerContacts = await db
      .select()
      .from(contacts)
      .where(eq(contacts.ownerNumber, ownerNumber))
      .orderBy(asc(contacts.name));

    if (ownerContacts.length === 0) return [];

    const allAccounts = await db
      .select({
        worldNumber: phoneAccounts.worldNumber,
        mobileNumber: phoneAccounts.mobileNumber,
        displayName: phoneAccounts.displayName,
        mobileVerified: phoneAccounts.mobileVerified,
        shareStatus: phoneAccounts.shareStatus,
        isSuspended: phoneAccounts.isSuspended,
      })
      .from(phoneAccounts);

    const acceptedFriends = await db
      .select({
        requesterNumber: friendRequests.requesterNumber,
        recipientNumber: friendRequests.recipientNumber,
      })
      .from(friendRequests)
      .where(
        and(
          eq(friendRequests.status, 'accepted'),
          or(
            eq(friendRequests.requesterNumber, ownerNumber),
            eq(friendRequests.recipientNumber, ownerNumber)
          )
        )
      );

    const friendWorldSet = new Set<string>();
    for (const f of acceptedFriends) {
      friendWorldSet.add(
        f.requesterNumber === ownerNumber ? f.recipientNumber : f.requesterNumber
      );
    }

    const updates: Array<{ id: number; linkedWorldNumber: string | null }> = [];
    const enriched = ownerContacts.map((c) => {
      const matchedAcc = allAccounts.find(
        (acc) =>
          acc.worldNumber === c.phoneNumber ||
          (acc.mobileNumber !== null &&
            mobileVariantsMatch(acc.mobileNumber, c.phoneNumber))
      );
      const nextLinked = matchedAcc ? matchedAcc.worldNumber : null;
      if (nextLinked !== c.linkedWorldNumber) {
        updates.push({ id: c.id, linkedWorldNumber: nextLinked });
      }
      const active = Boolean(matchedAcc && !matchedAcc.isSuspended);
      const isFriend = Boolean(nextLinked && friendWorldSet.has(nextLinked));
      const canSeeOnline = Boolean(
        active &&
          nextLinked &&
          matchedAcc?.shareStatus &&
          (isFriend || matchedAcc.worldNumber === ownerNumber)
      );
      return {
        id: String(c.id),
        name: c.name,
        number: c.phoneNumber,
        isFavorite: c.isFavorite,
        createdAt: c.createdAt.toISOString(),
        isOnWorldCall: active,
        isVerified: Boolean(matchedAcc?.mobileVerified),
        isFriend,
        matchedWorldNumber: nextLinked,
        isOnline: canSeeOnline && nextLinked ? onlineWorldNumbers.has(nextLinked) : false,
      };
    });

    // Persist newly resolved foreign key links back to PostgreSQL
    for (const upd of updates) {
      await db
        .update(contacts)
        .set({ linkedWorldNumber: upd.linkedWorldNumber, updatedAt: new Date() })
        .where(and(eq(contacts.id, upd.id), eq(contacts.ownerNumber, ownerNumber)));
    }

    return enriched;
  } catch (error) {
    console.error('Database query failed in getContactsForOwner:', error);
    throw new Error('Failed to load contacts.', { cause: error });
  }
}

export async function upsertContactForOwner(
  ownerNumber: string,
  input: { name: string; number: string; isFavorite: boolean }
) {
  const cleanNumber = normalizeDialTargetServer(input.number);
  const cleanName = input.name.trim().slice(0, 60);
  if (!cleanNumber || !cleanName) {
    return null;
  }

  try {
    const matchedAcc = await findPhoneAccountByDialTarget(cleanNumber);
    const linkedWorldNumber = matchedAcc ? matchedAcc.worldNumber : null;

    const rows = await db
      .insert(contacts)
      .values({
        ownerNumber,
        name: cleanName,
        phoneNumber: cleanNumber,
        linkedWorldNumber,
        isFavorite: input.isFavorite,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [contacts.ownerNumber, contacts.phoneNumber],
        set: {
          name: cleanName,
          linkedWorldNumber,
          isFavorite: input.isFavorite,
          updatedAt: new Date(),
        },
      })
      .returning();

    const row = rows[0];
    return row
      ? {
          id: String(row.id),
          name: row.name,
          number: row.phoneNumber,
          isFavorite: row.isFavorite,
          createdAt: row.createdAt.toISOString(),
          isOnWorldCall: Boolean(matchedAcc && !matchedAcc.isSuspended),
          matchedWorldNumber: row.linkedWorldNumber,
        }
      : null;
  } catch (error) {
    console.error('Database upsert failed in upsertContactForOwner:', error);
    throw new Error('Failed to save contact.', { cause: error });
  }
}

export async function updateContactById(
  ownerNumber: string,
  contactId: number,
  input: { name?: string; number?: string; isFavorite?: boolean }
) {
  try {
    const existingRows = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.id, contactId), eq(contacts.ownerNumber, ownerNumber)))
      .limit(1);

    const existing = existingRows[0];
    if (!existing) return null;

    const nextName =
      typeof input.name === 'string' && input.name.trim()
        ? input.name.trim().slice(0, 60)
        : existing.name;
    const nextNumber =
      typeof input.number === 'string'
        ? normalizeDialTargetServer(input.number) || existing.phoneNumber
        : existing.phoneNumber;
    const nextFavorite =
      typeof input.isFavorite === 'boolean'
        ? input.isFavorite
        : existing.isFavorite;

    const matchedAcc = await findPhoneAccountByDialTarget(nextNumber);
    const linkedWorldNumber = matchedAcc ? matchedAcc.worldNumber : null;

    const rows = await db
      .update(contacts)
      .set({
        name: nextName,
        phoneNumber: nextNumber,
        linkedWorldNumber,
        isFavorite: nextFavorite,
        updatedAt: new Date(),
      })
      .where(and(eq(contacts.id, contactId), eq(contacts.ownerNumber, ownerNumber)))
      .returning();

    const row = rows[0];
    return row
      ? {
          id: String(row.id),
          name: row.name,
          number: row.phoneNumber,
          isFavorite: row.isFavorite,
          createdAt: row.createdAt.toISOString(),
          isOnWorldCall: Boolean(matchedAcc && !matchedAcc.isSuspended),
          matchedWorldNumber: row.linkedWorldNumber,
        }
      : null;
  } catch (error: unknown) {
    const pgCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: string }).code)
        : '';
    if (pgCode === '23505') {
      throw new Error('DUPLICATE_CONTACT');
    }
    console.error('Database update failed in updateContactById:', error);
    throw new Error('Failed to update contact.', { cause: error });
  }
}

export async function deleteContactById(ownerNumber: string, contactId: number) {
  try {
    await db
      .delete(contacts)
      .where(and(eq(contacts.id, contactId), eq(contacts.ownerNumber, ownerNumber)));
  } catch (error) {
    console.error('Database delete failed in deleteContactById:', error);
    throw new Error('Failed to delete contact.', { cause: error });
  }
}

export async function bulkImportContactsForOwner(
  ownerNumber: string,
  items: Array<{ name: string; number: string; isFavorite?: boolean }>
) {
  const deduped = new Map<
    string,
    { name: string; number: string; isFavorite: boolean }
  >();
  for (const item of items.slice(0, 500)) {
    const cleanNum = normalizeDialTargetServer(item.number);
    const cleanName = (item.name || '').trim().slice(0, 60);
    if (!cleanNum) continue;
    deduped.set(cleanNum, {
      name: cleanName || cleanNum,
      number: cleanNum,
      isFavorite: Boolean(item.isFavorite),
    });
  }

  if (deduped.size === 0) return { importedCount: 0 };

  try {
    const allAccounts = await db
      .select({
        worldNumber: phoneAccounts.worldNumber,
        mobileNumber: phoneAccounts.mobileNumber,
      })
      .from(phoneAccounts);

    const existingContacts = await db
      .select({ phoneNumber: contacts.phoneNumber })
      .from(contacts)
      .where(eq(contacts.ownerNumber, ownerNumber));
    const existingSet = new Set(existingContacts.map((c) => c.phoneNumber));

    let newlyAdded = 0;
    await db.transaction(async (tx) => {
      for (const entry of deduped.values()) {
        if (!existingSet.has(entry.number)) {
          newlyAdded += 1;
        }
        const matchedAcc = allAccounts.find(
          (acc) =>
            acc.worldNumber === entry.number ||
            (acc.mobileNumber !== null &&
              mobileVariantsMatch(acc.mobileNumber, entry.number))
        );
        await tx
          .insert(contacts)
          .values({
            ownerNumber,
            name: entry.name,
            phoneNumber: entry.number,
            linkedWorldNumber: matchedAcc ? matchedAcc.worldNumber : null,
            isFavorite: entry.isFavorite,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [contacts.ownerNumber, contacts.phoneNumber],
            set: {
              linkedWorldNumber: matchedAcc ? matchedAcc.worldNumber : null,
              updatedAt: new Date(),
            },
          });
      }
    });

    return { importedCount: newlyAdded };
  } catch (error) {
    console.error('Database bulk import failed:', error);
    throw new Error('Failed to import contacts.', { cause: error });
  }
}

export async function updateDeviceBinding(
  worldNumber: string,
  deviceTokenHash: string
) {
  try {
    const rows = await db
      .update(phoneAccounts)
      .set({
        deviceTokenHash,
        lastSeenAt: new Date(),
      })
      .where(eq(phoneAccounts.worldNumber, worldNumber))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database update failed in updateDeviceBinding:', error);
    throw new Error('Database update failed.', { cause: error });
  }
}

export async function updateRecoveryHash(
  worldNumber: string,
  recoveryCodeHash: string
) {
  try {
    const rows = await db
      .update(phoneAccounts)
      .set({ recoveryCodeHash })
      .where(eq(phoneAccounts.worldNumber, worldNumber))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database update failed in updateRecoveryHash:', error);
    throw new Error('Database update failed.', { cause: error });
  }
}

export async function setPhoneAccountOnline(
  worldNumber: string,
  isOnline: boolean
) {
  try {
    await db
      .update(phoneAccounts)
      .set({
        isOnline,
        lastSeenAt: new Date(),
      })
      .where(eq(phoneAccounts.worldNumber, worldNumber));
  } catch (error) {
    console.error('Database update failed in setPhoneAccountOnline:', error);
  }
}

export async function resetAllOnlineStatuses() {
  try {
    await db.update(phoneAccounts).set({ isOnline: false });
  } catch (error) {
    console.error('Database reset failed in resetAllOnlineStatuses:', error);
  }
}

export async function createCallLog(params: {
  callerNumber: string;
  calleeNumber: string;
  status: string;
}) {
  try {
    const rows = await db
      .insert(callLogs)
      .values({
        callerNumber: params.callerNumber,
        calleeNumber: params.calleeNumber,
        status: params.status,
        startedAt: new Date(),
        durationSeconds: 0,
      })
      .returning();
    return rows[0];
  } catch (error) {
    console.error('Database insert failed in createCallLog:', error);
    throw new Error('Failed to record call log.', { cause: error });
  }
}

export async function updateCallLog(
  callId: number,
  updates: {
    status?: string;
    answeredAt?: Date | null;
    endedAt?: Date | null;
    durationSeconds?: number;
  }
) {
  try {
    const rows = await db
      .update(callLogs)
      .set(updates)
      .where(eq(callLogs.id, callId))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database update failed in updateCallLog:', error);
    throw new Error('Failed to update call log.', { cause: error });
  }
}

export async function getCallHistoryForNumber(
  worldNumber: string,
  limitCount = 100
) {
  try {
    const logs = await db
      .select()
      .from(callLogs)
      .where(
        or(
          eq(callLogs.callerNumber, worldNumber),
          eq(callLogs.calleeNumber, worldNumber)
        )
      )
      .orderBy(desc(callLogs.startedAt))
      .limit(limitCount);

    const peerWorlds = Array.from(
      new Set(logs.flatMap((l) => [l.callerNumber, l.calleeNumber]))
    );
    const mobileMap = new Map<string, string | null>();
    if (peerWorlds.length > 0) {
      const accounts = await db
        .select({
          worldNumber: phoneAccounts.worldNumber,
          mobileNumber: phoneAccounts.mobileNumber,
        })
        .from(phoneAccounts)
        .where(inArray(phoneAccounts.worldNumber, peerWorlds));
      for (const acc of accounts) {
        mobileMap.set(acc.worldNumber, acc.mobileNumber);
      }
    }

    return logs.map((l) => ({
      ...l,
      callerMobile: mobileMap.get(l.callerNumber) ?? null,
      calleeMobile: mobileMap.get(l.calleeNumber) ?? null,
    }));
  } catch (error) {
    console.error('Database query failed in getCallHistoryForNumber:', error);
    throw new Error('Failed to load call history.', { cause: error });
  }
}

export async function getBlockedNumbersForOwner(ownerNumber: string) {
  try {
    const items = await db
      .select()
      .from(blockedNumbers)
      .where(eq(blockedNumbers.ownerNumber, ownerNumber))
      .orderBy(desc(blockedNumbers.createdAt));

    const targets = items.map((i) => i.blockedNumber);
    const mobileMap = new Map<string, string | null>();
    if (targets.length > 0) {
      const accounts = await db
        .select({
          worldNumber: phoneAccounts.worldNumber,
          mobileNumber: phoneAccounts.mobileNumber,
        })
        .from(phoneAccounts)
        .where(inArray(phoneAccounts.worldNumber, targets));
      for (const acc of accounts) {
        mobileMap.set(acc.worldNumber, acc.mobileNumber);
      }
    }

    return items.map((i) => ({
      ...i,
      blockedMobile: mobileMap.get(i.blockedNumber) ?? null,
    }));
  } catch (error) {
    console.error('Database query failed in getBlockedNumbersForOwner:', error);
    throw new Error('Failed to load blocked numbers.', { cause: error });
  }
}

export async function isNumberBlocked(
  ownerNumber: string,
  callerNumber: string,
  callerMobileNumber?: string | null
): Promise<boolean> {
  try {
    const rows = await db
      .select({ blockedNumber: blockedNumbers.blockedNumber })
      .from(blockedNumbers)
      .where(eq(blockedNumbers.ownerNumber, ownerNumber));

    return rows.some(
      (r) =>
        r.blockedNumber === callerNumber ||
        (callerMobileNumber !== undefined &&
          callerMobileNumber !== null &&
          mobileVariantsMatch(r.blockedNumber, callerMobileNumber))
    );
  } catch (error) {
    console.error('Database query failed in isNumberBlocked:', error);
    return false;
  }
}

export async function addBlockedNumber(
  ownerNumber: string,
  targetNumber: string,
  reason?: string
) {
  try {
    const rows = await db
      .insert(blockedNumbers)
      .values({
        ownerNumber,
        blockedNumber: targetNumber,
        reason: reason || null,
      })
      .onConflictDoNothing()
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database insert failed in addBlockedNumber:', error);
    throw new Error('Failed to block number.', { cause: error });
  }
}

export async function removeBlockedNumber(
  ownerNumber: string,
  targetNumber: string
) {
  try {
    await db
      .delete(blockedNumbers)
      .where(
        and(
          eq(blockedNumbers.ownerNumber, ownerNumber),
          eq(blockedNumbers.blockedNumber, targetNumber)
        )
      );
  } catch (error) {
    console.error('Database delete failed in removeBlockedNumber:', error);
    throw new Error('Failed to unblock number.', { cause: error });
  }
}

export async function upsertAdminUser(
  uid: string,
  email: string,
  displayName?: string
) {
  try {
    const adminEmail = (
      process.env.ADMIN_EMAIL || 'florentinehoussou4@gmail.com'
    ).toLowerCase();
    const assignedRole =
      email.toLowerCase() === adminEmail ? 'admin' : 'user';

    const rows = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName || null,
        role: assignedRole,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName || null,
        },
      })
      .returning();
    return rows[0];
  } catch (error) {
    console.error('Database upsert failed in upsertAdminUser:', error);
    throw new Error('Failed to verify admin user.', { cause: error });
  }
}

export async function getAdminOverviewStats() {
  try {
    const [accountStats] = await db
      .select({
        totalUsers: sql<number>`COUNT(*)::int`,
        suspendedUsers: sql<number>`COUNT(*) FILTER (WHERE ${phoneAccounts.isSuspended} = true)::int`,
      })
      .from(phoneAccounts);

    const [callStats] = await db
      .select({
        totalCalls: sql<number>`COUNT(*)::int`,
        completedCalls: sql<number>`COUNT(*) FILTER (WHERE ${callLogs.status} = 'completed')::int`,
        missedCalls: sql<number>`COUNT(*) FILTER (WHERE ${callLogs.status} IN ('missed', 'rejected', 'busy', 'blocked'))::int`,
        totalDurationSeconds: sql<number>`COALESCE(SUM(${callLogs.durationSeconds}), 0)::int`,
      })
      .from(callLogs);

    const [blockStats] = await db
      .select({
        totalBlocked: sql<number>`COUNT(*)::int`,
      })
      .from(blockedNumbers);

    return {
      totalUsers: Number(accountStats?.totalUsers ?? 0),
      suspendedUsers: Number(accountStats?.suspendedUsers ?? 0),
      totalCalls: Number(callStats?.totalCalls ?? 0),
      completedCalls: Number(callStats?.completedCalls ?? 0),
      missedCalls: Number(callStats?.missedCalls ?? 0),
      totalDurationSeconds: Number(callStats?.totalDurationSeconds ?? 0),
      totalBlocked: Number(blockStats?.totalBlocked ?? 0),
    };
  } catch (error) {
    console.error('Database query failed in getAdminOverviewStats:', error);
    throw new Error('Failed to compute overview statistics.', { cause: error });
  }
}

export async function getAdminPhoneUsers(limitCount = 200) {
  try {
    const accounts = await db
      .select({
        id: phoneAccounts.id,
        worldNumber: phoneAccounts.worldNumber,
        mobileNumber: phoneAccounts.mobileNumber,
        sequenceNum: phoneAccounts.sequenceNum,
        isSuspended: phoneAccounts.isSuspended,
        isOnline: phoneAccounts.isOnline,
        lastSeenAt: phoneAccounts.lastSeenAt,
        createdAt: phoneAccounts.createdAt,
      })
      .from(phoneAccounts)
      .orderBy(desc(phoneAccounts.createdAt))
      .limit(limitCount);

    const callCounts = await db
      .select({
        callerNumber: callLogs.callerNumber,
        calleeNumber: callLogs.calleeNumber,
      })
      .from(callLogs);

    const countMap = new Map<string, number>();
    for (const row of callCounts) {
      countMap.set(row.callerNumber, (countMap.get(row.callerNumber) ?? 0) + 1);
      countMap.set(row.calleeNumber, (countMap.get(row.calleeNumber) ?? 0) + 1);
    }

    return accounts.map((acc) => ({
      ...acc,
      totalCalls: countMap.get(acc.worldNumber) ?? 0,
    }));
  } catch (error) {
    console.error('Database query failed in getAdminPhoneUsers:', error);
    throw new Error('Failed to load users list.', { cause: error });
  }
}

export async function getAdminRecentCalls(limitCount = 100) {
  try {
    return await db
      .select()
      .from(callLogs)
      .orderBy(desc(callLogs.startedAt))
      .limit(limitCount);
  } catch (error) {
    console.error('Database query failed in getAdminRecentCalls:', error);
    throw new Error('Failed to load recent calls.', { cause: error });
  }
}

export async function setPhoneAccountSuspended(
  worldNumber: string,
  isSuspended: boolean
) {
  try {
    const rows = await db
      .update(phoneAccounts)
      .set({ isSuspended })
      .where(eq(phoneAccounts.worldNumber, worldNumber))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database update failed in setPhoneAccountSuspended:', error);
    throw new Error('Failed to update user status.', { cause: error });
  }
}

export async function deletePhoneAccount(worldNumber: string) {
  try {
    await db
      .delete(blockedNumbers)
      .where(
        or(
          eq(blockedNumbers.ownerNumber, worldNumber),
          eq(blockedNumbers.blockedNumber, worldNumber)
        )
      );
    await db
      .delete(phoneAccounts)
      .where(eq(phoneAccounts.worldNumber, worldNumber));
  } catch (error) {
    console.error('Database delete failed in deletePhoneAccount:', error);
    throw new Error('Failed to delete phone account.', { cause: error });
  }
}

// =========================================================================
// NETCALL: Phone Ownership Verification (OTP), Profile, Friends, Reports
// =========================================================================

export async function updateAccountProfile(
  worldNumber: string,
  updates: { displayName?: string | null; shareStatus?: boolean }
) {
  try {
    const patch: { displayName?: string | null; shareStatus?: boolean } = {};
    if (updates.displayName !== undefined) {
      patch.displayName = updates.displayName
        ? updates.displayName.trim().slice(0, 50)
        : null;
    }
    if (updates.shareStatus !== undefined) {
      patch.shareStatus = updates.shareStatus;
    }
    const rows = await db
      .update(phoneAccounts)
      .set(patch)
      .where(eq(phoneAccounts.worldNumber, worldNumber))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database update failed in updateAccountProfile:', error);
    throw new Error('Failed to update profile.', { cause: error });
  }
}

export async function updateFcmToken(
  worldNumber: string,
  fcmToken: string | null
) {
  try {
    await db
      .update(phoneAccounts)
      .set({ fcmToken: fcmToken ? fcmToken.trim().slice(0, 512) : null })
      .where(eq(phoneAccounts.worldNumber, worldNumber));
  } catch (error) {
    console.error('Database update failed in updateFcmToken:', error);
  }
}

export async function createPhoneVerification(
  worldNumber: string,
  mobileNumber: string,
  rawCode: string
) {
  try {
    const existingOwner = await findPhoneAccountByDialTarget(mobileNumber);
    if (existingOwner && existingOwner.isSuspended) {
      return { conflict: true as const, suspended: true as const };
    }

    const codeHash = sha256Hex(`${worldNumber}:${mobileNumber}:${rawCode}`);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    // Invalidate older unverified codes for this account
    await db
      .delete(phoneVerifications)
      .where(
        and(
          eq(phoneVerifications.worldNumber, worldNumber),
          isNull(phoneVerifications.verifiedAt)
        )
      );

    await db.insert(phoneVerifications).values({
      worldNumber,
      mobileNumber,
      codeHash,
      attempts: 0,
      expiresAt,
    });

    return {
      conflict: false as const,
      suspended: false as const,
      isExistingNumber: Boolean(
        existingOwner && existingOwner.worldNumber !== worldNumber
      ),
      expiresAt,
    };
  } catch (error) {
    console.error('Failed to create phone verification:', error);
    throw new Error('Impossible de créer la vérification.', { cause: error });
  }
}

export async function verifyPhoneCode(
  worldNumber: string,
  mobileNumber: string,
  rawCode: string,
  reclaimDeviceTokenHash?: string
) {
  try {
    const rows = await db
      .select()
      .from(phoneVerifications)
      .where(
        and(
          eq(phoneVerifications.worldNumber, worldNumber),
          eq(phoneVerifications.mobileNumber, mobileNumber),
          isNull(phoneVerifications.verifiedAt)
        )
      )
      .orderBy(desc(phoneVerifications.createdAt))
      .limit(1);

    const record = rows[0];
    if (!record) {
      return { ok: false as const, reason: 'not_found' as const };
    }
    if (record.expiresAt.getTime() < Date.now()) {
      return { ok: false as const, reason: 'expired' as const };
    }
    if (record.attempts >= 5) {
      return { ok: false as const, reason: 'too_many_attempts' as const };
    }

    const incomingHash = sha256Hex(`${worldNumber}:${mobileNumber}:${rawCode.trim()}`);
    if (!timingSafeHexEquals(incomingHash, record.codeHash)) {
      await db
        .update(phoneVerifications)
        .set({ attempts: record.attempts + 1 })
        .where(eq(phoneVerifications.id, record.id));
      return { ok: false as const, reason: 'invalid_code' as const };
    }

    const existingOwner = await findPhoneAccountByDialTarget(mobileNumber);
    if (existingOwner && existingOwner.worldNumber !== worldNumber) {
      if (existingOwner.isSuspended) {
        return { ok: false as const, reason: 'suspended' as const };
      }

      // Mark OTP verified before reclaiming existing account
      await db
        .update(phoneVerifications)
        .set({ verifiedAt: new Date() })
        .where(eq(phoneVerifications.id, record.id));

      const currentTempAcc = await findPhoneAccountByNumber(worldNumber);

      // Transfer contacts created on the temporary device account to the reclaimed account
      const tempContacts = await db
        .select()
        .from(contacts)
        .where(eq(contacts.ownerNumber, worldNumber));

      for (const tc of tempContacts) {
        await db
          .insert(contacts)
          .values({
            ownerNumber: existingOwner.worldNumber,
            name: tc.name,
            phoneNumber: tc.phoneNumber,
            linkedWorldNumber: tc.linkedWorldNumber,
            isFavorite: tc.isFavorite,
            updatedAt: new Date(),
          })
          .onConflictDoNothing({
            target: [contacts.ownerNumber, contacts.phoneNumber],
          });
      }

      const patch: {
        mobileNumber: string;
        mobileVerified: boolean;
        deviceTokenHash?: string;
        referredBy?: string | null;
        lastSeenAt: Date;
      } = {
        mobileNumber,
        mobileVerified: true,
        lastSeenAt: new Date(),
      };
      if (reclaimDeviceTokenHash) {
        patch.deviceTokenHash = reclaimDeviceTokenHash;
      }
      if (!existingOwner.referredBy && currentTempAcc?.referredBy) {
        if (currentTempAcc.referredBy !== existingOwner.worldNumber) {
          patch.referredBy = currentTempAcc.referredBy;
        }
      }

      const reclaimedRows = await db
        .update(phoneAccounts)
        .set(patch)
        .where(eq(phoneAccounts.worldNumber, existingOwner.worldNumber))
        .returning();

      // Remove unused temporary session row if it has no call history of its own
      const tempCalls = await db
        .select({ id: callLogs.id })
        .from(callLogs)
        .where(
          or(
            eq(callLogs.callerNumber, worldNumber),
            eq(callLogs.calleeNumber, worldNumber)
          )
        )
        .limit(1);

      if (tempCalls.length === 0) {
        await deletePhoneAccount(worldNumber);
      }

      if (reclaimedRows[0]) {
        await relinkContactsForAccount(existingOwner.worldNumber, mobileNumber);
      }

      return {
        ok: true as const,
        reclaimedFrom: worldNumber,
        account: reclaimedRows[0] ?? null,
      };
    }

    await db
      .update(phoneVerifications)
      .set({ verifiedAt: new Date() })
      .where(eq(phoneVerifications.id, record.id));

    const updatedRows = await db
      .update(phoneAccounts)
      .set({
        mobileNumber,
        mobileVerified: true,
      })
      .where(eq(phoneAccounts.worldNumber, worldNumber))
      .returning();

    if (updatedRows[0]) {
      await relinkContactsForAccount(worldNumber, mobileNumber);
    }

    return {
      ok: true as const,
      reclaimedFrom: null as string | null,
      account: updatedRows[0] ?? null,
    };
  } catch (error) {
    console.error('Failed to verify phone code:', error);
    throw new Error('Erreur lors de la vérification du code.', { cause: error });
  }
}

export async function searchVerifiedUserByPhone(
  searcherWorldNumber: string,
  rawQuery: string
) {
  const account = await findPhoneAccountByDialTarget(rawQuery);
  if (!account || account.isSuspended || !account.mobileVerified) {
    return null;
  }
  if (account.worldNumber === searcherWorldNumber) {
    return { self: true as const };
  }

  const searcherAcc = await findPhoneAccountByNumber(searcherWorldNumber);
  const blocked = await isNumberBlocked(
    account.worldNumber,
    searcherWorldNumber,
    searcherAcc?.mobileNumber
  );
  if (blocked) {
    return null;
  }

  const pairRows = await db
    .select()
    .from(friendRequests)
    .where(
      or(
        and(
          eq(friendRequests.requesterNumber, searcherWorldNumber),
          eq(friendRequests.recipientNumber, account.worldNumber)
        ),
        and(
          eq(friendRequests.requesterNumber, account.worldNumber),
          eq(friendRequests.recipientNumber, searcherWorldNumber)
        )
      )
    )
    .limit(1);

  const relation = pairRows[0] ?? null;
  const relationStatus = relation
    ? relation.status === 'accepted'
      ? 'accepted'
      : relation.status === 'pending'
        ? relation.requesterNumber === searcherWorldNumber
          ? 'pending_sent'
          : 'pending_received'
        : 'none'
    : 'none';

  return {
    self: false as const,
    worldNumber: account.worldNumber,
    displayName: account.displayName || null,
    isVerified: account.mobileVerified,
    relationStatus,
    requestId: relation?.id ?? null,
  };
}

export async function sendFriendRequest(
  requesterNumber: string,
  rawTarget: string
) {
  const targetAccount = await findPhoneAccountByDialTarget(rawTarget);
  if (!targetAccount || targetAccount.isSuspended || !targetAccount.mobileVerified) {
    return { ok: false as const, reason: 'not_found' as const };
  }
  if (targetAccount.worldNumber === requesterNumber) {
    return { ok: false as const, reason: 'self' as const };
  }

  const requesterAccount = await findPhoneAccountByNumber(requesterNumber);
  const blocked = await isNumberBlocked(
    targetAccount.worldNumber,
    requesterNumber,
    requesterAccount?.mobileNumber
  );
  if (blocked) {
    return { ok: false as const, reason: 'blocked' as const };
  }

  const existing = await db
    .select()
    .from(friendRequests)
    .where(
      or(
        and(
          eq(friendRequests.requesterNumber, requesterNumber),
          eq(friendRequests.recipientNumber, targetAccount.worldNumber)
        ),
        and(
          eq(friendRequests.requesterNumber, targetAccount.worldNumber),
          eq(friendRequests.recipientNumber, requesterNumber)
        )
      )
    )
    .limit(1);

  const row = existing[0];
  if (row) {
    if (row.status === 'accepted') {
      return { ok: false as const, reason: 'already_friends' as const };
    }
    if (row.status === 'pending') {
      if (row.recipientNumber === requesterNumber) {
        // Mutual request: auto-accept!
        const updated = await db
          .update(friendRequests)
          .set({ status: 'accepted', updatedAt: new Date() })
          .where(eq(friendRequests.id, row.id))
          .returning();
        return {
          ok: true as const,
          autoAccepted: true,
          request: updated[0],
          targetWorldNumber: targetAccount.worldNumber,
        };
      }
      return { ok: false as const, reason: 'already_pending' as const };
    }
    const reopened = await db
      .update(friendRequests)
      .set({
        requesterNumber,
        recipientNumber: targetAccount.worldNumber,
        status: 'pending',
        updatedAt: new Date(),
      })
      .where(eq(friendRequests.id, row.id))
      .returning();
    return {
      ok: true as const,
      autoAccepted: false,
      request: reopened[0],
      targetWorldNumber: targetAccount.worldNumber,
    };
  }

  const inserted = await db
    .insert(friendRequests)
    .values({
      requesterNumber,
      recipientNumber: targetAccount.worldNumber,
      status: 'pending',
    })
    .returning();

  return {
    ok: true as const,
    autoAccepted: false,
    request: inserted[0],
    targetWorldNumber: targetAccount.worldNumber,
  };
}

export async function respondToFriendRequest(
  ownerNumber: string,
  requestId: number,
  action: 'accept' | 'reject'
) {
  const rows = await db
    .select()
    .from(friendRequests)
    .where(
      and(
        eq(friendRequests.id, requestId),
        eq(friendRequests.recipientNumber, ownerNumber),
        eq(friendRequests.status, 'pending')
      )
    )
    .limit(1);

  const reqRow = rows[0];
  if (!reqRow) return null;

  const newStatus = action === 'accept' ? 'accepted' : 'rejected';
  const updated = await db
    .update(friendRequests)
    .set({ status: newStatus, updatedAt: new Date() })
    .where(eq(friendRequests.id, requestId))
    .returning();

  if (action === 'accept') {
    const requesterAcc = await findPhoneAccountByNumber(reqRow.requesterNumber);
    const ownerAcc = await findPhoneAccountByNumber(ownerNumber);
    if (requesterAcc) {
      await upsertContactForOwner(ownerNumber, {
        name:
          requesterAcc.displayName ||
          requesterAcc.mobileNumber ||
          requesterAcc.worldNumber,
        number: requesterAcc.mobileNumber || requesterAcc.worldNumber,
        isFavorite: false,
      });
    }
    if (ownerAcc) {
      await upsertContactForOwner(reqRow.requesterNumber, {
        name: ownerAcc.displayName || ownerAcc.mobileNumber || ownerAcc.worldNumber,
        number: ownerAcc.mobileNumber || ownerAcc.worldNumber,
        isFavorite: false,
      });
    }
  }

  return updated[0] ?? null;
}

export async function removeFriend(ownerNumber: string, peerWorldNumber: string) {
  await db
    .delete(friendRequests)
    .where(
      or(
        and(
          eq(friendRequests.requesterNumber, ownerNumber),
          eq(friendRequests.recipientNumber, peerWorldNumber)
        ),
        and(
          eq(friendRequests.requesterNumber, peerWorldNumber),
          eq(friendRequests.recipientNumber, ownerNumber)
        )
      )
    );
}

export async function getFriendsAndRequests(
  ownerNumber: string,
  onlineWorldNumbers: Set<string>
) {
  const rows = await db
    .select()
    .from(friendRequests)
    .where(
      or(
        eq(friendRequests.requesterNumber, ownerNumber),
        eq(friendRequests.recipientNumber, ownerNumber)
      )
    )
    .orderBy(desc(friendRequests.updatedAt));

  const peerWorlds = Array.from(
    new Set(
      rows.map((r) =>
        r.requesterNumber === ownerNumber ? r.recipientNumber : r.requesterNumber
      )
    )
  );

  const accountMap = new Map<
    string,
    {
      worldNumber: string;
      mobileNumber: string | null;
      displayName: string | null;
      mobileVerified: boolean;
      shareStatus: boolean;
      isSuspended: boolean;
    }
  >();

  if (peerWorlds.length > 0) {
    const accounts = await db
      .select({
        worldNumber: phoneAccounts.worldNumber,
        mobileNumber: phoneAccounts.mobileNumber,
        displayName: phoneAccounts.displayName,
        mobileVerified: phoneAccounts.mobileVerified,
        shareStatus: phoneAccounts.shareStatus,
        isSuspended: phoneAccounts.isSuspended,
      })
      .from(phoneAccounts)
      .where(inArray(phoneAccounts.worldNumber, peerWorlds));
    for (const acc of accounts) {
      accountMap.set(acc.worldNumber, acc);
    }
  }

  const friends: Array<{
    requestId: number;
    worldNumber: string;
    mobileNumber: string | null;
    displayName: string | null;
    isVerified: boolean;
    shareStatus: boolean;
    isOnline: boolean;
  }> = [];

  const pendingIncoming: Array<{
    requestId: number;
    worldNumber: string;
    mobileNumber: string | null;
    displayName: string | null;
    isVerified: boolean;
    createdAt: string;
  }> = [];

  const pendingOutgoing: Array<{
    requestId: number;
    worldNumber: string;
    displayName: string | null;
    createdAt: string;
  }> = [];

  for (const r of rows) {
    const peerWorld =
      r.requesterNumber === ownerNumber ? r.recipientNumber : r.requesterNumber;
    const acc = accountMap.get(peerWorld);
    if (!acc || acc.isSuspended) continue;

    if (r.status === 'accepted') {
      friends.push({
        requestId: r.id,
        worldNumber: acc.worldNumber,
        mobileNumber: acc.mobileNumber,
        displayName: acc.displayName,
        isVerified: acc.mobileVerified,
        shareStatus: acc.shareStatus,
        isOnline: acc.shareStatus && onlineWorldNumbers.has(acc.worldNumber),
      });
    } else if (r.status === 'pending') {
      if (r.recipientNumber === ownerNumber) {
        pendingIncoming.push({
          requestId: r.id,
          worldNumber: acc.worldNumber,
          mobileNumber: acc.mobileNumber,
          displayName: acc.displayName,
          isVerified: acc.mobileVerified,
          createdAt: r.createdAt.toISOString(),
        });
      } else {
        pendingOutgoing.push({
          requestId: r.id,
          worldNumber: acc.worldNumber,
          displayName: acc.displayName,
          createdAt: r.createdAt.toISOString(),
        });
      }
    }
  }

  return { friends, pendingIncoming, pendingOutgoing };
}

export async function createAbuseReport(params: {
  reporterNumber: string;
  reportedNumber: string;
  reason: string;
  details?: string;
}) {
  const rows = await db
    .insert(abuseReports)
    .values({
      reporterNumber: params.reporterNumber,
      reportedNumber: params.reportedNumber,
      reason: params.reason.trim().slice(0, 80),
      details: params.details ? params.details.trim().slice(0, 500) : null,
    })
    .returning();
  return rows[0];
}

export async function getAdminAbuseReports(limitCount = 100) {
  return db
    .select()
    .from(abuseReports)
    .orderBy(desc(abuseReports.createdAt))
    .limit(limitCount);
}

export async function applyReferralForAccount(
  worldNumber: string,
  rawParrainTarget: string,
  fallbackName?: string
) {
  try {
    const parrainAcc = await findPhoneAccountByDialTarget(rawParrainTarget);
    if (!parrainAcc || parrainAcc.isSuspended) {
      return { ok: false as const, reason: 'not_found' as const };
    }
    if (parrainAcc.worldNumber === worldNumber) {
      return { ok: false as const, reason: 'self' as const };
    }

    const myAcc = await findPhoneAccountByNumber(worldNumber);
    if (!myAcc) {
      return { ok: false as const, reason: 'account_missing' as const };
    }

    let parrainSet = false;
    if (!myAcc.referredBy) {
      await db
        .update(phoneAccounts)
        .set({ referredBy: parrainAcc.worldNumber })
        .where(eq(phoneAccounts.worldNumber, worldNumber));
      parrainSet = true;
    }

    const contactNumber = parrainAcc.mobileNumber || parrainAcc.worldNumber;
    const contactName = (
      parrainAcc.displayName ||
      fallbackName?.trim() ||
      parrainAcc.mobileNumber ||
      parrainAcc.worldNumber
    ).slice(0, 60);

    const savedContact = await upsertContactForOwner(worldNumber, {
      name: contactName,
      number: contactNumber,
      isFavorite: false,
    });

    return {
      ok: true as const,
      parrainSet,
      parrain: {
        worldNumber: parrainAcc.worldNumber,
        mobileNumber: parrainAcc.mobileNumber ?? null,
        displayName: parrainAcc.displayName ?? (fallbackName?.trim() || null),
      },
      contact: savedContact,
    };
  } catch (error) {
    console.error('Failed to apply referral:', error);
    throw new Error('Impossible d’appliquer le parrainage.', { cause: error });
  }
}

export async function getReferralInfoForAccount(worldNumber: string) {
  try {
    const account = await findPhoneAccountByNumber(worldNumber);
    if (!account) {
      return {
        parrain: null,
        referralsCount: 0,
        referrals: [] as Array<{
          worldNumber: string;
          mobileNumber: string | null;
          displayName: string | null;
          createdAt: string;
        }>,
      };
    }

    let parrain: {
      worldNumber: string;
      mobileNumber: string | null;
      displayName: string | null;
    } | null = null;

    if (account.referredBy) {
      const pAcc = await findPhoneAccountByNumber(account.referredBy);
      if (pAcc && !pAcc.isSuspended) {
        parrain = {
          worldNumber: pAcc.worldNumber,
          mobileNumber: pAcc.mobileNumber ?? null,
          displayName: pAcc.displayName ?? null,
        };
      }
    }

    const filleulRows = await db
      .select({
        worldNumber: phoneAccounts.worldNumber,
        mobileNumber: phoneAccounts.mobileNumber,
        displayName: phoneAccounts.displayName,
        createdAt: phoneAccounts.createdAt,
      })
      .from(phoneAccounts)
      .where(
        and(
          eq(phoneAccounts.referredBy, worldNumber),
          eq(phoneAccounts.isSuspended, false)
        )
      )
      .orderBy(desc(phoneAccounts.createdAt))
      .limit(50);

    return {
      parrain,
      referralsCount: filleulRows.length,
      referrals: filleulRows.map((f) => ({
        worldNumber: f.worldNumber,
        mobileNumber: f.mobileNumber ?? null,
        displayName: f.displayName ?? null,
        createdAt: f.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    console.error('Failed to load referral info:', error);
    return { parrain: null, referralsCount: 0, referrals: [] };
  }
}

export async function resetAllPhoneDataToZero() {
  try {
    await db.execute(
      sql`TRUNCATE TABLE abuse_reports, blocked_numbers, call_logs, contacts, friend_requests, phone_verifications, phone_accounts RESTART IDENTITY CASCADE`
    );
  } catch (error) {
    console.error('Failed to reset database to zero:', error);
    throw new Error('Impossible de réinitialiser la base.', { cause: error });
  }
}

