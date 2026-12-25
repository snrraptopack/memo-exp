/**
 * How often something may be tried: passwords for one account, emails to one address.
 *
 * An attempt is kept as a token (`purpose: 'attempt'`) that expires when it stops counting, so every
 * instance of the app that shares the store shares the count, and no store needs another table.
 */
import type { ErrorResponse } from '@auwla/server';
import type { AuthErrorBody, AuthLimit, AuthLimits, AuthStore } from '../types';
import { randomToken, sha256Hex } from './crypto';
import { authError } from './http';

const DEFAULT_LIMITS = {
  /** Wrong passwords. */
  signIn: { max: 10, window: 15 * 60 },
  /** Emails of one kind to one address. */
  email: { max: 5, window: 60 * 60 },
} as const satisfies Record<keyof AuthLimits, AuthLimit>;

/** The part of a store that counts attempts. */
export type AttemptStore = Pick<AuthStore, 'createToken' | 'consumeToken' | 'deleteExpired'>
  & Required<Pick<AuthStore, 'countTokens' | 'deleteTokens'>>;

export function limitOf(limits: AuthLimits | false | undefined, kind: keyof AuthLimits): AuthLimit | undefined {
  if (limits === false) return undefined;
  const limit = limits?.[kind] ?? DEFAULT_LIMITS[kind];
  return limit === false ? undefined : limit;
}

/** `store`, when it can count, or else `fallback`, which counts for this process alone. */
export function attemptStore(store: AuthStore, fallback: AttemptStore): AttemptStore {
  return store.countTokens !== undefined && store.deleteTokens !== undefined ? store as AttemptStore : fallback;
}

/**
 * Counts an attempt at `key`: `undefined` when it may go on, or the 429 that answers it.
 *
 * It is counted before it is looked at. Checking the count first would let a hundred attempts made
 * at once all see that there is room.
 */
export async function countAttempt(
  store: AttemptStore,
  key: string,
  limit: AuthLimit | undefined,
): Promise<ErrorResponse<AuthErrorBody> | undefined> {
  if (limit === undefined) return undefined;
  const now = Date.now();
  // A client chooses the key, so its length is whatever was sent.
  const email = await sha256Hex(key);
  const tokenHash = randomToken(16);
  await store.createToken({ purpose: 'attempt', tokenHash, email, expiresAt: now + limit.window * 1000 });
  const { count, nextExpiresAt } = await store.countTokens('attempt', email);
  if (count <= limit.max) return undefined;

  // A refused attempt doesn't count: trying on doesn't keep the door shut, or fill the table.
  await store.consumeToken('attempt', tokenHash);
  const seconds = Math.max(1, Math.ceil((nextExpiresAt - now) / 1000));
  const minutes = Math.ceil(seconds / 60);
  return authError(
    `Too many attempts. Try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`,
    429,
    { 'retry-after': String(seconds) },
  );
}

/** The password was right: the wrong ones before it no longer count. */
export async function forgetAttempts(store: AttemptStore, key: string): Promise<void> {
  await store.deleteTokens('attempt', await sha256Hex(key));
}
