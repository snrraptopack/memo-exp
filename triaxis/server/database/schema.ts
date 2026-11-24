import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';
import type { PaymentStatus } from '../../src/members/membership';
import type { SignalCardData } from '../../src/signals/signal-card';
import type { SignalAvailability } from '../../src/signals/availability';
import type { ExchangeId } from '../../src/members/exchanges/exchanges';

// Better Auth owns this table and its migrations. These are the columns Triaxis reads.
export const users = sqliteTable('user', {
  id: text().primaryKey(),
  name: text(),
  email: text().notNull(),
  emailVerified: integer({ mode: 'boolean' }).notNull(),
  role: text(),
  updatedAt: integer({ mode: 'timestamp_ms' }).notNull(),
});

// Better Auth owns these tables. The operator's owner setup updates an existing credential
// and revokes older sessions in the same transaction as the role change.
export const authAccounts = sqliteTable('account', {
  userId: text().notNull(),
  providerId: text().notNull(),
  password: text(),
  updatedAt: integer({ mode: 'timestamp_ms' }).notNull(),
});

export const authSessions = sqliteTable('session', { userId: text().notNull() });

export const demoExchangeConnections = sqliteTable('demo_exchange_connections', {
  memberId: text('member_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  exchange: text().$type<ExchangeId>().notNull(),
  keySuffix: text('key_suffix').notNull(),
  sealedCredentials: text('sealed_credentials').notNull(),
}, table => [unique().on(table.memberId, table.exchange)]);

export const authVerifications = sqliteTable('verification', {
  identifier: text().notNull(),
  value: text().notNull(),
});

export const analystInvitations = sqliteTable('analyst_invitations', {
  tokenHash: text('token_hash').primaryKey(),
  email: text().notNull(),
  invitedBy: text('invited_by').notNull(),
  issuedAt: text('issued_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at'),
  acceptedAt: text('accepted_at'),
  acceptedBy: text('accepted_by'),
}, table => [index('analyst_invitations_by_email').on(table.email)]);

export const analyses = sqliteTable('analyses', {
  id: integer().primaryKey({ autoIncrement: true }),
  authorId: text('author_id').notNull(),
  revision: integer().notNull(),
  fields: text({ mode: 'json' }).notNull(),
  verdict: text().notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [index('analyses_by_update').on(table.updatedAt)]);

export const publications = sqliteTable('published_signals', {
  id: integer().primaryKey({ autoIncrement: true }),
  workspace: text().notNull(),
  draftRevision: integer('draft_revision').notNull(),
  snapshot: text({ mode: 'json' }).$type<SignalCardData>().notNull(),
  publishedAt: text('published_at').notNull(),
  publishedBy: text('published_by').notNull(),
}, table => [unique().on(table.workspace, table.draftRevision)]);

export const signalAvailability = sqliteTable('signal_availability', {
  publicationId: integer('publication_id').primaryKey().references(() => publications.id),
  availability: text().$type<SignalAvailability>().notNull(),
  updatedAt: text('updated_at').notNull(),
  updatedBy: text('updated_by').notNull(),
}, table => [check('signal_availability_value', sql`${table.availability} in ('active', 'unavailable', 'expired')`)]);

export const payments = sqliteTable('payments', {
  id: integer().primaryKey({ autoIncrement: true }),
  userId: text('user_id').notNull(),
  planId: text('plan_id').notNull(),
  axes: text({ mode: 'json' }).$type<string[]>().notNull(),
  months: integer().notNull(),
  amount: integer().notNull(),
  currency: text().notNull(),
  method: text().notNull(),
  reference: text().notNull(),
  status: text().$type<PaymentStatus>().notNull(),
  createdAt: text('created_at').notNull(),
  decidedBy: text('decided_by'),
  decidedAt: text('decided_at'),
}, table => [
  check('payment_status', sql`${table.status} in ('pending', 'approved', 'rejected')`),
  index('payments_by_user').on(table.userId, table.createdAt),
  index('payments_by_reference').on(table.method, table.reference, table.status),
]);

export const cryptoInvoices = sqliteTable('crypto_invoices', {
  id: text().primaryKey(),
  userId: text('user_id').notNull(),
  planId: text('plan_id').notNull(),
  axes: text({ mode: 'json' }).$type<string[]>().notNull(),
  months: integer().notNull(),
  price: integer().notNull(),
  wallet: text().notNull(),
  amountUnits: integer('amount_units').notNull(),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  status: text({ enum: ['open', 'checking', 'rejected', 'paid'] }).notNull(),
  message: text(),
  hash: text(),
  logIndex: integer('log_index'),
  nextCheckAt: integer('next_check_at'),
  stopCheckingAt: integer('stop_checking_at'),
  paymentId: integer('payment_id').references(() => payments.id),
}, table => [
  unique().on(table.wallet, table.amountUnits),
  unique().on(table.hash, table.logIndex),
  index('crypto_invoices_by_member').on(table.userId, table.createdAt),
  index('crypto_invoices_by_check').on(table.status, table.nextCheckAt),
]);

export const subscriptions = sqliteTable('subscriptions', {
  id: integer().primaryKey({ autoIncrement: true }),
  userId: text('user_id').notNull(),
  axis: text().notNull(),
  startsAt: text('starts_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  source: text().notNull(),
  paymentId: integer('payment_id'),
}, table => [index('subscriptions_by_user').on(table.userId, table.axis, table.expiresAt)]);
