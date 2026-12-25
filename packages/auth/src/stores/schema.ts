/** Supported SQL dialects for `authSchema()` DDL generation. */
export type AuthSqlDialect = 'sqlite' | 'postgres' | 'mysql';

export interface AuthSchemaOptions {
  /** Table name prefix. Must match `/^[A-Za-z_][A-Za-z0-9_]*$/`. Default `'auwla_auth_'`. */
  readonly prefix?: string;
  /**
   * Columns of your own on the users table, by name, each with its SQL type:
   * `{ role: "TEXT NOT NULL DEFAULT 'member'" }`. They are read onto `session.user`, which your
   * server functions may send to the browser, so keep secrets out. A new account gets their defaults;
   * change them with your own SQL.
   */
  readonly userColumns?: Readonly<Record<string, string>>;
}

const VALID_TABLE_PREFIX = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Lowercase, since Postgres makes an unquoted name lowercase and the field on `user` has the same name. */
const VALID_USER_COLUMN = /^[a-z_][a-z0-9_]*$/;

const BUILT_IN_USER_COLUMNS: ReadonlySet<string> = new Set([
  'id', 'email', 'name', 'email_verified', 'image', 'created_at', 'password_hash', 'session_version',
]);

/** A user column's name in a statement. Quoted, since a good name for one may be SQL's too: `group`, `order`. */
export function quoteColumn(dialect: AuthSqlDialect, column: string): string {
  return dialect === 'mysql' ? `\`${column}\`` : `"${column}"`;
}

/** The app's own user columns, with names that can be quoted as they are. */
export function validateUserColumns(columns: AuthSchemaOptions['userColumns']): Readonly<Record<string, string>> {
  for (const column of Object.keys(columns ?? {})) {
    if (!VALID_USER_COLUMN.test(column)) {
      throw new TypeError(`@auwla/auth: a user column is named in lowercase, like 'role' or 'team_id', got '${column}'`);
    }
    if (BUILT_IN_USER_COLUMNS.has(column)) {
      throw new TypeError(`@auwla/auth: the users table already has '${column}', so it can't be one of userColumns`);
    }
  }
  return columns ?? {};
}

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
  const ownColumns = Object.entries(validateUserColumns(options?.userColumns))
    .map(([column, definition]) => `,\n  ${quoteColumn(dialect, column)} ${definition}`)
    .join('');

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
  session_version INTEGER NOT NULL DEFAULT 0${ownColumns}
)`,
      `CREATE TABLE IF NOT EXISTS ${prefix}sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 0
)`,
      `CREATE INDEX IF NOT EXISTS idx_${prefix}sessions_user_id ON ${prefix}sessions (user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_${prefix}sessions_expires_at ON ${prefix}sessions (expires_at)`,
      `CREATE TABLE IF NOT EXISTS ${prefix}tokens (
  purpose TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  email TEXT NOT NULL,
  user_id TEXT,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (purpose, token_hash)
)`,
      `CREATE INDEX IF NOT EXISTS idx_${prefix}tokens_email ON ${prefix}tokens (purpose, email)`,
      `CREATE INDEX IF NOT EXISTS idx_${prefix}tokens_expires_at ON ${prefix}tokens (expires_at)`,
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
  session_version INTEGER NOT NULL DEFAULT 0${ownColumns}
)`,
      `CREATE TABLE IF NOT EXISTS ${prefix}sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES ${prefix}users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 0
)`,
      `CREATE INDEX IF NOT EXISTS idx_${prefix}sessions_user_id ON ${prefix}sessions (user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_${prefix}sessions_expires_at ON ${prefix}sessions (expires_at)`,
      `CREATE TABLE IF NOT EXISTS ${prefix}tokens (
  purpose TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  email TEXT NOT NULL,
  user_id TEXT,
  expires_at BIGINT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (purpose, token_hash)
)`,
      `CREATE INDEX IF NOT EXISTS idx_${prefix}tokens_email ON ${prefix}tokens (purpose, email)`,
      `CREATE INDEX IF NOT EXISTS idx_${prefix}tokens_expires_at ON ${prefix}tokens (expires_at)`,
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
  session_version INT NOT NULL DEFAULT 0${ownColumns}
)`,
    `CREATE TABLE IF NOT EXISTS ${prefix}sessions (
  id VARCHAR(128) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  expires_at BIGINT NOT NULL,
  session_version INT NOT NULL DEFAULT 0,
  INDEX idx_${prefix}sessions_user_id (user_id),
  INDEX idx_${prefix}sessions_expires_at (expires_at)
)`,
    `CREATE TABLE IF NOT EXISTS ${prefix}tokens (
  purpose VARCHAR(32) NOT NULL,
  token_hash VARCHAR(128) NOT NULL,
  email VARCHAR(255) NOT NULL,
  user_id VARCHAR(64),
  expires_at BIGINT NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  PRIMARY KEY (purpose, token_hash),
  INDEX idx_${prefix}tokens_email (purpose, email),
  INDEX idx_${prefix}tokens_expires_at (expires_at)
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
