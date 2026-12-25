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
        sessionVersion: 0,
      };
      usersById.set(user.id, stored);
      userIdByEmail.set(email, user.id);
      return stored;
    },

    async updateUser(id: string, patch: UpdateUserInput) {
      const existing = usersById.get(id);
      if (!existing) return null;
      if (patch.onlyIfUnverified && existing.user.emailVerified) {
        return null;
      }
      const updatedUser = {
        ...existing.user,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.emailVerified !== undefined ? { emailVerified: patch.emailVerified } : {}),
        ...(patch.image !== undefined ? { image: patch.image } : {}),
      } as TUser;
      const nextVersion = patch.passwordHash !== undefined
        ? (existing.sessionVersion ?? 0) + 1
        : (existing.sessionVersion ?? 0);
      const updated: AuthStoredUser<TUser> = {
        user: updatedUser,
        passwordHash: patch.passwordHash !== undefined ? patch.passwordHash : existing.passwordHash,
        sessionVersion: nextVersion,
      };
      usersById.set(id, updated);
      return updated;
    },

    async createSession(session) {
      const existingUser = usersById.get(session.userId);
      const currentVersion = existingUser?.sessionVersion ?? 0;
      if (session.sessionVersion !== undefined && session.sessionVersion !== currentVersion) {
        return false;
      }
      sessions.set(session.id, {
        ...session,
        sessionVersion: session.sessionVersion ?? currentVersion,
      });
      return true;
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

    async deleteUserSessions(userId, options) {
      const beforeVersion = options?.beforeVersion;
      if (beforeVersion !== undefined) {
        for (const [id, session] of sessions) {
          if (session.userId === userId && (session.sessionVersion ?? 0) < beforeVersion) {
            sessions.delete(id);
          }
        }
        return;
      }
      const existingUser = usersById.get(userId);
      if (existingUser) {
        usersById.set(userId, {
          ...existingUser,
          sessionVersion: (existingUser.sessionVersion ?? 0) + 1,
        });
      }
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

    async deleteTokens(purpose, email) {
      const address = normalizeEmail(email);
      for (const [key, token] of tokens) {
        if (token.purpose === purpose && normalizeEmail(token.email) === address) tokens.delete(key);
      }
    },

    async countTokens(purpose, email) {
      const address = normalizeEmail(email);
      const now = Date.now();
      let count = 0;
      let nextExpiresAt = Infinity;
      for (const token of tokens.values()) {
        if (token.purpose !== purpose || token.expiresAt <= now || normalizeEmail(token.email) !== address) continue;
        count++;
        nextExpiresAt = Math.min(nextExpiresAt, token.expiresAt);
      }
      return { count, nextExpiresAt: count === 0 ? 0 : nextExpiresAt };
    },

    async deleteExpired() {
      const now = Date.now();
      for (const [key, token] of tokens) if (token.expiresAt <= now) tokens.delete(key);
      for (const [id, session] of sessions) if (session.expiresAt <= now) sessions.delete(id);
    },

    async getOAuthAccount(provider, providerUserId) {
      return oauthAccounts.get(oauthKey(provider, providerUserId)) ?? null;
    },

    async linkOAuthAccount(account) {
      oauthAccounts.set(oauthKey(account.provider, account.providerUserId), account);
    },
  };
}
