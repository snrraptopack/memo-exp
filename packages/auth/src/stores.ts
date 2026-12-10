import { normalizeEmail } from './http';
import type {
  AuthOAuthAccount,
  AuthSessionRecord,
  AuthStore,
  AuthStoredUser,
  AuthTokenPurpose,
  AuthTokenRecord,
  AuthUser,
  CreateUserInput,
  UpdateUserInput,
} from './types';

/**
 * Minimal structural subset of a Cloudflare D1 prepared statement so `@auwla/auth`
 * works on Cloudflare Workers without requiring `@cloudflare/workers-types`.
 */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ readonly success?: boolean; readonly meta?: { readonly changes?: number } }>;
}

/**
 * Minimal structural subset of Cloudflare Workers `D1Database`.
 * Any SQLite-backed adapter implementing `.prepare(sql).bind(...).first()/.run()`
 * also satisfies this contract.
 */
export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface D1StoreOptions {
  /** Table name prefix. Must match `/^[A-Za-z_][A-Za-z0-9_]*$/`. Default `'auwla_auth_'`. */
  readonly prefix?: string;
}

/** `AuthStore` backed by Cloudflare D1 / SQLite, with a `migrate()` helper for creating tables. */
export interface D1AuthStore<TUser extends AuthUser = AuthUser> extends AuthStore<TUser> {
  /** Create auth tables and indexes if they do not already exist. */
  migrate(): Promise<void>;
}

const VALID_TABLE_PREFIX = /^[A-Za-z_][A-Za-z0-9_]*$/;

function validateTablePrefix(prefix: string | undefined): string {
  const value = prefix ?? 'auwla_auth_';
  if (!VALID_TABLE_PREFIX.test(value)) {
    throw new TypeError(
      `@auwla/auth: d1Store prefix must match ${VALID_TABLE_PREFIX.source}, got '${value}'`,
    );
  }
  return value;
}

function d1SchemaStatements(prefix: string): readonly string[] {
  return [
    `CREATE TABLE IF NOT EXISTS ${prefix}users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  created_at TEXT NOT NULL,
  password_hash TEXT
)`,
    `CREATE TABLE IF NOT EXISTS ${prefix}sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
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

/**
 * Return the SQL DDL migration script for `d1Store()` so you can check it into your
 * Cloudflare D1 migrations folder (e.g. `migrations/0001_auth.sql`).
 */
export function d1AuthSchema(options?: D1StoreOptions): string {
  const prefix = validateTablePrefix(options?.prefix);
  return `${d1SchemaStatements(prefix).join(';\n\n')};\n`;
}

interface D1UserRow {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  readonly email_verified: number;
  readonly image: string | null;
  readonly created_at: string;
  readonly password_hash: string | null;
}

interface D1SessionRow {
  readonly id: string;
  readonly user_id: string;
  readonly expires_at: number;
}

interface D1TokenRow {
  readonly purpose: AuthTokenPurpose;
  readonly token_hash: string;
  readonly email: string;
  readonly user_id: string | null;
  readonly expires_at: number;
}

interface D1OAuthRow {
  readonly provider: string;
  readonly provider_user_id: string;
  readonly user_id: string;
  readonly email: string | null;
}

function rowToStoredUser<TUser extends AuthUser>(row: D1UserRow): AuthStoredUser<TUser> {
  const user = {
    id: row.id,
    email: row.email,
    name: row.name,
    emailVerified: row.email_verified === 1,
    ...(row.image !== null ? { image: row.image } : {}),
    createdAt: row.created_at,
  } as TUser;
  return {
    user,
    passwordHash: row.password_hash,
  };
}

/**
 * Transactional Cloudflare D1 / SQLite `AuthStore`.
 *
 * Guarantees:
 * - Atomic single-use token consumption via `DELETE ... RETURNING` (concurrent replays fail).
 * - Complete account-wide session revocation via indexed `DELETE FROM sessions WHERE user_id = ?`.
 * - Race-free email uniqueness via SQL `UNIQUE` constraint.
 */
export function d1Store<TUser extends AuthUser = AuthUser>(
  db: D1DatabaseLike,
  options?: D1StoreOptions,
): D1AuthStore<TUser> {
  const prefix = validateTablePrefix(options?.prefix);
  const usersTable = `${prefix}users`;
  const sessionsTable = `${prefix}sessions`;
  const tokensTable = `${prefix}tokens`;
  const oauthTable = `${prefix}oauth_accounts`;

  return {
    async migrate() {
      for (const sql of d1SchemaStatements(prefix)) {
        await db.prepare(sql).run();
      }
    },

    async getUserById(id) {
      const row = await db
        .prepare(
          `SELECT id, email, name, email_verified, image, created_at, password_hash
           FROM ${usersTable} WHERE id = ?`,
        )
        .bind(id)
        .first<D1UserRow>();
      return row ? rowToStoredUser<TUser>(row) : null;
    },

    async getUserByEmail(email) {
      const row = await db
        .prepare(
          `SELECT id, email, name, email_verified, image, created_at, password_hash
           FROM ${usersTable} WHERE email = ?`,
        )
        .bind(normalizeEmail(email))
        .first<D1UserRow>();
      return row ? rowToStoredUser<TUser>(row) : null;
    },

    async createUser(input: CreateUserInput) {
      const email = normalizeEmail(input.email);
      const row = await db
        .prepare(
          `INSERT INTO ${usersTable} (id, email, name, email_verified, image, created_at, password_hash)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           RETURNING id, email, name, email_verified, image, created_at, password_hash`,
        )
        .bind(
          input.id,
          email,
          input.name,
          input.emailVerified ? 1 : 0,
          input.image ?? null,
          input.createdAt,
          input.passwordHash,
        )
        .first<D1UserRow>();
      if (!row) {
        throw new Error(`Failed to create user '${email}'.`);
      }
      return rowToStoredUser<TUser>(row);
    },

    async updateUser(id: string, patch: UpdateUserInput) {
      const sets: string[] = [];
      const values: unknown[] = [];

      if (patch.name !== undefined) {
        sets.push('name = ?');
        values.push(patch.name);
      }
      if (patch.emailVerified !== undefined) {
        sets.push('email_verified = ?');
        values.push(patch.emailVerified ? 1 : 0);
      }
      if (patch.image !== undefined) {
        sets.push('image = ?');
        values.push(patch.image);
      }
      if (patch.passwordHash !== undefined) {
        sets.push('password_hash = ?');
        values.push(patch.passwordHash);
      }

      if (sets.length === 0) {
        return this.getUserById(id);
      }

      values.push(id);
      const row = await db
        .prepare(
          `UPDATE ${usersTable}
           SET ${sets.join(', ')}
           WHERE id = ?
           RETURNING id, email, name, email_verified, image, created_at, password_hash`,
        )
        .bind(...values)
        .first<D1UserRow>();
      return row ? rowToStoredUser<TUser>(row) : null;
    },

    async createSession(session: AuthSessionRecord) {
      await db
        .prepare(
          `INSERT INTO ${sessionsTable} (id, user_id, expires_at) VALUES (?, ?, ?)`,
        )
        .bind(session.id, session.userId, session.expiresAt)
        .run();
    },

    async getSession(id: string) {
      const row = await db
        .prepare(`SELECT id, user_id, expires_at FROM ${sessionsTable} WHERE id = ?`)
        .bind(id)
        .first<D1SessionRow>();
      if (!row) return null;
      if (row.expires_at <= Date.now()) {
        await db.prepare(`DELETE FROM ${sessionsTable} WHERE id = ?`).bind(id).run();
        return null;
      }
      return {
        id: row.id,
        userId: row.user_id,
        expiresAt: row.expires_at,
      };
    },

    async deleteSession(id: string) {
      await db.prepare(`DELETE FROM ${sessionsTable} WHERE id = ?`).bind(id).run();
    },

    async deleteUserSessions(userId: string) {
      await db.prepare(`DELETE FROM ${sessionsTable} WHERE user_id = ?`).bind(userId).run();
    },

    async createToken(token: AuthTokenRecord) {
      await db
        .prepare(
          `INSERT INTO ${tokensTable} (purpose, token_hash, email, user_id, expires_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(
          token.purpose,
          token.tokenHash,
          normalizeEmail(token.email),
          token.userId ?? null,
          token.expiresAt,
        )
        .run();
    },

    async consumeToken(purpose: AuthTokenPurpose, tokenHash: string) {
      const row = await db
        .prepare(
          `DELETE FROM ${tokensTable}
           WHERE purpose = ? AND token_hash = ?
           RETURNING purpose, token_hash, email, user_id, expires_at`,
        )
        .bind(purpose, tokenHash)
        .first<D1TokenRow>();
      if (!row || row.expires_at <= Date.now()) {
        return null;
      }
      return {
        purpose: row.purpose,
        tokenHash: row.token_hash,
        email: row.email,
        ...(row.user_id !== null ? { userId: row.user_id } : {}),
        expiresAt: row.expires_at,
      };
    },

    async getOAuthAccount(provider: string, providerUserId: string) {
      const row = await db
        .prepare(
          `SELECT provider, provider_user_id, user_id, email
           FROM ${oauthTable} WHERE provider = ? AND provider_user_id = ?`,
        )
        .bind(provider, providerUserId)
        .first<D1OAuthRow>();
      if (!row) return null;
      return {
        provider: row.provider,
        providerUserId: row.provider_user_id,
        userId: row.user_id,
        email: row.email,
      };
    },

    async linkOAuthAccount(account: AuthOAuthAccount) {
      await db
        .prepare(
          `INSERT OR REPLACE INTO ${oauthTable} (provider, provider_user_id, user_id, email)
           VALUES (?, ?, ?, ?)`,
        )
        .bind(account.provider, account.providerUserId, account.userId, account.email ?? null)
        .run();
    },
  };
}

/**
 * In-memory `AuthStore` for local development, prototyping, and tests.
 * Data lives in process memory and resets on restart.
 */
export function memoryStore<TUser extends AuthUser = AuthUser>(): AuthStore<TUser> {
  const usersById = new Map<string, AuthStoredUser<TUser>>();
  const userIdByEmail = new Map<string, string>();
  const sessions = new Map<string, AuthSessionRecord>();
  const tokens = new Map<string, AuthTokenRecord>();
  const oauthAccounts = new Map<string, AuthOAuthAccount>();

  const tokenKey = (purpose: AuthTokenPurpose, tokenHash: string): string => `${purpose}:${tokenHash}`;
  const oauthKey = (provider: string, providerUserId: string): string => `${provider}:${providerUserId}`;

  return {
    async getUserById(id) {
      return usersById.get(id) ?? null;
    },

    async getUserByEmail(email) {
      const id = userIdByEmail.get(normalizeEmail(email));
      if (!id) return null;
      return usersById.get(id) ?? null;
    },

    async createUser(input: CreateUserInput) {
      const email = normalizeEmail(input.email);
      if (userIdByEmail.has(email)) {
        throw new Error(`An account with email '${email}' already exists.`);
      }
      const user = {
        id: input.id,
        email,
        name: input.name,
        emailVerified: input.emailVerified,
        ...(input.image !== undefined ? { image: input.image } : {}),
        createdAt: input.createdAt,
      } as TUser;
      const stored: AuthStoredUser<TUser> = {
        user,
        passwordHash: input.passwordHash,
      };
      usersById.set(user.id, stored);
      userIdByEmail.set(email, user.id);
      return stored;
    },

    async updateUser(id: string, patch: UpdateUserInput) {
      const existing = usersById.get(id);
      if (!existing) return null;
      const updatedUser = {
        ...existing.user,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.emailVerified !== undefined ? { emailVerified: patch.emailVerified } : {}),
        ...(patch.image !== undefined ? { image: patch.image } : {}),
      } as TUser;
      const updated: AuthStoredUser<TUser> = {
        user: updatedUser,
        passwordHash: patch.passwordHash !== undefined ? patch.passwordHash : existing.passwordHash,
      };
      usersById.set(id, updated);
      return updated;
    },

    async createSession(session) {
      sessions.set(session.id, session);
    },

    async getSession(id) {
      const record = sessions.get(id);
      if (!record) return null;
      if (record.expiresAt <= Date.now()) {
        sessions.delete(id);
        return null;
      }
      return record;
    },

    async deleteSession(id) {
      sessions.delete(id);
    },

    async deleteUserSessions(userId) {
      for (const [id, session] of sessions) {
        if (session.userId === userId) sessions.delete(id);
      }
    },

    async createToken(token) {
      tokens.set(tokenKey(token.purpose, token.tokenHash), token);
    },

    async consumeToken(purpose, tokenHash) {
      const key = tokenKey(purpose, tokenHash);
      const record = tokens.get(key);
      if (!record) return null;
      tokens.delete(key);
      if (record.expiresAt <= Date.now()) return null;
      return record;
    },

    async getOAuthAccount(provider, providerUserId) {
      return oauthAccounts.get(oauthKey(provider, providerUserId)) ?? null;
    },

    async linkOAuthAccount(account) {
      oauthAccounts.set(oauthKey(account.provider, account.providerUserId), account);
    },
  };
}
