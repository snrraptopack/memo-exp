/**
 * The `AuthStore` every SQL store shares: `d1Store`, `sqliteStore` and `postgresStore` only say how
 * to run a statement (`SqlDriver`). The checks that must hold under concurrency (a token used once, a
 * session refused after a password change) are each one statement here, so they hold in all three.
 */
import { normalizeEmail } from '../core/http';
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
import {
  authSchemaStatements,
  quoteColumn,
  validateTablePrefix,
  validateUserColumns,
  type AuthSchemaOptions,
} from './schema';

/** How a database runs a statement. Values are written `?`, whatever the database calls them. */
export interface SqlDriver {
  readonly dialect: 'sqlite' | 'postgres';
  /** Run it, and give its first row, or `null`. */
  first(sql: string, values: readonly unknown[]): Promise<Record<string, unknown> | null>;
  /** Run it for what it does. */
  run(sql: string, values: readonly unknown[]): Promise<void>;
}

/** An `AuthStore` that can make its own tables. */
export interface SqlAuthStore<TUser extends AuthUser = AuthUser> extends AuthStore<TUser> {
  /** Create the auth tables, columns and indexes that are missing. Safe to run on every start. */
  migrate(): Promise<void>;
}

interface UserRow {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  /** `1` and `0` in SQLite. */
  readonly email_verified: number | boolean;
  readonly image: string | null;
  /** Postgres clients give a `Date`. */
  readonly created_at: string | Date;
  readonly password_hash: string | null;
  readonly session_version: number;
  readonly [column: string]: unknown;
}

/** Postgres clients give a `BIGINT` as text, so times are read with `Number`. */
interface SessionRow {
  readonly id: string;
  readonly user_id: string;
  readonly expires_at: number | string;
  readonly session_version: number;
}

interface TokenRow {
  readonly purpose: AuthTokenPurpose;
  readonly token_hash: string;
  readonly email: string;
  readonly user_id: string | null;
  readonly expires_at: number | string;
}

interface OAuthRow {
  readonly provider: string;
  readonly provider_user_id: string;
  readonly user_id: string;
  readonly email: string | null;
}

export function sqlStore<TUser extends AuthUser = AuthUser>(
  driver: SqlDriver,
  options?: AuthSchemaOptions,
): SqlAuthStore<TUser> {
  const prefix = validateTablePrefix(options?.prefix);
  const users = `${prefix}users`;
  const sessions = `${prefix}sessions`;
  const tokens = `${prefix}tokens`;
  const oauth = `${prefix}oauth_accounts`;

  const ownColumns = validateUserColumns(options?.userColumns);
  const userColumns = [
    'id', 'email', 'name', 'email_verified', 'image', 'created_at', 'password_hash', 'session_version',
    ...Object.keys(ownColumns).map((column) => quoteColumn(driver.dialect, column)),
  ].join(', ');

  const first = async <TRow>(sql: string, ...values: unknown[]): Promise<TRow | null> =>
    await driver.first(sql, values) as TRow | null;
  const run = (sql: string, ...values: unknown[]): Promise<void> => driver.run(sql, values);
  const flag = (value: boolean): boolean | number => driver.dialect === 'postgres' ? value : Number(value);

  const storedUser = (row: UserRow | null): AuthStoredUser<TUser> | null => {
    if (row === null) return null;
    const user: Record<string, unknown> = {
      id: row.id,
      email: row.email,
      name: row.name,
      emailVerified: Boolean(row.email_verified),
      ...(row.image !== null ? { image: row.image } : {}),
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    };
    for (const column of Object.keys(ownColumns)) user[column] = row[column];
    return { user: user as unknown as TUser, passwordHash: row.password_hash, sessionVersion: row.session_version };
  };

  /** For a table made before the column was: SQLite can't say `IF NOT EXISTS` here. */
  const addColumn = async (table: string, column: string, definition: string): Promise<void> => {
    if (driver.dialect === 'postgres') {
      await run(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${definition}`);
      return;
    }
    try {
      await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    } catch (error) {
      if (!/duplicate column/i.test(error instanceof Error ? error.message : String(error))) throw error;
    }
  };

  const store: SqlAuthStore<TUser> = {
    async migrate() {
      for (const statement of authSchemaStatements(driver.dialect, options)) await run(statement);
      await addColumn(users, 'session_version', 'INTEGER NOT NULL DEFAULT 0');
      await addColumn(sessions, 'session_version', 'INTEGER NOT NULL DEFAULT 0');
      await addColumn(tokens, 'attempts', 'INTEGER NOT NULL DEFAULT 0');
      for (const [column, definition] of Object.entries(ownColumns)) {
        await addColumn(users, quoteColumn(driver.dialect, column), definition);
      }
    },

    async getUserById(id) {
      return storedUser(await first<UserRow>(`SELECT ${userColumns} FROM ${users} WHERE id = ?`, id));
    },

    async getUserByEmail(email) {
      return storedUser(await first<UserRow>(`SELECT ${userColumns} FROM ${users} WHERE email = ?`, normalizeEmail(email)));
    },

    async createUser(input: CreateUserInput) {
      const email = normalizeEmail(input.email);
      const created = storedUser(await first<UserRow>(
        `INSERT INTO ${users} (id, email, name, email_verified, image, created_at, password_hash, session_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0)
         RETURNING ${userColumns}`,
        input.id, email, input.name, flag(input.emailVerified), input.image ?? null, input.createdAt, input.passwordHash,
      ));
      if (created === null) throw new Error(`Failed to create user '${email}'.`);
      return created;
    },

    async updateUser(id: string, patch: UpdateUserInput) {
      const sets: string[] = [];
      const values: unknown[] = [];
      const set = (column: string, value: unknown) => {
        sets.push(`${column} = ?`);
        values.push(value);
      };

      if (patch.name !== undefined) set('name', patch.name);
      if (patch.emailVerified !== undefined) set('email_verified', flag(patch.emailVerified));
      if (patch.image !== undefined) set('image', patch.image);
      if (patch.passwordHash !== undefined) {
        set('password_hash', patch.passwordHash);
        // In the same statement, so a sign-in that checked the old password can't get a session after.
        sets.push('session_version = session_version + 1');
      }
      if (sets.length === 0) return store.getUserById(id);

      const unverified = patch.onlyIfUnverified ? ' AND email_verified = ?' : '';
      return storedUser(await first<UserRow>(
        `UPDATE ${users} SET ${sets.join(', ')} WHERE id = ?${unverified} RETURNING ${userColumns}`,
        ...values, id, ...(patch.onlyIfUnverified ? [flag(false)] : []),
      ));
    },

    async createSession(session: AuthSessionRecord) {
      if (session.sessionVersion === undefined) {
        await run(
          `INSERT INTO ${sessions} (id, user_id, expires_at, session_version)
           VALUES (?, ?, ?, COALESCE((SELECT session_version FROM ${users} WHERE id = ?), 0))`,
          session.id, session.userId, session.expiresAt, session.userId,
        );
        return true;
      }
      // The check and the insert are one statement. Postgres takes a value it selects for text.
      const created = await first(
        `INSERT INTO ${sessions} (id, user_id, expires_at, session_version)
         SELECT ?, id, CAST(? AS BIGINT), session_version FROM ${users} WHERE id = ? AND session_version = ?
         RETURNING id`,
        session.id, session.expiresAt, session.userId, session.sessionVersion,
      );
      return created !== null;
    },

    async getSession(id: string) {
      const row = await first<SessionRow>(
        `SELECT id, user_id, expires_at, session_version FROM ${sessions} WHERE id = ?`, id,
      );
      if (row === null) return null;
      const expiresAt = Number(row.expires_at);
      if (expiresAt <= Date.now()) {
        await store.deleteSession(id);
        return null;
      }
      return { id: row.id, userId: row.user_id, expiresAt, sessionVersion: row.session_version };
    },

    async deleteSession(id: string) {
      await run(`DELETE FROM ${sessions} WHERE id = ?`, id);
    },

    async deleteUserSessions(userId: string, options?: { readonly beforeVersion?: number }) {
      if (options?.beforeVersion !== undefined) {
        await run(`DELETE FROM ${sessions} WHERE user_id = ? AND session_version < ?`, userId, options.beforeVersion);
        return;
      }
      await run(`UPDATE ${users} SET session_version = session_version + 1 WHERE id = ?`, userId);
      await run(`DELETE FROM ${sessions} WHERE user_id = ?`, userId);
    },

    async createToken(token: AuthTokenRecord) {
      await run(
        `INSERT INTO ${tokens} (purpose, token_hash, email, user_id, expires_at) VALUES (?, ?, ?, ?, ?)`,
        token.purpose, token.tokenHash, normalizeEmail(token.email), token.userId ?? null, token.expiresAt,
      );
    },

    async consumeToken(purpose: AuthTokenPurpose, tokenHash: string) {
      const row = await first<TokenRow>(
        `DELETE FROM ${tokens} WHERE purpose = ? AND token_hash = ?
         RETURNING purpose, token_hash, email, user_id, expires_at`,
        purpose, tokenHash,
      );
      if (row === null || Number(row.expires_at) <= Date.now()) return null;
      return {
        purpose: row.purpose,
        tokenHash: row.token_hash,
        email: row.email,
        ...(row.user_id !== null ? { userId: row.user_id } : {}),
        expiresAt: Number(row.expires_at),
      };
    },

    async deleteTokens(purpose: AuthTokenPurpose, email: string) {
      await run(`DELETE FROM ${tokens} WHERE purpose = ? AND email = ?`, purpose, normalizeEmail(email));
    },

    // One statement, which locks the row: of many at once, each gets a number of its own. Its key is
    // also its `email`, which `deleteTokens` goes by.
    async countAttempt(key: string, expiresAt: number) {
      const now = Date.now();
      const row = await first<{ attempts: number; expires_at: number | string }>(
        `INSERT INTO ${tokens} (purpose, token_hash, email, expires_at, attempts) VALUES ('attempt', ?, ?, ?, 1)
         ON CONFLICT (purpose, token_hash) DO UPDATE SET
           attempts = CASE WHEN ${tokens}.expires_at <= ? THEN 1 ELSE ${tokens}.attempts + 1 END,
           expires_at = CASE WHEN ${tokens}.expires_at <= ? THEN excluded.expires_at ELSE ${tokens}.expires_at END
         RETURNING attempts, expires_at`,
        key, normalizeEmail(key), expiresAt, now, now,
      );
      if (row === null) throw new Error('Failed to count an attempt.');
      return { count: Number(row.attempts), expiresAt: Number(row.expires_at) };
    },

    async deleteExpired() {
      const now = Date.now();
      await run(`DELETE FROM ${tokens} WHERE expires_at <= ?`, now);
      await run(`DELETE FROM ${sessions} WHERE expires_at <= ?`, now);
    },

    async getOAuthAccount(provider: string, providerUserId: string) {
      const row = await first<OAuthRow>(
        `SELECT provider, provider_user_id, user_id, email FROM ${oauth} WHERE provider = ? AND provider_user_id = ?`,
        provider, providerUserId,
      );
      if (row === null) return null;
      return { provider: row.provider, providerUserId: row.provider_user_id, userId: row.user_id, email: row.email };
    },

    async linkOAuthAccount(account: AuthOAuthAccount) {
      await run(
        `INSERT INTO ${oauth} (provider, provider_user_id, user_id, email) VALUES (?, ?, ?, ?)
         ON CONFLICT (provider, provider_user_id) DO UPDATE SET user_id = excluded.user_id, email = excluded.email`,
        account.provider, account.providerUserId, account.userId, account.email ?? null,
      );
    },
  };
  return store;
}
