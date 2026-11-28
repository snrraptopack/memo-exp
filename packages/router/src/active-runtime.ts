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
import { enableNavigationBlockers } from './navigation-blockers';
import { enableNavigationObservers } from './navigation-observers';
import { enableRelativeNavigation } from './relative-navigation';
import { enableHistoryControls } from './history-controls';
import { enableGeneralNavigation } from './general-navigation';
import { enableRouteSnapshots } from './snapshot-controls';
import { trackRouteRead } from './route-reads';
import { hasOwnRoutes } from './own-routes';
import type {
  ApplicationRoutePath,
  NavigateArguments,
  RelativeNavigateArguments,
  RouteListener,
  RouteNavigationBlocker,
  RouteNavigationListener,
  RouteResolver,
  RouteSelector,
  RouteSelectionEquality,
  RouteSelectionListener,
  RouteState,
} from './types';

const asyncLocalStorage = createStorage<RouteRuntime>('router');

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
  return asyncLocalStorage.getStore() ?? activeOverride ?? defaultRouteRuntime;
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

/** Gives `runtime` the application's base, like the table: a runtime with routes of its own keeps its own. */
function replayBasePath(runtime: RouteRuntime): void {
  if (hasOwnRoutes(runtime)) return;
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

export function runWithRouteRuntime<T>(runtime: RouteRuntime, fn: () => T): T {
  replayManifest(runtime);
  return asyncLocalStorage.run(runtime, fn);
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
 * Records the compiled application's resolver for future activations and installs it on the
 * currently active runtime. Its matches need no validation: the compiler checked the table.
 */
export function notePreparedManifestResolver(resolver: RouteResolver): () => void {
  manifestResolver = resolver;
  return getActiveRouteRuntime().replaceResolver(resolver);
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

export function navigate<Path extends ApplicationRoutePath>(
  pattern: Path,
  ...arguments_: NavigateArguments<Path>
) {
  return enableGeneralNavigation(getActiveRouteRuntime()).navigate(pattern, ...arguments_);
}

export function navigateRelative<Path extends ApplicationRoutePath>(
  pattern: Path,
  ...arguments_: RelativeNavigateArguments<Path>
) {
  return enableRelativeNavigation(getActiveRouteRuntime()).navigateRelative(pattern, ...arguments_);
}

export function blockNavigation(blocker: RouteNavigationBlocker): () => void {
  return enableNavigationBlockers(getActiveRouteRuntime()).blockNavigation(blocker);
}

export function subscribeNavigation(
  listener: RouteNavigationListener,
): () => void {
  return enableNavigationObservers(getActiveRouteRuntime()).subscribeNavigation(listener);
}

export function back() {
  return enableHistoryControls(getActiveRouteRuntime()).back();
}

export function forward() {
  return enableHistoryControls(getActiveRouteRuntime()).forward();
}

export function subscribe(listener: RouteListener): () => void {
  return enableRouteSnapshots(getActiveRouteRuntime()).subscribe(listener);
}

export function subscribeSelected<Value>(
  selector: RouteSelector<Value>,
  listener: RouteSelectionListener<Value>,
  equals?: RouteSelectionEquality<Value>,
): () => void {
  return getActiveRouteRuntime().subscribeSelected(selector, listener, equals);
}

export function connect(): () => void {
  return getActiveRouteRuntime().connect();
}
