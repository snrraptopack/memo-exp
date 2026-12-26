/**
 * The route runtime of one server request. A page on a server reads where it is and what matches
 * there, and never goes anywhere, while the engine (`runtime.ts`) is made for a browser: history,
 * scroll positions, navigations and what blocks them. Making one for each page was a tenth of what a
 * small page cost. So this answers the reads itself, and makes the engine for the first call that
 * needs it, which everything then goes to.
 */
import { requestRouteTable } from './active-runtime';
import { createMemoryRouteHistory } from './history';
import { prepareKnownMatches } from './route-matches';
import { readonlyQuery } from './route-query';
import { createRouteRuntime } from './runtime-full';
import { pathBelowBase, type RouteRuntime } from './runtime';
import type {
  RouteListener,
  RouteMatch,
  RouteQuery,
  RouteSelectionEquality,
  RouteSelectionListener,
  RouteSelector,
  RouteState,
} from './types';

const ORIGIN = 'http://auwla.local';

/** A path and query a URL keeps as they are written, so nothing needs parsing. */
const PLAIN = /^\/(?!\/)(?!.*\/(?:\.|%2e))[\w\-.~!$&()*+,;=:@%/]*(?:\?[\w\-.~!$&()*+,;=:@%/?]+)?$/i;

interface Location {
  readonly href: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

function locationOf(target: string): Location {
  if (!PLAIN.test(target)) return new URL(target, ORIGIN);
  const query = target.indexOf('?');
  return {
    href: ORIGIN + target,
    pathname: query === -1 ? target : target.slice(0, query),
    search: query === -1 ? '' : target.slice(query),
    hash: '',
  };
}

interface Subscription {
  readonly selector: RouteSelector<unknown>;
  readonly listener: RouteSelectionListener<unknown>;
  readonly equals: RouteSelectionEquality<unknown>;
  /** Ends it on the engine, once that took over. */
  release: (() => void) | undefined;
}

class RequestRoute implements RouteState {
  readonly href: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  readonly state = null;
  readonly navigationType = 'load';
  readonly pending = false;
  readonly next = null;
  readonly skippedRoutes = undefined;
  matches: readonly RouteMatch[] = [];
  params: Readonly<Record<string, string>> = {};
  #query: RouteQuery | undefined;
  #controller: AbortController | undefined;
  #left = false;

  constructor(location: Location, pathname: string) {
    this.href = location.href;
    this.pathname = pathname;
    this.search = location.search;
    this.hash = location.hash;
  }

  get query(): RouteQuery {
    return this.#query ??= readonlyQuery(this.search);
  }

  get matched(): RouteMatch | null {
    return this.matches.at(-1) ?? null;
  }

  get signal(): AbortSignal {
    if (this.#controller === undefined) {
      this.#controller = new AbortController();
      if (this.#left) this.#controller.abort();
    }
    return this.#controller.signal;
  }

  leave(): void {
    this.#left = true;
    this.#controller?.abort();
  }
}

class RequestRouteRuntime implements RouteRuntime {
  readonly #target: string;
  readonly #table: ReturnType<typeof requestRouteTable>;
  readonly #route: RequestRoute;
  readonly #subscriptions = new Set<Subscription>();
  readonly #waiting = new Map<() => void, (() => void) | undefined>();
  #engine: RouteRuntime | undefined;
  #disposed = false;

  constructor(target: string, basePath: string | undefined) {
    const table = requestRouteTable(basePath);
    const location = locationOf(target);
    const pathname = pathBelowBase(location.pathname, table.basePath);
    if (pathname === null) {
      throw new TypeError(`Initial URL pathname '${location.pathname}' is outside router basePath '${table.basePath}'`);
    }
    this.#target = target;
    this.#table = table;
    const route = this.#route = new RequestRoute(location, pathname);
    // The compiler checked the table, whose matches are its own.
    const { matches, params } = prepareKnownMatches(table.resolver?.(route) ?? []);
    route.matches = matches;
    route.params = params;
  }

  /** The engine, from the call that first needs it, at the same place with the same readers. */
  #full(): RouteRuntime {
    if (this.#engine === undefined) {
      const { basePath, resolver } = this.#table;
      const engine = this.#engine = createRouteRuntime({
        routeHistory: createMemoryRouteHistory({ initialEntries: [this.#target] }),
        basePath,
        ...(resolver === null ? {} : { resolver }),
      });
      for (const subscription of this.#subscriptions) {
        let told = false;
        // It was told of this place already.
        subscription.release = engine.subscribeSelected(subscription.selector,
          (value, route) => { if (told) subscription.listener(value, route); }, subscription.equals);
        told = true;
      }
      for (const listener of this.#waiting.keys()) this.#waiting.set(listener, engine.subscribeWaiting(listener));
      if (this.#disposed) engine.dispose();
    }
    return this.#engine;
  }

  get route(): RouteState {
    return this.#engine?.route ?? this.#route;
  }

  get skippedRoutes(): readonly string[] {
    return this.#engine?.skippedRoutes ?? [];
  }

  subscribeSelected<Value>(
    selector: RouteSelector<Value>,
    listener: RouteSelectionListener<Value>,
    equals: RouteSelectionEquality<Value> = Object.is,
  ): () => void {
    if (this.#engine !== undefined || this.#disposed) return this.#full().subscribeSelected(selector, listener, equals);
    const subscription: Subscription = {
      selector: selector as RouteSelector<unknown>,
      listener: listener as RouteSelectionListener<unknown>,
      equals: equals as RouteSelectionEquality<unknown>,
      release: undefined,
    };
    // As the engine does: a listener that fails at once was never subscribed.
    listener(selector(this.#route), this.#route);
    this.#subscriptions.add(subscription);
    return () => {
      this.#subscriptions.delete(subscription);
      subscription.release?.();
    };
  }

  subscribeWaiting(listener: () => void): () => void {
    this.#waiting.set(listener, this.#engine?.subscribeWaiting(listener));
    return () => {
      this.#waiting.get(listener)?.();
      this.#waiting.delete(listener);
    };
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#route.leave();
    this.#subscriptions.clear();
    this.#waiting.clear();
    this.#engine?.dispose();
  }

  snapshot: RouteRuntime['snapshot'] = () => this.#full().snapshot();
  subscribe(listener: RouteListener): () => void { return this.#full().subscribe(listener); }
  connect(): () => void { return this.#full().connect(); }
  installResolver(...given: Parameters<RouteRuntime['installResolver']>) { return this.#full().installResolver(...given); }
  replaceResolver(...given: Parameters<RouteRuntime['replaceResolver']>) { return this.#full().replaceResolver(...given); }
  replaceBasePath(basePath: string): void { this.#full().replaceBasePath(basePath); }
  navigate: RouteRuntime['navigate'] = (...given) => this.#full().navigate(...given);
  navigateRelative: RouteRuntime['navigateRelative'] = (...given) => this.#full().navigateRelative(...given);
  blockNavigation(...given: Parameters<RouteRuntime['blockNavigation']>) { return this.#full().blockNavigation(...given); }
  subscribeNavigation(...given: Parameters<RouteRuntime['subscribeNavigation']>) { return this.#full().subscribeNavigation(...given); }
  back() { return this.#full().back(); }
  forward() { return this.#full().forward(); }
  setLocation(...given: Parameters<RouteRuntime['setLocation']>): void { this.#full().setLocation(...given); }
  setMatches(matches: readonly RouteMatch[]): void { this.#full().setMatches(matches); }
  skipRoutes(routes: Iterable<string>): void { this.#full().skipRoutes(routes); }
  reloadPage() { return this.#full().reloadPage(); }
}

/** @internal The runtime for a page at `target`, a path and query, of the application mounted at `basePath`. */
export function createRequestRouteRuntime(target: string, basePath?: string): RouteRuntime {
  return new RequestRouteRuntime(target, basePath);
}
