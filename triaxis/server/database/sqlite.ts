import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/bun-sqlite';

let connection: ReturnType<typeof drizzle> | undefined;

export type TriaxisQueries = Pick<ReturnType<typeof drizzle>, 'select' | 'insert' | 'update'>;

export function triaxisDatabase() {
  if (connection) return connection;

  const path = process.env.TRIAXIS_DESK_DB?.trim() || resolve('.local', 'analyst.sqlite');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });

  const database = new Database(path, { strict: true });
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS demo_exchange_connections (
      member_id TEXT NOT NULL REFERENCES user (id) ON DELETE CASCADE,
      exchange TEXT NOT NULL,
      key_suffix TEXT NOT NULL,
      sealed_credentials TEXT NOT NULL,
      UNIQUE (member_id, exchange)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS analyst_invitations (
      token_hash TEXT PRIMARY KEY NOT NULL,
      email TEXT NOT NULL,
      invited_by TEXT NOT NULL,
      issued_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      accepted_at TEXT,
      accepted_by TEXT
    ) STRICT;

    CREATE INDEX IF NOT EXISTS analyst_invitations_by_email ON analyst_invitations (email);

    -- The single shared draft the desk used before analyses. Nothing reads it now; it stays so
    -- an existing local database keeps its data.
    CREATE TABLE IF NOT EXISTS signal_drafts (
      analyst TEXT PRIMARY KEY,
      revision INTEGER NOT NULL,
      fields TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;

    -- One row per trade idea. The verdict is stored beside the fields so the list can filter
    -- without running the checks again. A posted analysis is one with a published_signals row
    -- whose workspace is 'analysis:<id>'.
    CREATE TABLE IF NOT EXISTS analyses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      author_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      fields TEXT NOT NULL,
      verdict TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;

    CREATE INDEX IF NOT EXISTS analyses_by_update ON analyses (updated_at DESC);

    -- Payment ledger. A confirmed checkout adds the plan's time to each axis it covers.
    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      axes TEXT NOT NULL,
      months INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      currency TEXT NOT NULL,
      method TEXT NOT NULL,
      reference TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
      created_at TEXT NOT NULL,
      decided_by TEXT,
      decided_at TEXT
    ) STRICT;

    CREATE INDEX IF NOT EXISTS payments_by_user ON payments (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS payments_by_reference ON payments (method, reference, status);

    CREATE TABLE IF NOT EXISTS hosted_checkouts (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      axes TEXT NOT NULL,
      months INTEGER NOT NULL,
      price INTEGER NOT NULL,
      sandbox INTEGER NOT NULL CHECK (sandbox IN (0, 1)),
      invoice_id TEXT UNIQUE,
      invoice_url TEXT,
      created_at TEXT NOT NULL,
      provider_payment_id TEXT UNIQUE,
      payment_id INTEGER REFERENCES payments (id)
    ) STRICT;

    CREATE INDEX IF NOT EXISTS hosted_checkouts_by_member ON hosted_checkouts (user_id, created_at DESC);

    -- One stretch of access to one axis. A member holds an axis while any of their rows covers
    -- the present moment. A renewal starts where the current stretch ends, so time is added on
    -- top rather than restarting the clock.
    CREATE TABLE IF NOT EXISTS subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      axis TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      source TEXT NOT NULL,
      payment_id INTEGER
    ) STRICT;

    CREATE INDEX IF NOT EXISTS subscriptions_by_user ON subscriptions (user_id, axis, expires_at);

    CREATE TABLE IF NOT EXISTS published_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace TEXT NOT NULL,
      draft_revision INTEGER NOT NULL,
      snapshot TEXT NOT NULL,
      published_at TEXT NOT NULL,
      published_by TEXT NOT NULL,
      UNIQUE (workspace, draft_revision)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS signal_availability (
      publication_id INTEGER PRIMARY KEY REFERENCES published_signals (id),
      availability TEXT NOT NULL CHECK (availability IN ('active', 'unavailable', 'expired')),
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL
    ) STRICT;
  `);

  connection = drizzle(database);
  return connection;
}
