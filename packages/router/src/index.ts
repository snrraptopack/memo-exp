import type {
  ApplicationRoutePath,
  NavigateArguments,
  RelativeNavigateArguments,
  RouteRedirect,
  RouteNavigationBlocker,
  RouteNavigationListener,
  RoutedPreparation,
} from './types';
import {
  activeRoute,
  getActiveRouteRuntime as getActiveCoreRouteRuntime,
  setActiveRouteRuntime as setActiveCoreRouteRuntime,
} from './active-runtime';
import { exposeRouteRuntime } from './runtime-controls';
import { enableNavigationBlockers } from './navigation-blockers';
import { enableNavigationObservers } from './navigation-observers';
import { enableRelativeNavigation } from './relative-navigation';
import { enableGeneralNavigation } from './general-navigation';
import { enableHistoryControls } from './history-controls';
import type { RouteRuntime } from './runtime';

export const route = activeRoute;

/**
 * Compiler-owned route preparation intrinsic.
 *
 * Authored calls are extracted before client emission. Reaching this fallback
 * means the source was executed without Auwla route preparation
 * lowering; executing the callback here would run server-capable code in the
 * wrong phase and after navigation commitment.
 */
export function $routed<TResult>(
  _preparation: RoutedPreparation<TResult>,
): Exclude<Awaited<TResult>, RouteRedirect | Response> {
  throw new Error(
    'auwla: $routed() requires compiler route-preparation lowering',
  );
}

export function navigate<Path extends ApplicationRoutePath>(
  pattern: Path,
  ...arguments_: NavigateArguments<Path>
) {
  return enableGeneralNavigation(getActiveCoreRouteRuntime()).navigate(pattern, ...arguments_);
}
export function navigateRelative<Path extends ApplicationRoutePath>(
  pattern: Path,
  ...arguments_: RelativeNavigateArguments<Path>
) {
  return enableRelativeNavigation(getActiveCoreRouteRuntime()).navigateRelative(pattern, ...arguments_);
}
export function blockNavigation(blocker: RouteNavigationBlocker): () => void {
  return enableNavigationBlockers(getActiveCoreRouteRuntime()).blockNavigation(blocker);
}
export function subscribeNavigation(
  listener: RouteNavigationListener,
): () => void {
  return enableNavigationObservers(getActiveCoreRouteRuntime()).subscribeNavigation(listener);
}
export function back() {
  return enableHistoryControls(getActiveCoreRouteRuntime()).back();
}
export function forward() {
  return enableHistoryControls(getActiveCoreRouteRuntime()).forward();
}
export { runWithRouteRuntime } from './active-runtime';
export function getActiveRouteRuntime(): RouteRuntime {
  return exposeRouteRuntime(getActiveCoreRouteRuntime());
}
export function setActiveRouteRuntime(runtime: RouteRuntime | null): RouteRuntime {
  return exposeRouteRuntime(setActiveCoreRouteRuntime(runtime));
}

export { createRouteRuntime } from './runtime-full';
export { supportsNavigationAPI } from './route-environment';
export { redirectRoute } from './types';
export { ScrollRestoration } from './scroll-restoration';
export {
  enableNavigationEngine,
  enableScrollRestoration,
  disableScrollRestoration,
  enableHistoryHost,
  enableNavigationHost,
  enableBrowserHosts,
  enablePageAnnouncer,
} from './plugins';
export type { ScrollContext, ScrollDecision, ScrollPolicy } from './scroll-policy';
export type { RouteEnvironment } from './route-environment';
export type { RouteRuntime, RouteRuntimeOptions } from './runtime';

export { createMemoryRouteHistory } from './history';
export { createRouteManifest } from './manifest';
export type {
  MemoryRouteHistoryEntry,
  MemoryRouteHistoryOptions,
  RouteHistory,
  RouteHistoryAction,
  RouteHistoryListener,
  RouteHistoryLocation,
  RouteHistoryUpdate,
} from './history';

export { joinRoutePaths, normalizeRoutePath, validateRoutePattern } from './path-core';
export { buildRoutePath, resolveRoutePath } from './path-build';
export { compareRoutePatterns, matchRoutePattern, rankRoutePattern, validateRoutePatterns } from './path-match';
export { createRouteQuery, parseRouteQuery } from './query';
export { createRouteMatcher } from './matcher';

export type {
  ApplicationRoutePath,
  MatchPatternOptions,
  NavigateArguments,
  NavigateOptions,
  RelativeNavigateArguments,
  RelativeNavigateOptions,
  NavigationType,
  ParsedRouteQuery,
  PatternMatch,
  RouteLocationSnapshot,
  RouteListener,
  RouteManifest,
  RouteManifestEntry,
  RouteMatch,
  RouteNavigation,
  RouteNavigationBlocker,
  RouteNavigationDecision,
  RouteNavigationEvent,
  RouteNavigationListener,
  RouteNavigationLocation,
  RouteNavigationPhase,
  RouteNavigationResult,
  RouteNavigationSettledResult,
  RouteRedirect,
  RouteParamValue,
  RouteParams,
  RoutePatternDefinition,
  RouteQuery,
  RouteQueryInput,
  RouteQueryValue,
  RouteSnapshot,
  RouteState,
  RoutedCacheState,
  RoutedContext,
  RoutedPreparation,
  RoutedTypeRegistry,
  RegisteredRoutedState,
  RegisteredRoutedPlatform,
  RegisteredRoutedServices,
  RouteResolver,
  RouteSelectionEquality,
  RouteSelectionListener,
  RouteSelector,
  RouteTable,
  RouteTableMatcher,
} from './types';
