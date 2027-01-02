import type { CoreRouteRuntime as RouteRuntime } from './runtime';
import { applicationBasePrefix, getActiveRouteRuntime } from './active-runtime';
import {installRouteModuleLoader} from './module-loader-slot';
import {installRoutePreparationRunner, installRedirectPathResolver, prepareRoutedMatches,
  type RoutePreparationTransaction} from './preparation-capability';
import {resolveRoutePath} from './path-build';
import {prepareRouteModules} from './route-modules';
import {awaitRouteWork} from './route-work';
export {prepareRoutedMatches} from './preparation-capability';
export {readRouteModuleState, subscribeRouteModuleState, registerRouteComponent,
  readRouteComponent, prepareInitialRouteModules} from './route-modules';
export type {RouteModuleState, RouteModuleListener} from './route-modules';
import type {
  RouteMatch,
  RouteQuery,
  RouteRedirect,
  RoutedCacheState,
  RoutedContext,
  RoutedPreparation,
} from './types';

const ROUTED_ENDPOINT = '/_aw/routed';

export interface RoutedPreparationDefinition {
  readonly id: string;
  readonly server: boolean;
  readonly prepare?: RoutedPreparation<
    unknown,
    Readonly<Record<string, string>>,
    object,
    unknown,
    object
  >;
  readonly settle?: (
    value: unknown,
    signal: AbortSignal,
  ) => Promise<unknown> | undefined;
}

export interface RoutedPreparationMetadata extends RouteModule {
  readonly preparations?: readonly string[];
  /** The others that a route with several pages loads, such as one for visitors who are not signed in. */
  readonly also?: readonly RouteModule[];
}

/** A component that loads with its route. */
export interface RouteModule {
  /** `<module>#<export>`, by which `readRouteComponent` reads it. */
  readonly componentKey?: string;
  /**
   * Loads the component's module. It resolves to the component in an array (`[Page]`), which the
   * router registers under `componentKey`, or registers the component itself
   * (`registerRouteComponent`).
   */
  readonly moduleLoader?: () => Promise<unknown>;
}

export interface RoutedPreparationInput {
  readonly href: string;
  readonly params: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
  readonly serverContext?: RoutedServerContext;
  /** Initial client entry may reuse values delivered by SSR, unlike navigation. */
  readonly reusePrepared?: boolean;
}

export interface RoutedServerContext {
  readonly request: Request;
  readonly state: object;
  readonly platform?: unknown;
  readonly services: object;
}

export type RoutedPreparationOutcome =
  | {
      readonly kind: 'data';
      readonly data: unknown;
      readonly state?: Readonly<Record<string, unknown>>;
    }
  | { readonly kind: 'redirect'; readonly redirect: RouteRedirect }
  | RoutedPreparationError;

/**
 * A `$routed` returned an error response, `return error({ message }, { status: 404 })`: its route
 * can't show. `route` is that route's ID, set where the match is known; `data` is the response's
 * JSON body, or `null`. The runtime shows what matches without the route (`runtime.ts`), and a
 * server answers with `status`.
 */
export interface RoutedPreparationError {
  readonly kind: 'error';
  readonly status: number;
  readonly data: unknown;
  readonly route?: string;
}

export interface SerializedRoutedPreparationState {
  readonly version: 1;
  readonly entries: readonly {
    readonly id: string;
    readonly data: unknown;
    readonly state: Readonly<Record<string, unknown>>;
  }[];
  /** Routes whose `$routed` failed at this location, so the browser matches as the server did. */
  readonly skipped?: readonly string[];
}

export class RoutedPreparationRedirectError extends Error {
  override readonly name = 'RoutedPreparationRedirectError';

  constructor(readonly redirect: RouteRedirect) {
    super(`Route preparation redirected to '${redirect.to.toString()}'`);
  }
}

const definitions = new Map<string, RoutedPreparationDefinition>();
const preparedByRuntime = new WeakMap<RouteRuntime, Map<string, unknown>>();
const cacheStateByRuntime = new WeakMap<
  RouteRuntime,
  Map<string, RoutedCacheState>
>();

function preparationKey(routeId: string, id: string): string {
  return JSON.stringify([routeId, id]);
}

function preparationIds(matches: readonly RouteMatch[]): Array<{ id: string; key: string }> {
  const ids: Array<{ id: string; key: string }> = [];
  const seen = new Set<string>();
  for (const match of matches) {
    const metadata = match.metadata as RoutedPreparationMetadata | undefined;
    for (const id of metadata?.preparations ?? []) {
      const key = preparationKey(match.id, id);
      if (seen.has(key)) continue;
      seen.add(key);
      ids.push({ id, key });
    }
  }
  return ids;
}

function routeQuery(url: URL): RouteQuery {
  return Object.freeze(new URLSearchParams(url.search)) as RouteQuery;
}

function isRedirect(value: unknown): value is RouteRedirect {
  return typeof value === 'object' && value !== null && 'to' in value;
}

/**
 * What a `$routed` returned, as an outcome: a redirect, an error response (`error()` from
 * `@auwla/server`, or any `Response` that isn't 2xx), or the page's data. Until 2026-11-27 an
 * error response was taken as the data, so the page answered 200 with nothing in it.
 */
async function outcomeOf(
  value: unknown,
  state?: Readonly<Record<string, unknown>>,
): Promise<RoutedPreparationOutcome> {
  if (isRedirect(value)) return { kind: 'redirect', redirect: value };
  if (typeof Response !== 'undefined' && value instanceof Response && !value.ok) {
    const text = await value.text();
    let data: unknown = null;
    try {
      data = text === '' ? null : JSON.parse(text);
    } catch {
      data = text;
    }
    return { kind: 'error', status: value.status, data };
  }
  return state === undefined ? { kind: 'data', data: value } : { kind: 'data', data: value, state };
}

function stateFor(runtime: RouteRuntime, id: string): RoutedCacheState {
  let states = cacheStateByRuntime.get(runtime);
  if (states === undefined) {
    states = new Map();
    cacheStateByRuntime.set(runtime, states);
  }
  let state = states.get(id);
  if (state === undefined) {
    state = {};
    states.set(id, state);
  }
  return state;
}

function browserContext(
  runtime: RouteRuntime,
  id: string,
  input: RoutedPreparationInput,
): RoutedContext<Readonly<Record<string, string>>, object, unknown, object> {
  const url = new URL(input.href);
  const server = input.serverContext;
  return Object.freeze({
    routeState: stateFor(runtime, id),
    params: input.params,
    url,
    query: routeQuery(url),
    request: server?.request ?? new Request(url, { signal: input.signal }),
    state: server?.state ?? Object.freeze({}),
    platform: server?.platform,
    services: server?.services ?? Object.freeze({}),
    signal: input.signal,
  });
}

async function invokeBrowserServerPreparation(
  runtime: RouteRuntime,
  id: string,
  key: string,
  input: RoutedPreparationInput,
): Promise<RoutedPreparationOutcome> {
  // Below the application's base, where a proxy that serves only the base sends it to the server.
  const response = await fetch(applicationBasePrefix() + ROUTED_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id,
      href: input.href,
      params: input.params,
      state: transportState(stateFor(runtime, key)),
    }),
    signal: input.signal,
  });
  if (!response.ok) {
    throw new Error(
      `auwla: route preparation '${id}' failed with ${response.status}`,
    );
  }
  return await response.json() as RoutedPreparationOutcome;
}

/** Compiler-runtime registration. A repeated ID replaces its HMR predecessor. */
export function registerRoutedPreparation(
  definition: RoutedPreparationDefinition,
): void {
  if (definition.id.trim() === '') {
    throw new TypeError('auwla: routed preparation IDs must not be empty');
  }
  definitions.set(definition.id, Object.freeze({ ...definition }));
}

export { hasRoutedPreparations } from './preparation-capability';

/** One transaction publishes all matched gate values only after every gate succeeds. */
export function createRoutePreparationTransaction(
  runtime: RouteRuntime,
  input: RoutedPreparationInput,
): RoutePreparationTransaction {
  const pending = new Map<string, unknown>();
  return {
    async prepare(match) {
      for (const { id, key } of preparationIds([match])) {
        input.signal.throwIfAborted();
        if (input.reusePrepared && preparedByRuntime.get(runtime)?.has(key)) continue;
        const definition = definitions.get(id);
        if (definition === undefined) {
          throw new Error(`auwla: missing routed preparation '${id}'`);
        }
        if (
          definition.server &&
          input.serverContext === undefined &&
          definition.prepare !== undefined
        ) {
          throw new Error(
            `auwla: server routed preparation '${id}' requires an active server request context`,
          );
        }
        const outcome: RoutedPreparationOutcome = await awaitRouteWork(
          definition.prepare === undefined
          ? invokeBrowserServerPreparation(runtime, id, key, input)
          : (async () => {
              const value = await definition.prepare!(browserContext(runtime, key, input));
              return outcomeOf(await (definition.settle?.(value, input.signal) ?? value));
            })(),
          input.signal,
        );
        if (outcome.kind === 'redirect') return outcome;
        // Nothing this transaction prepared is committed: the page shown instead prepares its own.
        if (outcome.kind === 'error') return { ...outcome, route: match.id };
        if (outcome.state !== undefined) {
          Object.assign(stateFor(runtime, key), outcome.state);
        }
        pending.set(key, outcome.data);
      }
      return undefined;
    },
    commit() {
      // The application's callback may ignore cancellation. Never let its late
      // result overwrite data belonging to a newer navigation, even at the last
      // gate where there is no subsequent child to check the signal.
      input.signal.throwIfAborted();
      let prepared = preparedByRuntime.get(runtime);
      if (prepared === undefined) {
        prepared = new Map();
        preparedByRuntime.set(runtime, prepared);
      }
      for (const [id, value] of pending) prepared.set(id, value);
    },
  };
}

export interface InitialRoutedPreparationOptions {
  readonly serverContext?: RoutedServerContext;
  /** Initial client entry may reuse values delivered by SSR. */
  readonly reusePrepared?: boolean;
  /** Owner cancellation, e.g. a server render merging request and reader aborts. */
  readonly signal?: AbortSignal;
}

/**
 * Prepare the first page. A route whose `$routed` returns an error response can't show: the
 * runtime matches around it (`skipRoutes`), and what matches instead, such as a catch-all
 * `route="/*"`, prepares in its place. The outcome is then that `error`, with the first failure's
 * status, for the server's answer; the page shown is ready.
 */
export async function prepareInitialRoutedRuntime(
  runtime: RouteRuntime,
  options: InitialRoutedPreparationOptions = {},
): Promise<RoutedPreparationOutcome> {
  const { serverContext, reusePrepared = false } = options;
  let failure: RoutedPreparationError | undefined;
  for (;;) {
    const outcome = await prepareRoutedMatches(runtime, runtime.route.matches, {
      href: runtime.route.href,
      params: runtime.route.params,
      signal: options.signal ?? serverContext?.request.signal ?? runtime.route.signal,
      reusePrepared,
      ...(serverContext === undefined ? {} : { serverContext }),
    });
    if (outcome.kind !== 'error' || outcome.route === undefined || runtime.skippedRoutes.includes(outcome.route)) {
      return outcome.kind === 'data' && failure !== undefined ? failure : outcome;
    }
    failure ??= outcome;
    runtime.skipRoutes([outcome.route]);
  }
}

function jsonClone(value: unknown): unknown {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) return undefined;
  return JSON.parse(serialized) as unknown;
}

function transportState(
  state: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const transported: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(state)) {
    try {
      const cloned = jsonClone(value);
      if (cloned !== undefined) transported[key] = cloned;
    } catch {
      // The state bag itself is unrestricted. Only its transport boundary is
      // JSON-shaped; server-local keys remain usable during the request.
    }
  }
  return Object.freeze(transported);
}

export function serializeRoutedPreparationState(
  runtime: RouteRuntime,
): SerializedRoutedPreparationState | undefined {
  const values = preparedByRuntime.get(runtime) ?? new Map<string, unknown>();
  const skipped = runtime.skippedRoutes;
  if (values.size === 0 && skipped.length === 0) return undefined;
  const states = cacheStateByRuntime.get(runtime);
  const entries = [...values].map(([id, data]) => {
    let transportedData: unknown;
    try {
      transportedData = jsonClone(data);
    } catch (error) {
      throw new TypeError(
        `auwla: routed preparation '${id}' returned data that cannot be transported`,
        { cause: error },
      );
    }
    return Object.freeze({
      id,
      data: transportedData,
      state: transportState(states?.get(id) ?? {}),
    });
  });
  return Object.freeze({
    version: 1,
    entries: Object.freeze(entries),
    ...(skipped.length === 0 ? {} : { skipped: Object.freeze([...skipped]) }),
  });
}

export function restoreRoutedPreparationState(
  runtime: RouteRuntime,
  serialized: SerializedRoutedPreparationState,
): void {
  if (
    typeof serialized !== 'object' ||
    serialized === null ||
    serialized.version !== 1 ||
    !Array.isArray(serialized.entries)
  ) return;
  let values = preparedByRuntime.get(runtime);
  if (values === undefined) {
    values = new Map();
    preparedByRuntime.set(runtime, values);
  }
  let states = cacheStateByRuntime.get(runtime);
  if (states === undefined) {
    states = new Map();
    cacheStateByRuntime.set(runtime, states);
  }
  for (const entry of serialized.entries) {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      typeof entry.id !== 'string' ||
      typeof entry.state !== 'object' ||
      entry.state === null ||
      Array.isArray(entry.state)
    ) continue;
    values.set(entry.id, entry.data);
    states.set(entry.id, { ...entry.state });
  }
  // The server showed what matches without these routes; the browser adopts the same page.
  const skipped = Array.isArray(serialized.skipped)
    ? serialized.skipped.filter((id): id is string => typeof id === 'string')
    : [];
  if (skipped.length > 0) runtime.skipRoutes(skipped);
}

export function readRoutedPreparation(
  runtime: RouteRuntime,
  id: string,
): unknown {
  const values = preparedByRuntime.get(runtime);
  const match = [...runtime.route.matches].reverse().find(candidate =>
    ((candidate.metadata as RoutedPreparationMetadata | undefined)?.preparations ?? [])
      .includes(id));
  const key = match === undefined ? id : preparationKey(match.id, id);
  if (values?.has(key) !== true) {
    throw new Error(
      `auwla: routed preparation '${id}' was read before it became ready`,
    );
  }
  return values.get(key);
}

/** Server endpoint dispatch. Server-only context is attached here, never serialized. */
export async function invokeServerRoutedPreparation(
  input: {
    readonly id: string;
    readonly href: string;
    readonly params: Readonly<Record<string, string>>;
    readonly state?: Readonly<Record<string, unknown>>;
  },
  context: RoutedServerContext,
): Promise<RoutedPreparationOutcome> {
  const definition = definitions.get(input.id);
  if (definition?.prepare === undefined) {
    throw new Error(`auwla: missing server routed preparation '${input.id}'`);
  }
  const url = new URL(input.href, context.request.url);
  const state: RoutedCacheState = { ...input.state };
  const returned = await definition.prepare(Object.freeze({
    routeState: state,
    params: Object.freeze({ ...input.params }),
    url,
    query: routeQuery(url),
    request: context.request,
    state: context.state,
    platform: context.platform,
    services: context.services,
    signal: context.request.signal,
  }));
  const value = await (
    definition.settle?.(returned, context.request.signal) ??
    returned
  );
  const outcome = await outcomeOf(value, transportState(state));
  return outcome.kind === 'redirect'
    ? {
        kind: 'redirect',
        redirect: {
          ...outcome.redirect,
          to: outcome.redirect.to instanceof URL ? outcome.redirect.to.href : outcome.redirect.to,
        },
      }
    : outcome;
}

// Restoring routed data belongs to preparation, not ordinary URL navigation.
// Data preparation and public construction retain this capability.
installRouteModuleLoader(prepareRouteModules);
installRoutePreparationRunner(createRoutePreparationTransaction);
installRedirectPathResolver(resolveRoutePath);

interface RouterPreparationBridge {
  restoreState?(state: unknown): void;
  pendingState?: unknown;
}

const routerRuntimeBridgeKey = Symbol.for(
  'auwla:router-runtime-bridge',
);
const routedBridgeRealm = globalThis as unknown as Record<PropertyKey, unknown>;
const routedBridgeExisting = routedBridgeRealm[routerRuntimeBridgeKey];
const routedBridge =
  typeof routedBridgeExisting === 'object' && routedBridgeExisting !== null
    ? routedBridgeExisting as RouterPreparationBridge
    : {};
routedBridgeRealm[routerRuntimeBridgeKey] = routedBridge;
routedBridge.restoreState = state => {
  restoreRoutedPreparationState(
    getActiveRouteRuntime(),
    state as SerializedRoutedPreparationState,
  );
};
if (routedBridge.pendingState !== undefined) {
  routedBridge.restoreState(routedBridge.pendingState);
  routedBridge.pendingState = undefined;
}
