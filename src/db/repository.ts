import { and, desc, eq, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  blockedNumbers,
  callLogs,
  phoneAccounts,
  users,
} from './schema.ts';

export function formatWorldNumber(sequenceNum: number): string {
  const letterIndex = (sequenceNum - 100001) % 26;
  const letter = String.fromCharCode(65 + Math.max(0, letterIndex));
  return `${sequenceNum}${letter}`;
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
    return await db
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
  } catch (error) {
    console.error('Database query failed in getCallHistoryForNumber:', error);
    throw new Error('Failed to load call history.', { cause: error });
  }
}

export async function getBlockedNumbersForOwner(ownerNumber: string) {
  try {
    return await db
      .select()
      .from(blockedNumbers)
      .where(eq(blockedNumbers.ownerNumber, ownerNumber))
      .orderBy(desc(blockedNumbers.createdAt));
  } catch (error) {
    console.error('Database query failed in getBlockedNumbersForOwner:', error);
    throw new Error('Failed to load blocked numbers.', { cause: error });
  }
}

export async function isNumberBlocked(
  ownerNumber: string,
  callerNumber: string
): Promise<boolean> {
  try {
    const rows = await db
      .select({ id: blockedNumbers.id })
      .from(blockedNumbers)
      .where(
        and(
          eq(blockedNumbers.ownerNumber, ownerNumber),
          eq(blockedNumbers.blockedNumber, callerNumber)
        )
      )
      .limit(1);
    return rows.length > 0;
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
