/**
 * Client-side `$fetch` entry helpers emitted for component sources.
 *
 * Kept separate from `transparent-module.ts` so components using ordinary local
 * `$fetch` do not pull in module-scope source registry machinery.
 */
import { getActiveDataRuntime } from './active-runtime';
import { installActiveDataRestoration } from './active-restoration';
import type { FetchOptions, ResolvedValue } from './types';

/** Compiler-proved requests without body inputs share the same fetch engine. */
export function createBodylessSource<T>(
  target: string | URL | null,
  options?: FetchOptions,
): ResolvedValue<T> {
  installActiveDataRestoration();
  return createClientSource(target, options);
}

/** Host-proved client delivery omits transfer setup on the same request engine. */
export function createClientSource<T>(
  target: string | URL | null,
  options?: FetchOptions,
): ResolvedValue<T> {
  return getActiveDataRuntime().$fetch(
    target,
    options,
  ) as unknown as ResolvedValue<T>;
}
