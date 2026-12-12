/**
 * Per-region creation numbering scope (`adoption.ts`), kept separate from the full
 * hydration adoption implementation so browser-only apps never bundle `adoption.ts`.
 */
import type { Creations } from './adoption';
import { getActiveEnvironment } from './kernel';

export interface CreationScope {
  readonly creations: Creations;
  readonly id: string;
}

export function reserveCreationScope(): CreationScope | undefined {
  const creations = getActiveEnvironment().creations;
  return creations === undefined ? undefined : reserveIn(creations);
}

/** The next number of `creations`, for a region (`reserveCreationScope`, a server view's site). */
export function reserveIn(creations: Creations): CreationScope {
  return creations.reserve?.() ?? { creations, id: creations.next() };
}

/**
 * Builds one part of a region (`key`: `b1` for branch 1, `r3` for the row at index 3, `v` for a
 * value) with its creations numbered under the region. Building the same part again restarts its
 * numbers, so the server's last build and the browser's first agree.
 */
export function buildInScope<T>(scope: CreationScope | undefined, key: string, build: () => T): T {
  return scope === undefined ? build() : scope.creations.within(scope.id + key, build);
}
