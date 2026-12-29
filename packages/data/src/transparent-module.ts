/**
 * transparent-module.ts — RFC §16.4: module sources are immutable
 * descriptions, not live requests.
 *
 * Authored module-scope sources:
 *
 *   // session.ts
 *   export const currentUser = $fetch<User>('/api/session');
 *
 * compile to a lazy description plus a stable reference:
 *
 *   export const currentUser = $$data.followModuleSource(
 *     $$data.describeSourceValue('./session.ts#currentUser', () => $fetch('/api/session')));
 *
 * The description never executes at module evaluation. The FIRST read inside
 * an ApplicationRuntime materializes the source into that runtime's private
 * cache — request-local on the server, shared on the client — and every later
 * read in the same runtime reuses the instance. Disposal follows the runtime
 * (extension stores clear with it) and `DataRuntime.clear()` still aborts and
 * empties the underlying store.
 */

import { createBuildScope, getExtensionStore } from '@auwla/runtime';
import { getActiveDataRuntime } from './active-runtime';
import { createBodylessSource, createClientSource } from './client-source';
import { disposeFetchResource, rebindFetchResourceFrom } from './resource';
import { registerModuleSourceAdapter } from './resource-adapters';
import { setSourceOwner } from './source-scope';
import type { FetchResource, ResolvedValue } from './types';
import { registerDataRuntimeDisposer } from './runtime-lifetime';

export { createBodylessSource, createClientSource };

let moduleAdapterInstalled = false;

function ensureModuleAdapter(): void {
  if (moduleAdapterInstalled) return;
  moduleAdapterInstalled = true;
  registerModuleSourceAdapter({
    hasModuleSources,
    isModuleSourceRef,
    resolveModuleSource: ref => resolveModuleSource(ref as ModuleSourceRef),
  });
}

/** Stable lazy handle placed in the authored binding. */
export interface ModuleSourceRef {
  readonly __awModuleSource: true;
  readonly key: string;
}

type SourceFactory = () => unknown;

interface DescribedSource {
  readonly factory: SourceFactory;
  /** Bumped on every describeModuleSource replacement (HMR re-evaluation). */
  version: number;
}

interface CachedInstance {
  readonly instance: unknown;
  /** Description version this instance was materialized from. */
  version: number;
}

const describedSources = new Map<string, DescribedSource>();

/** Whether any module-scope source description has been registered in this process. */
export function hasModuleSources(): boolean {
  return describedSources.size > 0;
}

/**
 * Register (or replace) the factory for a module-scope source. Called by the
 * compiled declaration; replacing an existing factory bumps the description
 * version so HMR re-evaluation RETIRES stale materialized instances in every
 * runtime instead of silently reusing them (RFC §16.4 lifecycle contract).
 */
export function describeModuleSource<T>(
  key: string,
  create: () => ResolvedValue<T>,
): void {
  ensureModuleAdapter();
  const existing = describedSources.get(key);
  describedSources.set(key, {
    factory: create as SourceFactory,
    version: (existing?.version ?? 0) + 1,
  });
}

function runtimeCache(): Map<string, CachedInstance> {
  return getExtensionStore('aw:module-source-instances', () => new Map());
}

/**
 * Materialize — once per ApplicationRuntime and per description version —
 * active, so `$fetch` binds to that request's data runtime. A version
 * mismatch (HMR replaced the description) drops the stale instance.
 */
export function resolveModuleSource<T>(ref: ModuleSourceRef): ResolvedValue<T> {
  const cache = runtimeCache();
  const described = describedSources.get(ref.key);
  if (described === undefined) {
    throw new Error(
      `[auwla] module source '${ref.key}' has no registered description`,
    );
  }
  const cached = cache.get(ref.key);
  if (cached !== undefined) {
    if (cached.version === described.version) {
      return cached.instance as ResolvedValue<T>;
    }
    // HMR replaced the immutable description. Retire the old request before
    // replacing it so subscriptions and in-flight work cannot outlive the
    // stale module version.
    disposeFetchResource(
      cached.instance as unknown as FetchResource<unknown>,
    );
  }
  const instance = described.factory() as ResolvedValue<T>;
  const entry: CachedInstance = {
    instance,
    version: described.version,
  };
  cache.set(ref.key, entry);
  registerDataRuntimeDisposer(getActiveDataRuntime(), () => {
    // Clearing an older DataRuntime after HMR must not evict the replacement
    // installed in the same ApplicationRuntime cache.
    if (cache.get(ref.key) === entry) cache.delete(ref.key);
  });
  return instance;
}

const moduleSourceRefs = new WeakSet<object>();
let hasModuleSourceRefs = false;

export function isModuleSourceRef(value: unknown): value is ModuleSourceRef {
  return hasModuleSourceRefs && typeof value === 'object' && value !== null && moduleSourceRefs.has(value);
}

/** Compiled form of an authored module-scope declaration. */
export function sourceRef(key: string): ModuleSourceRef {
  ensureModuleAdapter();
  const ref: ModuleSourceRef = { __awModuleSource: true, key };
  hasModuleSourceRefs = true;
  moduleSourceRefs.add(ref);
  return ref;
}

/** A materialized module source follows its factory's inputs; an unused description stays lazy. */
function rebindModuleSourceFromFactory<T>(
  ref: ModuleSourceRef,
  factory: () => ResolvedValue<T>,
): void {
  const cached = runtimeCache().get(ref.key);
  const described = describedSources.get(ref.key);
  if (cached === undefined || cached.version !== described?.version) return;
  rebindFetchResourceFrom(
    cached.instance as unknown as FetchResource<T>,
    factory() as unknown as FetchResource<T>,
  );
}

/** Keys whose declaration has run: a later run is the declaration following a changed input. */
const declaredSources = new Set<string>();

/**
 * A module source's declaration, as the compiler emits it: `users = followModuleSource(ref)`.
 * It runs again when an input the call reads changes (`search` in `$fetch('/api/users',
 * { query: { search } })`); the request made from it then follows the new inputs through the
 * registered factory, and the module keeps the same ref. An unchanged request stays as it is
 * (`rebindFetchResourceFrom`), and an unused description is not materialized.
 */
export function followModuleSource(ref: ModuleSourceRef): ModuleSourceRef {
  if (!declaredSources.has(ref.key)) {
    declaredSources.add(ref.key);
    return ref;
  }
  const described = describedSources.get(ref.key);
  if (described !== undefined) rebindModuleSourceFromFactory(ref, described.factory as () => ResolvedValue<unknown>);
  return ref;
}

/** Module descriptions stay lazy and their resources belong to the application. */
export function describeSourceValue(key: string, create: () => unknown): ModuleSourceRef {
  describeModuleSource(key, () => {
    const scope = createBuildScope();
    const frame = scope.enter();
    setSourceOwner(frame.owner, {
      id: null,
      isText: false,
      firstSource: null,
      sources: null,
      firstSite: null,
      firstBinding: null,
      bindings: null,
    });
    return scope.finish(frame, create()) as ResolvedValue<unknown>;
  });
  return sourceRef(key);
}
