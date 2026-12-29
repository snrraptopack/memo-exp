/**
 * Ambient route-runtime selection.
 *
 * The default browser experience runs on one process-wide runtime
 * (`defaultRouteRuntime`). Server rendering must instead route every read,
 * subscription, and navigation through a request-local runtime, without
 * application authors abandoning the convenient public API.
 *
 * The bridge therefore delegates through an ambient pointer: when no override
 * is active every export behaves exactly as before; a server render activates
 * a memory-history runtime for the duration of its synchronous work.
 *
 * Compiled modules install their route manifest once at module evaluation
 * (`installRouteTable` at top level). That resolver is recorded here and
 * replayed onto every newly activated runtime, so each request resolves its
 * own URL against the application graph. A runtime created with routes of its
 * own keeps them (`own-routes.ts`).
 */

import { createStorage } from '@auwla/runtime';
import { defaultRouteRuntime } from './default-runtime';
import type { CoreRouteRuntime as RouteRuntime } from './runtime';
import { trackRouteRead } from './route-reads';
import { hasOwnBasePath, hasOwnRoutes } from './own-routes';
import { normalizeRoutePath } from './path-core';
import type {
  RouteResolver,
  RouteState,
} from './types';

export interface LazyRouteRuntime {
  get(): RouteRuntime;
}

const asyncLocalStorage = createStorage<RouteRuntime | LazyRouteRuntime>('router');

/**
 * `reloadData()` from `@auwla/data`, as after signing in as someone else: the page shown prepares
 * its `$routed` data again and is built anew (`reloadPage`). Registered by the symbol both packages
 * share, so neither imports the other. A failed preparation is reported as a navigation's is.
 */
const DATA_RELOAD = Symbol.for('auwla.data-reload');
const reloadListeners = (globalThis as { [DATA_RELOAD]?: Set<() => void> })[DATA_RELOAD] ??= new Set();
reloadListeners.add(() => {
  const result = getActiveRouteRuntime().reloadPage();
  if (result.status === 'preparing') result.finished.catch(() => {});
});
let activeOverride: RouteRuntime | null = null;
let manifestResolver: RouteResolver | null = null;
const manifestApplied = new WeakSet<RouteRuntime>();

export function getActiveRouteRuntime(): RouteRuntime {
  const slot = asyncLocalStorage.getStore();
  if (slot !== undefined) return 'get' in slot ? slot.get() : slot;
  return activeOverride ?? defaultRouteRuntime;
}

/**
 * Replay the recorded compiled table onto `runtime`, once. Compiled route manifests evaluate once
 * per module record, so this is how a request's runtime resolves its own location. A runtime
 * given routes of its own keeps them (`own-routes.ts`). Marked first, so a listener that activates
 * the runtime again while the resolver is replaced does not replay it twice.
 */
function replayManifest(runtime: RouteRuntime): void {
  replayBasePath(runtime);
  if (manifestResolver === null || manifestApplied.has(runtime) || hasOwnRoutes(runtime)) return;
  manifestApplied.add(runtime);
  runtime.replaceResolver(manifestResolver);
}

/**
 * The prefix the application is mounted at (`/app`), which a compiled application declares at
 * module evaluation (`setApplicationBasePath`), before its route table. Null: mounted at `/`.
 */
let applicationBasePath: string | null = null;
/** The base each runtime was given, so one is applied once and a changed one again. */
const basePathApplied = new WeakMap<RouteRuntime, string>();

/**
 * Gives `runtime` the application's base, like the table: a runtime with routes or a base of its
 * own keeps its own.
 */
function replayBasePath(runtime: RouteRuntime): void {
  if (hasOwnRoutes(runtime) || hasOwnBasePath(runtime)) return;
  const applied = basePathApplied.get(runtime);
  if (applicationBasePath === null) {
    // Mounted at `/` again (a table installed without a base): undo a base this gave it.
    if (applied === undefined) return;
    basePathApplied.delete(runtime);
    runtime.replaceBasePath('/');
    return;
  }
  if (applied === applicationBasePath) return;
  basePathApplied.set(runtime, applicationBasePath);
  runtime.replaceBasePath(applicationBasePath);
}

/**
 * Mounts the application at `basePath` (`/app`): the active runtime now, and every runtime
 * activated later (a server request's). Route pathnames are then read below the base, `navigate`
 * and `route-to` write it in front, and a link outside it is a document navigation. Null mounts
 * it at `/`, as a table compiled without a base does, so removing `base` takes effect on a hot
 * update.
 */
export function setApplicationBasePath(basePath: string | null): void {
  applicationBasePath = basePath;
  replayBasePath(getActiveRouteRuntime());
}

/** The prefix the application is mounted at, `''` at `/`: the browser calls `/_aw/routed` below it. */
export function applicationBasePrefix(): string {
  return applicationBasePath ?? '';
}

export function activateRouteRuntime(runtime: RouteRuntime): RouteRuntime {
  replayManifest(runtime);
  return runtime;
}

export function runWithRouteRuntime<T>(runtime: RouteRuntime, fn: () => T): T {
  replayManifest(runtime);
  return asyncLocalStorage.run(runtime, fn);
}

export function runWithLazyRouteRuntime<T>(lazy: LazyRouteRuntime, fn: () => T): T {
  return asyncLocalStorage.run(lazy, fn);
}

/**
 * Activate a runtime for the current synchronous scope. Returns the previous
 * active runtime for restoration. Installing the recorded manifest resolver
 * is idempotent per runtime.
 */
export function setActiveRouteRuntime(
  runtime: RouteRuntime | null,
): RouteRuntime {
  const previous = getActiveRouteRuntime();
  activeOverride = runtime;
  if (runtime !== null) replayManifest(runtime);
  return previous;
}

/**
 * Each compiled application's resolver, by the path it is mounted at (`/`, `/app`). The latest
 * table is replayed onto runtimes that take the process's (`manifestResolver`). A server can host
 * applications at several bases with one copy of this package (a host that mounts two apps): it
 * gives each request's runtime its application's table (`routeTableAt`), which another
 * application's later table cannot replace.
 */
const tablesAt = new Map<string, RouteResolver>();

/**
 * Records the compiled application's resolver, mounted at `basePath` (null: at `/`), for future
 * activations and installs it on the currently active runtime. Its matches need no validation:
 * the compiler checked the table.
 */
export function notePreparedManifestResolver(resolver: RouteResolver, basePath: string | null = null): () => void {
  manifestResolver = resolver;
  tablesAt.set(tableKey(basePath ?? '/'), resolver);
  return getActiveRouteRuntime().replaceResolver(resolver);
}

/**
 * A base's key, as the router matches it (`normalizeRoutePath`): `/app/` and `/app` name one table,
 * whichever spelling the build and the server were given.
 */
function tableKey(basePath: string): string {
  return normalizeRoutePath(basePath);
}

/** An application with no table: no route matches. */
const NO_ROUTES: RouteResolver = () => [];

/**
 * The route table of the application mounted at `basePath` (`/`, `/app`), as a server request's
 * runtime takes it. An application whose modules installed none matches no route, even when
 * another application in the process has a table.
 */
export function routeTableAt(basePath: string): RouteResolver {
  return tablesAt.get(tableKey(basePath)) ?? NO_ROUTES;
}

/**
 * What a server request's runtime matches with (`request-runtime.ts`): the table of the application
 * at `basePath`, or with none given the process's own, at the base it was installed with.
 */
export function requestRouteTable(basePath: string | undefined): { readonly resolver: RouteResolver | null; readonly basePath: string } {
  return basePath === undefined
    ? { resolver: manifestResolver, basePath: tableKey(applicationBasePath ?? '/') }
    : { resolver: routeTableAt(basePath), basePath: tableKey(basePath) };
}

/** Whether any compiled route table is registered for `basePath` (or the default app when omitted). */
export function hasRequestRoutes(basePath?: string): boolean {
  if (basePath === undefined) return manifestResolver !== null || applicationBasePath !== null;
  return tablesAt.has(tableKey(basePath));
}

/**
 * One field of the active runtime's route, reported as read when compiled code is following it
 * (`route-reads.ts`), so `route.pathname` in a component updates on navigation.
 */
function followed<Field extends keyof RouteState>(field: Field): RouteState[Field] {
  const runtime = getActiveRouteRuntime();
  trackRouteRead(runtime, field);
  return runtime.route[field];
}

/** Getter-backed facade over whichever runtime is currently active. */
export const activeRoute: RouteState = Object.freeze({
  get href() {
    return followed('href');
  },
  get pathname() {
    return followed('pathname');
  },
  get search() {
    return followed('search');
  },
  get query() {
    return followed('query');
  },
  get hash() {
    return followed('hash');
  },
  get state() {
    return followed('state');
  },
  get navigationType() {
    return followed('navigationType');
  },
  get params() {
    return followed('params');
  },
  get matches() {
    return followed('matches');
  },
  get matched() {
    return followed('matched');
  },
  get signal() {
    return followed('signal');
  },
  get pending() {
    return followed('pending');
  },
  get next() {
    return followed('next');
  },
});

export function connect(): () => void {
  return getActiveRouteRuntime().connect();
}
