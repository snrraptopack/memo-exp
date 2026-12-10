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
 * Minimal structural subset of Cloudflare Workers `KVNamespace` so `@auwla/auth`
 * works on Cloudflare Workers without requiring `@cloudflare/workers-types`.
 */
export interface KVNamespaceLike {
  get(key: string, type?: 'text'): Promise<string | null>;
  put(key: string, value: string, options?: { expiration?: number; expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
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

export interface KVStoreOptions {
  /** Key prefix inside the KV namespace. Default `'auwla:auth:'`. */
  readonly prefix?: string;
}

/**
 * Cloudflare Workers KV `AuthStore` adapter.
 * Uses KV TTLs for sessions and one-time tokens, plus a per-user session index so
 * `deleteUserSessions(userId)` revokes every active session on password reset.
 */
export function kvStore<TUser extends AuthUser = AuthUser>(
  kv: KVNamespaceLike,
  options?: KVStoreOptions,
): AuthStore<TUser> {
  const prefix = options?.prefix ?? 'auwla:auth:';
  const userKey = (id: string): string => `${prefix}u:${id}`;
  const emailKey = (email: string): string => `${prefix}e:${normalizeEmail(email)}`;
  const sessionKey = (id: string): string => `${prefix}s:${id}`;
  const userSessionsKey = (userId: string): string => `${prefix}us:${userId}`;
  const tokenKey = (purpose: AuthTokenPurpose, hash: string): string => `${prefix}t:${purpose}:${hash}`;
  const oauthKey = (provider: string, providerUserId: string): string => `${prefix}o:${provider}:${providerUserId}`;

  async function readJson<T>(key: string): Promise<T | null> {
    const raw = await kv.get(key, 'text');
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  function ttlSeconds(expiresAtMs: number): number {
    // Cloudflare KV enforces a minimum expirationTtl of 60 seconds.
    return Math.max(60, Math.ceil((expiresAtMs - Date.now()) / 1000));
  }

  return {
    async getUserById(id) {
      return readJson<AuthStoredUser<TUser>>(userKey(id));
    },

    async getUserByEmail(email) {
      const id = await kv.get(emailKey(email), 'text');
      if (!id) return null;
      return readJson<AuthStoredUser<TUser>>(userKey(id));
    },

    async createUser(input: CreateUserInput) {
      const email = normalizeEmail(input.email);
      const existingId = await kv.get(emailKey(email), 'text');
      if (existingId) {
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
      await Promise.all([
        kv.put(userKey(user.id), JSON.stringify(stored)),
        kv.put(emailKey(email), user.id),
      ]);
      return stored;
    },

    async updateUser(id: string, patch: UpdateUserInput) {
      const existing = await readJson<AuthStoredUser<TUser>>(userKey(id));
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
      await kv.put(userKey(id), JSON.stringify(updated));
      return updated;
    },

    async createSession(session) {
      const now = Date.now();
      const ttl = ttlSeconds(session.expiresAt);
      const existing = (await readJson<Array<{ id: string; expiresAt: number }>>(userSessionsKey(session.userId))) ?? [];
      const active = existing.filter((entry) => entry.id !== session.id && entry.expiresAt > now);
      active.push({ id: session.id, expiresAt: session.expiresAt });
      await Promise.all([
        kv.put(sessionKey(session.id), JSON.stringify(session), { expirationTtl: ttl }),
        kv.put(userSessionsKey(session.userId), JSON.stringify(active)),
      ]);
    },

    async getSession(id) {
      const record = await readJson<AuthSessionRecord>(sessionKey(id));
      if (!record) return null;
      if (record.expiresAt <= Date.now()) {
        await kv.delete(sessionKey(id));
        return null;
      }
      return record;
    },

    async deleteSession(id) {
      const record = await readJson<AuthSessionRecord>(sessionKey(id));
      await kv.delete(sessionKey(id));
      if (!record) return;
      const now = Date.now();
      const existing = (await readJson<Array<{ id: string; expiresAt: number }>>(userSessionsKey(record.userId))) ?? [];
      const remaining = existing.filter((entry) => entry.id !== id && entry.expiresAt > now);
      if (remaining.length === 0) {
        await kv.delete(userSessionsKey(record.userId));
      } else {
        await kv.put(userSessionsKey(record.userId), JSON.stringify(remaining));
      }
    },

    async deleteUserSessions(userId) {
      const entries = (await readJson<Array<{ id: string; expiresAt: number }>>(userSessionsKey(userId))) ?? [];
      await Promise.all([
        ...entries.map((entry) => kv.delete(sessionKey(entry.id))),
        kv.delete(userSessionsKey(userId)),
      ]);
    },

    async createToken(token) {
      await kv.put(tokenKey(token.purpose, token.tokenHash), JSON.stringify(token), {
        expirationTtl: ttlSeconds(token.expiresAt),
      });
    },

    async consumeToken(purpose, tokenHash) {
      const key = tokenKey(purpose, tokenHash);
      const record = await readJson<AuthTokenRecord>(key);
      if (!record) return null;
      await kv.delete(key);
      if (record.expiresAt <= Date.now()) return null;
      return record;
    },

    async getOAuthAccount(provider, providerUserId) {
      return readJson<AuthOAuthAccount>(oauthKey(provider, providerUserId));
    },

    async linkOAuthAccount(account) {
      await kv.put(oauthKey(account.provider, account.providerUserId), JSON.stringify(account));
    },
  };
}
