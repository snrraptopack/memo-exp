/** Supported SQL dialects for `authSchema()` DDL generation. */
export type AuthSqlDialect = 'sqlite' | 'postgres' | 'mysql';

export interface AuthSchemaOptions {
  /** Table name prefix. Must match `/^[A-Za-z_][A-Za-z0-9_]*$/`. Default `'auwla_auth_'`. */
  readonly prefix?: string;
}

const VALID_TABLE_PREFIX = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Validate and normalize a SQL table prefix so identifier interpolation is safe. */
export function validateTablePrefix(prefix: string | undefined): string {
  const value = prefix ?? 'auwla_auth_';
  if (!VALID_TABLE_PREFIX.test(value)) {
    throw new TypeError(
      `@auwla/auth: table prefix must match ${VALID_TABLE_PREFIX.source}, got '${value}'`,
    );
  }
  return value;
}

/**
 * Return the ordered DDL statements required to back a custom or built-in `AuthStore`
 * in SQLite (including Cloudflare D1 / Turso), PostgreSQL, or MySQL.
 */
export function authSchemaStatements(
  dialect: AuthSqlDialect,
  options?: AuthSchemaOptions,
): readonly string[] {
  const prefix = validateTablePrefix(options?.prefix);

  if (dialect === 'sqlite') {
    return [
      `CREATE TABLE IF NOT EXISTS ${prefix}users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  created_at TEXT NOT NULL,
  password_hash TEXT,
  session_version INTEGER NOT NULL DEFAULT 0
)`,
      `CREATE TABLE IF NOT EXISTS ${prefix}sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 0
)`,
      `CREATE INDEX IF NOT EXISTS idx_${prefix}sessions_user_id ON ${prefix}sessions (user_id)`,
      `CREATE TABLE IF NOT EXISTS ${prefix}tokens (
  purpose TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  email TEXT NOT NULL,
  user_id TEXT,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (purpose, token_hash)
)`,
      `CREATE TABLE IF NOT EXISTS ${prefix}oauth_accounts (
  provider TEXT NOT NULL,
  provider_user_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT,
  PRIMARY KEY (provider, provider_user_id)
)`,
    ];
  }

  if (dialect === 'postgres') {
    return [
      `CREATE TABLE IF NOT EXISTS ${prefix}users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  image TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  password_hash TEXT,
  session_version INTEGER NOT NULL DEFAULT 0
)`,
      `CREATE TABLE IF NOT EXISTS ${prefix}sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES ${prefix}users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 0
)`,
      `CREATE INDEX IF NOT EXISTS idx_${prefix}sessions_user_id ON ${prefix}sessions (user_id)`,
      `CREATE TABLE IF NOT EXISTS ${prefix}tokens (
  purpose TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  email TEXT NOT NULL,
  user_id TEXT,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (purpose, token_hash)
)`,
      `CREATE TABLE IF NOT EXISTS ${prefix}oauth_accounts (
  provider TEXT NOT NULL,
  provider_user_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES ${prefix}users(id) ON DELETE CASCADE,
  email TEXT,
  PRIMARY KEY (provider, provider_user_id)
)`,
    ];
  }

  return [
    `CREATE TABLE IF NOT EXISTS ${prefix}users (
  id VARCHAR(64) PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  name VARCHAR(255),
  email_verified TINYINT(1) NOT NULL DEFAULT 0,
  image TEXT,
  created_at VARCHAR(64) NOT NULL,
  password_hash TEXT,
  session_version INT NOT NULL DEFAULT 0
)`,
    `CREATE TABLE IF NOT EXISTS ${prefix}sessions (
  id VARCHAR(128) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  expires_at BIGINT NOT NULL,
  session_version INT NOT NULL DEFAULT 0,
  INDEX idx_${prefix}sessions_user_id (user_id)
)`,
    `CREATE TABLE IF NOT EXISTS ${prefix}tokens (
  purpose VARCHAR(32) NOT NULL,
  token_hash VARCHAR(128) NOT NULL,
  email VARCHAR(255) NOT NULL,
  user_id VARCHAR(64),
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (purpose, token_hash)
)`,
    `CREATE TABLE IF NOT EXISTS ${prefix}oauth_accounts (
  provider VARCHAR(64) NOT NULL,
  provider_user_id VARCHAR(255) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  email VARCHAR(255),
  PRIMARY KEY (provider, provider_user_id)
)`,
  ];
}

/**
 * Return the full SQL migration script for `@auwla/auth` tables in `'sqlite'` (D1 / Turso / SQLite),
 * `'postgres'`, or `'mysql'`.
 */
export function authSchema(
  dialect: AuthSqlDialect,
  options?: AuthSchemaOptions,
): string {
  return `${authSchemaStatements(dialect, options).join(';\n\n')};\n`;
}

/** Convenience alias for `authSchema('sqlite', options)` (Cloudflare D1 / SQLite). */
export function d1AuthSchema(options?: AuthSchemaOptions): string {
  return authSchema('sqlite', options);
}
