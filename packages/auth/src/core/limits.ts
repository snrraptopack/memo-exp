/**
 * How often something may be tried: passwords for one account, emails to one address.
 *
 * The count is in the store, so every instance of the app shares it. The SQL stores keep it in the
 * tokens table (`purpose: 'attempt'`), one row for each account or address, which expires.
 */
import type { ErrorResponse } from '@auwla/server';
import type { AuthErrorBody, AuthLimit, AuthLimits, AuthStore } from '../types';
import { sha256Hex } from './crypto';
import { authError } from './http';

const DEFAULT_LIMITS = {
  /** Wrong passwords. */
  signIn: { max: 10, window: 15 * 60 },
  /** Emails of one kind to one address. */
  email: { max: 5, window: 60 * 60 },
} as const satisfies Record<keyof AuthLimits, AuthLimit>;

/** The part of a store that counts attempts. */
export type AttemptStore = Pick<AuthStore, 'deleteExpired'>
  & Required<Pick<AuthStore, 'countAttempt' | 'deleteTokens'>>;

export function limitOf(limits: AuthLimits | false | undefined, kind: keyof AuthLimits): AuthLimit | undefined {
  if (limits === false) return undefined;
  const limit = limits?.[kind] ?? DEFAULT_LIMITS[kind];
  return limit === false ? undefined : limit;
}

/** `store`, when it can count, or else `fallback`, which counts for this process alone. */
export function attemptStore(store: AuthStore, fallback: AttemptStore): AttemptStore {
  return store.countAttempt !== undefined && store.deleteTokens !== undefined ? store as AttemptStore : fallback;
}

/**
 * Counts an attempt at `key`: `undefined` when it may go on, or the 429 that answers it.
 *
 * Counting and reading the count are one step of the store. Of a hundred attempts made at once, each
 * gets a number of its own, and the first `max` go on: not all of them, and not none.
 */
export async function countAttempt(
  store: AttemptStore,
  key: string,
  limit: AuthLimit | undefined,
): Promise<ErrorResponse<AuthErrorBody> | undefined> {
  if (limit === undefined) return undefined;
  const now = Date.now();
  // A client chooses the key, so its length is whatever was sent.
  const { count, expiresAt } = await store.countAttempt(await sha256Hex(key), now + limit.window * 1000);
  if (count <= limit.max) return undefined;

  // Trying on doesn't keep the door shut: the count ends when it would have.
  const seconds = Math.max(1, Math.ceil((expiresAt - now) / 1000));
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
