/** Private access to the shared engine for separately reachable public controls. */
import type { CoreRouteRuntime } from './runtime';
import type { RouteEnvironment } from './route-environment';
import type { RouteHistory } from './history';
import type { ScrollCoordinator, ScrollCoordinatorOptions } from './scroll';
import type { PageAnnouncer } from './announce';
import type { RouteBrowserHost, RouteHostContext } from './route-host';
import type { MarkedPage } from './waiting';
import type {
  NavigateOptions, NavigationType, RouteMatch, RouteNavigation,
  RouteNavigationEvent, RouteNavigationLocation, RouteNavigationResult,
  RouteResolver,
} from './types';

export interface PreparedRouteNavigation {
  readonly status: 'ready';
  readonly next: URL;
  readonly options: Pick<NavigateOptions, 'replace' | 'state'>;
  readonly navigation: RouteNavigation;
  readonly redirects: number;
  /** The browser has played this step itself, as Safari does for a swipe back: the app plays nothing more. */
  readonly isSeen?: boolean;
}

export type RouteNavigationPreparation = PreparedRouteNavigation |
  Extract<RouteNavigationResult, { status: 'blocked' }>;

export interface PreparedRouteMatches {
  readonly matches: readonly RouteMatch[];
  readonly params: Readonly<Record<string, string>>;
}

export interface RouteControlContext {
  readonly environment: RouteEnvironment;
  readonly history: RouteHistory | undefined;
  readonly disposed: boolean;
  readonly resolving: boolean;
  blocking: boolean;
  readonly resolver: RouteResolver | null;
  readonly navigationId: number;
  readonly revision: number;
  notifySnapshots?: (errors: unknown[], emittedRevision: number) => void;
  readonly url: URL;
  prepare?: (initial: PreparedRouteNavigation) => RouteNavigationPreparation;
  emit?: (event: RouteNavigationEvent) => boolean | void;
  reportNavigationError(event: RouteNavigationEvent): void;
  dispose?: () => void;
  prepareMatches(matches: readonly RouteMatch[]): PreparedRouteMatches;
  publishMatches(matches: PreparedRouteMatches): void;
  applicationURL(href: string): URL;
  publishResolver(resolver: RouteResolver): () => void;
  navigationRecord(id: number, from: RouteNavigationLocation, next: URL,
    options: PreparedRouteNavigation['options'], type: Exclude<NavigationType, 'load'>): RouteNavigation;
  navigateToURL(next: URL, options: PreparedRouteNavigation['options']): RouteNavigationResult;
  prepareNavigation(next: URL, options: PreparedRouteNavigation['options'],
    type?: Exclude<NavigationType, 'load'>): RouteNavigationPreparation;
  supersedePreparation(): void;
  executePreparedNavigation(prepared: PreparedRouteNavigation): RouteNavigationResult;
  resolveDestination(next: URL, type: NavigationType, state: unknown, signal: AbortSignal): PreparedRouteMatches;
  isHashOnlyDestination(next: URL, state: unknown): boolean;
  publishNavigation(prepared: PreparedRouteNavigation, publish: () => RouteNavigationResult): RouteNavigationResult;
  prepareRouteEntry(prepared: PreparedRouteNavigation, matches: PreparedRouteMatches,
    preparation: AbortController, publish: () => RouteNavigationResult,
    failed: (error: unknown) => void,
    redirect?: (to: URL, options: PreparedRouteNavigation['options']) => RouteNavigationResult,
  ): RouteNavigationResult;
  finishNavigation(navigation: RouteNavigation, redirects: number,
    preparation?: AbortController, preparingAlready?: boolean): RouteNavigationResult;
  commitNavigation(next: URL, options: PreparedRouteNavigation['options']): void;
  /**
   * Plugin hooks: install optional scroll, browser host, or announcer capabilities synchronously. Each gives how to make
   * one, and the engine makes it for the page this router drives, which is none for a host with its own (`page`).
   */
  installScrollCoordinator?(create: (options: ScrollCoordinatorOptions) => ScrollCoordinator): void;
  disableScrollRestoration?(): void;
  installBrowserHostFactory?(factory: (host: RouteHostContext) => RouteBrowserHost): void;
  installPageAnnouncer?(create: (document: Document | undefined) => PageAnnouncer): void;
}

/** Private state bridge between the lean reactive route shell (`runtime.ts`) and `navigation-engine.ts`. */
export interface CoreRouteEngineHost {
  readonly runtime: CoreRouteRuntime;
  readonly controls: RouteControlContext;
  readonly environment: RouteEnvironment;
  readonly routeHistory: RouteHistory | undefined;
  /** The browser page this router drives, or none. */
  readonly browser: (Window & typeof globalThis) | undefined;
  /** The page a host gives to be marked while another loads (`RouteRuntimeOptions.page`). */
  readonly page: MarkedPage | undefined;
  readonly scrollEnabled: boolean;
  readonly browserHostMode: 'auto' | 'history' | 'navigation' | false;
  readonly url: URL;
  readonly pathname: string;
  readonly state: unknown;
  readonly navigationType: NavigationType;
  readonly matches: readonly RouteMatch[];
  readonly disposed: boolean;
  readonly connectionCount: number;
  readonly locationRevision: number;
  readonly resolver: RouteResolver | null;
  readonly waitingListeners: Set<() => void>;
  skipped: { readonly pathname: string; readonly routes: ReadonlySet<string> } | null;
  navigationId: number;
  /** The reload the page is still to be built anew for, by the id of its navigation, or 0 (`runtime.ts`). */
  renewalOwed: number;
  applicationPathname(pathname: string): string | null;
  requiredPathname(location: URL): string;
  applicationURL(href: string): URL;
  assertNotResolving(): void;
  assertNotDeciding(): void;
  assertMutable(disposedMessage: string): void;
  runResolver(nextResolver: RouteResolver, location?: import('./types').RouteLocationSnapshot): PreparedRouteMatches;
  emit(): void;
  commitLocationState(
    next: URL,
    nextPathname: string,
    type: NavigationType,
    nextState: unknown,
    collectReadiness?: (run: () => void) => Promise<void> | undefined,
    fromRouteHistory?: boolean,
  ): {
    readonly changed: boolean;
    /** Whether every region was built anew with it (`renewalOwed`). */
    readonly renewed: boolean;
    readonly previousPathname: string;
    readonly previousMatches: readonly RouteMatch[];
    readonly ready: Promise<void> | undefined;
  };
  /** Have these matches with a new identity for every region, so each is built anew. The caller emits. */
  publishRenewed(prepared: PreparedRouteMatches): void;
  setWaitingReader(reader: () => RouteNavigationLocation | null): void;
  /** Release the tick-0 early link click listener once the permanent browser host is ready. */
  releaseEarlyClick(): void;
}

export interface AttachedNavigationEngine {
  /** Whether a navigation or a reload is on its way to being published. */
  readonly preparing: boolean;
  setLocation(href: string | URL, type?: NavigationType, nextState?: unknown, fromRouteHistory?: boolean): void;
  connect(): void;
  disconnect(): void;
  reloadPage(): RouteNavigationResult;
  navigateToURL(requested: URL, requestedOptions: Pick<NavigateOptions, 'replace' | 'state'>): RouteNavigationResult;
  dispose(reason: () => DOMException): void;
}

const engineHosts = new WeakMap<CoreRouteRuntime, {
  readonly host: CoreRouteEngineHost;
  engine: AttachedNavigationEngine | null;
  attach(engine: AttachedNavigationEngine): void;
}>();

export function registerRouteEngineHost(
  runtime: CoreRouteRuntime,
  host: CoreRouteEngineHost,
  attach: (engine: AttachedNavigationEngine) => void,
): void {
  engineHosts.set(runtime, { host, engine: null, attach });
}

export function routeEngineSlot(runtime: CoreRouteRuntime) {
  return engineHosts.get(runtime);
}

type EngineProvider = (runtime: CoreRouteRuntime, host: CoreRouteEngineHost) => AttachedNavigationEngine;
let engineProvider: EngineProvider | null = null;

/** `navigation-engine.ts` says that it is here, so that a program which already has it asks the network for nothing. */
export function provideNavigationEngine(provider: EngineProvider): void {
  engineProvider = provider;
}

export function providedNavigationEngine(): EngineProvider | null {
  return engineProvider;
}

const contexts = new WeakMap<CoreRouteRuntime, RouteControlContext>();

export function registerRouteControlContext(runtime: CoreRouteRuntime, context: RouteControlContext): void {
  contexts.set(runtime, context);
}

export function routeControlContext(runtime: CoreRouteRuntime): RouteControlContext {
  const context = contexts.get(runtime);
  if (context === undefined) throw new Error('Route controls require a registered route engine');
  return context;
}

/** Foreign public engines implement their own validation. */
export function findRouteControlContext(runtime: CoreRouteRuntime): RouteControlContext | undefined {
  return contexts.get(runtime);
}

export function assertRouteControlMutation(context: RouteControlContext, disposedMessage: string): void {
  if (context.disposed) throw new Error(disposedMessage);
  if (context.resolving || context.blocking) {
    throw new Error('Route resolvers and blockers must not mutate router state');
  }
}

export function disposeRouteControl(context: RouteControlContext, dispose: () => void): void {
  const previous = context.dispose;
  context.dispose = () => { previous?.(); dispose(); };
}
