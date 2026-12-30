// Kasa's tables in D1. Each statement is safe to run again, so the store runs them once per
// Worker isolate before its first query. That keeps `npm run dev` and a fresh deploy working
// without a separate migration step.

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    handle TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    about TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL,
    avatar TEXT,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    pair TEXT UNIQUE,
    name TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL,
    avatar TEXT,
    description TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_activity INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS members (
    chat_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    joined_at INTEGER NOT NULL,
    read_at INTEGER NOT NULL DEFAULT 0,
    cleared_at INTEGER NOT NULL DEFAULT 0,
    pinned INTEGER NOT NULL DEFAULT 0,
    muted INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (chat_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS members_by_user ON members (user_id)`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    media TEXT,
    duration REAL NOT NULL DEFAULT 0,
    reply_to TEXT,
    forwarded INTEGER NOT NULL DEFAULT 0,
    reactions TEXT NOT NULL DEFAULT '{}',
    starred_by TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    edited_at INTEGER,
    deleted INTEGER NOT NULL DEFAULT 0,
    meta TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS messages_by_chat ON messages (chat_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    background TEXT NOT NULL DEFAULT '',
    media TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS stories_by_time ON stories (created_at)`,
  `CREATE TABLE IF NOT EXISTS story_views (
    story_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (story_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS story_likes (
    story_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (story_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS games (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    created_by TEXT NOT NULL,
    players TEXT NOT NULL DEFAULT '[]',
    state TEXT NOT NULL DEFAULT '{}',
    winner TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    rematch_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS games_by_chat ON games (chat_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS calls (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    caller_id TEXT NOT NULL,
    callee_id TEXT NOT NULL,
    video INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    offer TEXT,
    answer TEXT,
    created_at INTEGER NOT NULL,
    answered_at INTEGER,
    ended_at INTEGER,
    pinged_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS calls_by_caller ON calls (caller_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS calls_by_callee ON calls (callee_id, created_at)`,
];

/**
 * Changes to tables that already exist. Each runs once per isolate and its failure is ignored, so
 * a database that already has the change (a duplicate column) carries on.
 */
export const UPGRADES = [
  'ALTER TABLE calls ADD COLUMN pinged_at INTEGER',
  'ALTER TABLE messages ADD COLUMN meta TEXT',
  'ALTER TABLE games ADD COLUMN rematch_id TEXT',
];
