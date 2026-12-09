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

export const phoneAccounts = pgTable(
  'phone_accounts',
  {
    id: serial('id').primaryKey(),
    worldNumber: text('world_number').notNull().unique(),
    mobileNumber: text('mobile_number'),
    displayName: text('display_name'),
    mobileVerified: boolean('mobile_verified').notNull().default(false),
    shareStatus: boolean('share_status').notNull().default(true),
    fcmToken: text('fcm_token'),
    sequenceNum: integer('sequence_num').notNull().unique(),
    deviceTokenHash: text('device_token_hash').notNull(),
    recoveryCodeHash: text('recovery_code_hash').notNull(),
    isSuspended: boolean('is_suspended').notNull().default(false),
    isOnline: boolean('is_online').notNull().default(false),
    ringtoneEnabled: boolean('ringtone_enabled').notNull().default(true),
    ringtoneStyle: text('ringtone_style').notNull().default('classic'),
    speakerDefault: boolean('speaker_default').notNull().default(false),
    lowDataMode: boolean('low_data_mode').notNull().default(true),
    referredBy: text('referred_by'),
    lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('phone_accounts_mobile_number_idx').on(table.mobileNumber),
  ]
);

export const phoneVerifications = pgTable('phone_verifications', {
  id: serial('id').primaryKey(),
  worldNumber: text('world_number')
    .notNull()
    .references(() => phoneAccounts.worldNumber, { onDelete: 'cascade' }),
  mobileNumber: text('mobile_number').notNull(),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at').notNull(),
  verifiedAt: timestamp('verified_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const friendRequests = pgTable(
  'friend_requests',
  {
    id: serial('id').primaryKey(),
    requesterNumber: text('requester_number')
      .notNull()
      .references(() => phoneAccounts.worldNumber, { onDelete: 'cascade' }),
    recipientNumber: text('recipient_number')
      .notNull()
      .references(() => phoneAccounts.worldNumber, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('friend_requests_pair_idx').on(
      table.requesterNumber,
      table.recipientNumber
    ),
  ]
);

export const contacts = pgTable(
  'contacts',
  {
    id: serial('id').primaryKey(),
    ownerNumber: text('owner_number')
      .notNull()
      .references(() => phoneAccounts.worldNumber, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    phoneNumber: text('phone_number').notNull(),
    linkedWorldNumber: text('linked_world_number').references(
      () => phoneAccounts.worldNumber,
      { onDelete: 'set null' }
    ),
    isFavorite: boolean('is_favorite').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('contacts_owner_phone_idx').on(
      table.ownerNumber,
      table.phoneNumber
    ),
  ]
);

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

export const abuseReports = pgTable('abuse_reports', {
  id: serial('id').primaryKey(),
  reporterNumber: text('reporter_number')
    .notNull()
    .references(() => phoneAccounts.worldNumber, { onDelete: 'cascade' }),
  reportedNumber: text('reported_number').notNull(),
  reason: text('reason').notNull(),
  details: text('details'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
