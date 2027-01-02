/**
 * Opt-in router plugins for scroll restoration, browser navigation hosts, and page announcements.
 *
 * Compiled applications have the host for the Navigation API with their navigation engine, and load
 * `history-host` only in a browser without it. Scroll restoration and page announcements load after
 * initial hydration. Call
 * these plugins explicitly when you want synchronous installation upfront or want to select a
 * specific host / disable scroll restoration.
 */
import { getActiveRouteRuntime } from './active-runtime';
import { createPageAnnouncer } from './announce';
import { findRouteControlContext } from './control-context';
import { createHistoryHost } from './history-host';
import { ensureNavigationEngine } from './navigation-engine';
import { createNavigationHost } from './navigation-host';
import { supportsNavigationAPI } from './route-environment';
import type { CoreRouteRuntime } from './runtime';
import { createScrollCoordinator } from './scroll';

/** Attach the full client navigation engine synchronously on `runtime`. */
export function enableNavigationEngine(runtime: CoreRouteRuntime = getActiveRouteRuntime()): CoreRouteRuntime {
  ensureNavigationEngine(runtime);
  return runtime;
}

/** Install deterministic scroll restoration synchronously on `runtime` (defaults to active). */
export function enableScrollRestoration(runtime: CoreRouteRuntime = getActiveRouteRuntime()): CoreRouteRuntime {
  ensureNavigationEngine(runtime);
  findRouteControlContext(runtime)?.installScrollCoordinator?.(createScrollCoordinator);
  return runtime;
}

/** Disable automatic (including lazy) scroll restoration on `runtime`. */
export function disableScrollRestoration(runtime: CoreRouteRuntime = getActiveRouteRuntime()): CoreRouteRuntime {
  ensureNavigationEngine(runtime);
  findRouteControlContext(runtime)?.disableScrollRestoration?.();
  return runtime;
}

/** Install the History API browser host synchronously on `runtime` (without Navigation API). */
export function enableHistoryHost(runtime: CoreRouteRuntime = getActiveRouteRuntime()): CoreRouteRuntime {
  ensureNavigationEngine(runtime);
  findRouteControlContext(runtime)?.installBrowserHostFactory?.(createHistoryHost);
  return runtime;
}

/** Install the Navigation API browser host synchronously on `runtime`. */
export function enableNavigationHost(runtime: CoreRouteRuntime = getActiveRouteRuntime()): CoreRouteRuntime {
  ensureNavigationEngine(runtime);
  findRouteControlContext(runtime)?.installBrowserHostFactory?.(createNavigationHost);
  return runtime;
}

/** Install whichever browser host `runtime`'s environment supports synchronously. */
export function enableBrowserHosts(runtime: CoreRouteRuntime = getActiveRouteRuntime()): CoreRouteRuntime {
  ensureNavigationEngine(runtime);
  findRouteControlContext(runtime)?.installBrowserHostFactory?.(
    host => supportsNavigationAPI(host.environment) ? createNavigationHost(host) : createHistoryHost(host),
  );
  return runtime;
}

/** Install screen-reader route title announcements synchronously on `runtime`. */
export function enablePageAnnouncer(runtime: CoreRouteRuntime = getActiveRouteRuntime()): CoreRouteRuntime {
  ensureNavigationEngine(runtime);
  findRouteControlContext(runtime)?.installPageAnnouncer?.(createPageAnnouncer);
  return runtime;
}
