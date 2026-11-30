import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('user'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const phoneAccounts = pgTable('phone_accounts', {
  id: serial('id').primaryKey(),
  worldNumber: text('world_number').notNull().unique(),
  sequenceNum: integer('sequence_num').notNull().unique(),
  deviceTokenHash: text('device_token_hash').notNull(),
  recoveryCodeHash: text('recovery_code_hash').notNull(),
  isSuspended: boolean('is_suspended').notNull().default(false),
  isOnline: boolean('is_online').notNull().default(false),
  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const callLogs = pgTable('call_logs', {
  id: serial('id').primaryKey(),
  callerNumber: text('caller_number').notNull(),
  calleeNumber: text('callee_number').notNull(),
  status: text('status').notNull(),
  startedAt: timestamp('started_at').defaultNow().notNull(),
  answeredAt: timestamp('answered_at'),
  endedAt: timestamp('ended_at'),
  durationSeconds: integer('duration_seconds').notNull().default(0),
});

export const blockedNumbers = pgTable(
  'blocked_numbers',
  {
    id: serial('id').primaryKey(),
    ownerNumber: text('owner_number').notNull(),
    blockedNumber: text('blocked_number').notNull(),
    reason: text('reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('blocked_owner_target_idx').on(
      table.ownerNumber,
      table.blockedNumber
    ),
  ]
);
