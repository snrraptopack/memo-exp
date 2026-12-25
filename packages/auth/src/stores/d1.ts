import { normalizeEmail } from '../core/http';
import {
  authSchemaStatements,
  d1AuthSchema,
  validateTablePrefix,
  type AuthSchemaOptions,
} from './schema';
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
} from '../types';

export { d1AuthSchema };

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

export type D1StoreOptions = AuthSchemaOptions;

/** `AuthStore` backed by Cloudflare D1 / SQLite, with a `migrate()` helper for creating tables. */
export interface D1AuthStore<TUser extends AuthUser = AuthUser> extends AuthStore<TUser> {
  /** Create auth tables and indexes if they do not already exist. */
  migrate(): Promise<void>;
}

interface D1UserRow {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  readonly email_verified: number;
  readonly image: string | null;
  readonly created_at: string;
  readonly password_hash: string | null;
  readonly session_version: number;
}

interface D1SessionRow {
  readonly id: string;
  readonly user_id: string;
  readonly expires_at: number;
  readonly session_version: number;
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
    sessionVersion: row.session_version,
  };
}

async function ensureD1Column(
  db: D1DatabaseLike,
  table: string,
  column: string,
  definition: string,
): Promise<void> {
  try {
    await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/duplicate column/i.test(message)) return;
    throw err;
  }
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
      for (const sql of authSchemaStatements('sqlite', { prefix })) {
        await db.prepare(sql).run();
      }
      // Idempotently upgrade existing databases created before `session_version` was added.
      await ensureD1Column(db, usersTable, 'session_version', 'INTEGER NOT NULL DEFAULT 0');
      await ensureD1Column(db, sessionsTable, 'session_version', 'INTEGER NOT NULL DEFAULT 0');
    },

    async getUserById(id) {
      const row = await db
        .prepare(
          `SELECT id, email, name, email_verified, image, created_at, password_hash, session_version
           FROM ${usersTable} WHERE id = ?`,
        )
        .bind(id)
        .first<D1UserRow>();
      return row ? rowToStoredUser<TUser>(row) : null;
    },

    async getUserByEmail(email) {
      const row = await db
        .prepare(
          `SELECT id, email, name, email_verified, image, created_at, password_hash, session_version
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
          `INSERT INTO ${usersTable} (id, email, name, email_verified, image, created_at, password_hash, session_version)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0)
           RETURNING id, email, name, email_verified, image, created_at, password_hash, session_version`,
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
        // Atomically bump session_version when credentials change so in-flight sign-ins
        // verified against an old password cannot insert a valid session afterward.
        sets.push('session_version = session_version + 1');
      }

      if (sets.length === 0) {
        return this.getUserById(id);
      }

      values.push(id);
      const whereClause = patch.onlyIfUnverified
        ? 'WHERE id = ? AND email_verified = 0'
        : 'WHERE id = ?';
      const row = await db
        .prepare(
          `UPDATE ${usersTable}
           SET ${sets.join(', ')}
           ${whereClause}
           RETURNING id, email, name, email_verified, image, created_at, password_hash, session_version`,
        )
        .bind(...values)
        .first<D1UserRow>();
      return row ? rowToStoredUser<TUser>(row) : null;
    },

    async createSession(session: AuthSessionRecord) {
      if (session.sessionVersion !== undefined) {
        const result = await db
          .prepare(
            `INSERT INTO ${sessionsTable} (id, user_id, expires_at, session_version)
             SELECT ?, ?, ?, session_version
             FROM ${usersTable}
             WHERE id = ? AND session_version = ?`,
          )
          .bind(
            session.id,
            session.userId,
            session.expiresAt,
            session.userId,
            session.sessionVersion,
          )
          .run();
        return (result.meta?.changes ?? 0) > 0;
      }

      await db
        .prepare(
          `INSERT INTO ${sessionsTable} (id, user_id, expires_at, session_version)
           VALUES (?, ?, ?, COALESCE((SELECT session_version FROM ${usersTable} WHERE id = ?), 0))`,
        )
        .bind(session.id, session.userId, session.expiresAt, session.userId)
        .run();
      return true;
    },

    async getSession(id: string) {
      const row = await db
        .prepare(`SELECT id, user_id, expires_at, session_version FROM ${sessionsTable} WHERE id = ?`)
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
        sessionVersion: row.session_version,
      };
    },

    async deleteSession(id: string) {
      await db.prepare(`DELETE FROM ${sessionsTable} WHERE id = ?`).bind(id).run();
    },

    async deleteUserSessions(userId: string, options?: { readonly beforeVersion?: number }) {
      if (options?.beforeVersion !== undefined) {
        await db
          .prepare(`DELETE FROM ${sessionsTable} WHERE user_id = ? AND session_version < ?`)
          .bind(userId, options.beforeVersion)
          .run();
        return;
      }
      await db
        .prepare(`UPDATE ${usersTable} SET session_version = session_version + 1 WHERE id = ?`)
        .bind(userId)
        .run();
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

    async deleteTokens(purpose: AuthTokenPurpose, email: string) {
      await db
        .prepare(`DELETE FROM ${tokensTable} WHERE purpose = ? AND email = ?`)
        .bind(purpose, normalizeEmail(email))
        .run();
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
