import {
  createRouteMatcher,
  matchRoutePattern,
  normalizeRoutePath,
  validateRoutePattern,
  validateRoutePatterns,
  type RouteTableMatcher,
} from '@auwla/router';
import {
  invokeServerRoutedPreparation,
  type RoutedServerContext,
} from '@auwla/router/internal';
import type { StandardSchemaV1 } from '@auwla/data';
import type { LiveKey, LiveRefreshPlan } from './live';
import { createLiveSessions, LIVE_SESSION_PATH, resolveMaxLiveSessions } from './live-session';
import type { ServerSocketSession } from './websocket/definition';
import { LIVE_HEARTBEAT_INTERVAL, resolveLiveHeartbeatInterval } from './live-heartbeat';
import { LIVE_ACCESS, type LiveAccessCheck } from './live-access';
import {
  normalizeHandlerResult,
  PRIVATE_RESPONSE,
  reportUnhandledError,
  SERVER_FUNCTION_ROUTE_KEY,
  startFunctionCall,
  withCacheControl,
  type InternalServerFunctionRoute,
} from './handler-results';
import { BodyTooLargeError } from './request-body';
import { hasAddress, requestPath } from './request-path';
import { createTracer, requestIdOf, TRACE, type TraceHook } from './trace';
import { CROSS_ORIGIN_CALL, fromAnotherOrigin } from './request-origin';
import { isServerFunctionPath, missingFunctionResponse } from './missing-function';
import { resolveLivePartition, runWithLivePartition } from './live-bus';
import { socketRoomProbe, socketUpgrade } from './websocket/upgrade';

export { installServerPageFetch } from './handler-results';
export { createServerFunctionRoutes } from './server-function-routes';

/** Framework route used by compiler-extracted server-backed `$routed` work. */
export function invokeRoutedPreparation(
  input: {
    readonly id: string;
    readonly href: string;
    readonly params: Readonly<Record<string, string>>;
    readonly state?: Readonly<Record<string, unknown>>;
  },
  context: RoutedServerContext,
): Promise<unknown> {
  return invokeServerRoutedPreparation(input, context);
}

export type ServerHandlerResult = unknown;

/**
 * Application-owned server types merge into this interface through the
 * generated project declaration. Framework packages must leave it empty.
 */
export interface ServerTypeRegistry {}

type RegisteredApplication = ServerTypeRegistry extends {
  application: infer TApplication;
}
  ? TApplication
  : Record<string, never>;

export type RegisteredServerState = RegisteredApplication extends {
  state: infer TLocals extends object;
}
  ? TLocals
  : Record<string, never>;

export type RegisteredServerPlatform = RegisteredApplication extends {
  platform?: infer TPlatform;
}
  ? TPlatform
  : unknown;

export type RegisteredServerServices = RegisteredApplication extends {
  services: infer TServices extends object;
}
  ? TServices
  : Record<string, never>;

export interface ServerContext<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  readonly request: Request;
  readonly url: URL;
  readonly params: Readonly<Record<string, string>>;
  readonly state: TLocals;
  readonly platform: TPlatform | undefined;
  readonly services: TServices;
  /**
   * The request's id, for logs and traces: the `x-request-id` a proxy sent, or a new random one
   * (`trace.ts`). A page's calls to its own server functions share it.
   */
  readonly requestId: string;
}

/**
 * The context with another request, such as one with its own abort signal. Spelled out rather than
 * spread: a spread would read `requestId`, and make one for a request that never asks for it.
 */
export function contextWithRequest<TLocals extends object, TPlatform, TServices extends object>(
  context: ServerContext<TLocals, TPlatform, TServices>,
  request: Request,
): ServerContext<TLocals, TPlatform, TServices> {
  return {
    request,
    url: context.url,
    params: context.params,
    state: context.state,
    platform: context.platform,
    services: context.services,
    get requestId() { return context.requestId; },
  };
}

export type ServerHandler<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> = (
  context: ServerContext<TLocals, TPlatform, TServices>,
) => ServerHandlerResult | Promise<ServerHandlerResult>;

export type ServerMiddleware<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> = (
  context: ServerContext<TLocals, TPlatform, TServices>,
  next: () => Promise<Response>,
) => Response | Promise<Response>;

export interface ServerRoute<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  readonly id?: string;
  readonly method: string | readonly string[];
  readonly path: string;
  readonly middleware?: readonly ServerMiddleware<TLocals, TPlatform, TServices>[];
  readonly handler: ServerHandler<TLocals, TPlatform, TServices>;
}

export type ServerFunctionQueryKind =
  | 'string'
  | 'number'
  | 'boolean'
  | 'string[]'
  | 'number[]'
  | 'boolean[]';

export interface ServerFunctionRouteParameter {
  readonly name: string;
  readonly optional: boolean;
  readonly queryKind?: ServerFunctionQueryKind;
}

export interface ServerFunctionRouteDefinition<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  readonly id: string;
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: `/_fn/${string}`;
  /** The schema owns one transported value passed after context. */
  readonly schemaInput?: boolean;
  readonly nativeForm?: boolean;
  readonly parameters: readonly ServerFunctionRouteParameter[];
  readonly middleware?: readonly ServerMiddleware<TLocals, TPlatform, TServices>[];
  /** Validates one transport value after request middleware. */
  readonly input?: StandardSchemaV1;
  readonly live?: (context: ServerContext<TLocals, TPlatform, TServices>, ...args: unknown[]) => LiveKey;
  readonly updates?: (context: ServerContext<TLocals, TPlatform, TServices>, ...args: unknown[]) => LiveKey;
  /** How often a live read is checked while someone reads it: milliseconds, or a callback choosing from each result. */
  readonly refresh?: LiveRefreshPlan;
  readonly handler: (
    context: ServerContext<TLocals, TPlatform, TServices>,
    ...args: unknown[]
  ) => ServerHandlerResult | Promise<ServerHandlerResult>;
}

export interface ServerSocketRouteDefinition<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> extends Omit<ServerFunctionRouteDefinition<TLocals, TPlatform, TServices>, 'method' | 'handler' | 'live' | 'updates' | 'refresh'> {
  readonly method: 'WEBSOCKET';
  readonly live: (context: ServerContext<TLocals, TPlatform, TServices>, ...args: unknown[]) => LiveKey;
  readonly handler: (
    context: ServerContext<TLocals, TPlatform, TServices>,
    ...args: unknown[]
  ) => ServerSocketSession<unknown> | Response | Promise<ServerSocketSession<unknown> | Response>;
}

export interface ServerMiddlewareGroup<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  readonly path: string;
  readonly middleware: readonly ServerMiddleware<TLocals, TPlatform, TServices>[];
}

export interface ServerDispatchOptions<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  /** Reuse request-owned state for a derived in-memory dispatch. */
  readonly state?: TLocals;
  readonly platform?: TPlatform;
  readonly services?: TServices;
  /** The request id of the request an in-memory dispatch is made for. */
  readonly requestId?: string;
}

export interface ServerRouterOptions<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  readonly routes: readonly ServerRoute<TLocals, TPlatform, TServices>[];
  readonly middleware?: readonly ServerMiddleware<TLocals, TPlatform, TServices>[];
  readonly groups?: readonly ServerMiddlewareGroup<TLocals, TPlatform, TServices>[];
  readonly createState?: (request: Request) => TLocals;
  readonly createPlatform?: (request: Request) => TPlatform | undefined;
  readonly services?: TServices;
  /**
   * Runs around every request's middleware: the application's own request scope
   * (`application-handler.ts`). `kind` spares it from finding the route again.
   */
  readonly enclose?: (
    context: ServerContext<TLocals, TPlatform, TServices>,
    next: () => Promise<Response>,
    kind: RouteKind,
  ) => Promise<Response>;
  /** Handles paths that have no HTTP route, such as an application page fallback. */
  readonly fallback?: ServerHandler<TLocals, TPlatform, TServices>;
  /** Idle live SSE keep-alive interval in milliseconds; defaults to 15,000. */
  readonly liveHeartbeatInterval?: number;
  /** Other origins whose pages may call this application's server functions (`trustedOriginSet`). */
  readonly trustedOrigins?: ReadonlySet<string>;
  /** Live sessions open at a time, one per tab. Default 5,000. */
  readonly maxLiveSessions?: number;
  /** Optional tenant/workspace partition derived from each incoming request. */
  readonly livePartition?: (request: Request) => string | undefined;
  /** Acquire/release a bus partition subscription while a live session is active. */
  readonly acquireLivePartition?: (request: Request) => () => void;
  /** Told about every request, server function call and live read (`trace.ts`). */
  readonly onTrace?: TraceHook;
  readonly onError?: (
    error: unknown,
    context: ServerContext<TLocals, TPlatform, TServices>,
  ) => Response | Promise<Response>;
}

export interface ServerRouter<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  readonly fetch: (request: Request) => Promise<Response>;
  dispatch(
    request: Request,
    options?: ServerDispatchOptions<TLocals, TPlatform, TServices>,
  ): Promise<Response>;
  matches(pathname: string, method: string): boolean;
  allowedMethods(pathname: string): readonly string[];
}

/** A server function, server-backed `$routed` work, or anything else: the author's route, a page, a 404. */
export type RouteKind = 'function' | 'routed' | 'other';

interface PreparedRoute<TLocals extends object, TPlatform, TServices extends object> {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly middleware: readonly ServerMiddleware<TLocals, TPlatform, TServices>[];
  readonly handler: ServerHandler<TLocals, TPlatform, TServices>;
  /** The handler's value, as the response it makes. */
  readonly answer: (context: ServerContext<TLocals, TPlatform, TServices>) => Promise<Response>;
  readonly kind: RouteKind;
  /** A route only this application's own pages call: a server function or `$routed` work. */
  readonly ownPages: boolean;
  /** A live server function or a WebSocket: what it opens checks access again (`live-access.ts`). */
  readonly checksAccess: boolean;
  /** A server function's id, which names its calls in a trace. */
  readonly functionId: string | undefined;
}

interface PreparedGroup<TLocals extends object, TPlatform, TServices extends object> {
  readonly path: string;
  readonly depth: number;
  readonly order: number;
  readonly middleware: readonly ServerMiddleware<TLocals, TPlatform, TServices>[];
}

interface RouteSelection<TLocals extends object, TPlatform, TServices extends object> {
  readonly route: PreparedRoute<TLocals, TPlatform, TServices>;
  readonly params: Readonly<Record<string, string>>;
}

interface MethodMatch<TLocals extends object, TPlatform, TServices extends object> {
  readonly route: PreparedRoute<TLocals, TPlatform, TServices>;
  readonly params: Readonly<Record<string, string>>;
}

/** Where the browser asks for server-backed `$routed` work (the compiler's registry declares the route). */
const ROUTED_PATH = '/_aw/routed';
const METHOD_TOKEN =/^[!#$%&'*+.^_`|~0-9A-Z-]+$/;
const EMPTY_PARAMS: Readonly<Record<string, string>> = Object.freeze(
  Object.create(null) as Record<string, string>,
);
const NO_METHODS: readonly string[] = Object.freeze([]);
const DEFAULT_METHOD_ORDER = [
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
];
function normalizeMethod(method: string): string {
  if (DEFAULT_METHOD_ORDER.includes(method)) return method;
  const normalized = method.toUpperCase();
  if (normalized === '' || !METHOD_TOKEN.test(normalized)) {
    throw new TypeError(`Invalid HTTP method '${method}'`);
  }
  return normalized;
}

function methodsFor(route: {
  readonly method: string | readonly string[];
  readonly path: string;
}): readonly string[] {
  const methods = typeof route.method === 'string'
    ? [route.method]
    : route.method;
  if (methods.length === 0) {
    throw new TypeError(`Route '${route.path}' must declare at least one HTTP method`);
  }
  return Object.freeze([...new Set(methods.map(normalizeMethod))]);
}

function runMiddleware<
  TLocals extends object,
  TPlatform,
  TServices extends object,
>(
  middleware: readonly ServerMiddleware<TLocals, TPlatform, TServices>[],
  terminal: (
    context: ServerContext<TLocals, TPlatform, TServices>,
  ) => Promise<Response>,
  context: ServerContext<TLocals, TPlatform, TServices>,
): Promise<Response> {
  if (middleware.length === 0) return terminal(context);
  let activeIndex = -1;
  // Not an async function: each layer would add promises of its own to every request.
  const run = (index: number): Promise<Response> => {
    if (index <= activeIndex) {
      return Promise.reject(new Error('Server middleware called next() more than once'));
    }
    activeIndex = index;
    const current = middleware[index];
    if (current === undefined) return terminal(context);
    try {
      return Promise.resolve(current(context, () => run(index + 1)));
    } catch (error) {
      return Promise.reject(error);
    }
  };
  return run(0);
}

/**
 * What a handler answers. One that returns its value at once is answered at once, without the
 * promises an `await` of it would add.
 */
function answerOf<TContext>(handler: (context: TContext) => unknown): (context: TContext) => Promise<Response> {
  return (context) => {
    try {
      const value = handler(context);
      return typeof (value as { then?: unknown } | null | undefined)?.then === 'function'
        ? Promise.resolve(value).then((settled) => normalizeHandlerResult(settled))
        : Promise.resolve(normalizeHandlerResult(value));
    } catch (error) {
      return Promise.reject(error);
    }
  };
}

function methodRank(method: string): number {
  const index = DEFAULT_METHOD_ORDER.indexOf(method);
  return index === -1 ? DEFAULT_METHOD_ORDER.length : index;
}

function sortMethods(left: string, right: string): number {
  const rank = methodRank(left) - methodRank(right);
  return rank === 0 ? left.localeCompare(right) : rank;
}

function withoutBody(response: Response): Response {
  // Cancelling the discarded body stops any work still producing it, such
  // as a streamed SSR render.
  void response.body?.cancel().catch(() => {});
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/**
 * Create a portable method-aware HTTP dispatcher over Web Request/Response.
 * Rendering and filesystem discovery deliberately live above this layer.
 */
export function createServerRouter<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
>(
  options: ServerRouterOptions<TLocals, TPlatform, TServices>,
): ServerRouter<TLocals, TPlatform, TServices> {
  const { enclose } = options;
  const liveHeartbeatInterval = resolveLiveHeartbeatInterval(options.liveHeartbeatInterval);
  // The live hub belongs to the router's services, even when the router has
  // no configured services. Request-specific data belongs in state.
  const defaultServices = options.services ?? Object.freeze(Object.create(null)) as TServices;
  const routesByMethod = new Map<
    string,
    PreparedRoute<TLocals, TPlatform, TServices>[]
  >();
  const routesById = new Map<
    string,
    PreparedRoute<TLocals, TPlatform, TServices>
  >();
  const livePaths=new Set<string>();
  const liveSessions=createLiveSessions(path=>livePaths.has(path),(request,platform)=>dispatch(request,
    platform===undefined?{}:{platform:platform as TPlatform}),liveHeartbeatInterval,options.trustedOrigins,
    resolveMaxLiveSessions(options.maxLiveSessions),options.acquireLivePartition,options.livePartition);

  for (let routeIndex = 0; routeIndex < options.routes.length; routeIndex++) {
    const declared = options.routes[routeIndex]!;
    const path = validateRoutePattern(declared.path);
    if(path===LIVE_SESSION_PATH)throw new TypeError(`Route '${path}' uses the reserved live transport namespace`);
    const internal = declared as InternalServerFunctionRoute<
      TLocals,
      TPlatform,
      TServices
    >;
    if(internal.__awLive===true)livePaths.add(path);
    if (
      isServerFunctionPath(path) &&
      internal[SERVER_FUNCTION_ROUTE_KEY] !== true
    ) {
      throw new TypeError(
        `Route '${path}' uses the reserved server-function namespace '/_fn/*'`,
      );
    }
    const routeMethods = methodsFor(declared);
    for (const method of routeMethods) {
      const id = `${routeIndex}:${method}:${declared.id ?? path}`;
      const route: PreparedRoute<TLocals, TPlatform, TServices> = Object.freeze({
        id,
        method,
        path,
        middleware: Object.freeze([...(declared.middleware ?? [])]),
        handler: declared.handler,
        answer: answerOf(declared.handler),
        kind: internal[SERVER_FUNCTION_ROUTE_KEY] === true ? 'function' : path === ROUTED_PATH ? 'routed' : 'other',
        ownPages: internal[SERVER_FUNCTION_ROUTE_KEY] === true || path === ROUTED_PATH,
        checksAccess: internal.__awLive === true || internal.__awSocket === true,
        functionId: internal[SERVER_FUNCTION_ROUTE_KEY] === true ? declared.id ?? path : undefined,
      });
      let methodRoutes = routesByMethod.get(method);
      if (methodRoutes === undefined) {
        methodRoutes = [];
        routesByMethod.set(method, methodRoutes);
      }
      methodRoutes.push(route);
      routesById.set(id, route);
    }
  }

  const staticRoutes = new Map<
    string,
    Map<string, PreparedRoute<TLocals, TPlatform, TServices>>
  >();
  const dynamicMatchers = new Map<string, RouteTableMatcher>();
  for (const [method, routes] of routesByMethod) {
    const definitions = routes.map(route => ({
      id: route.id,
      pattern: route.path,
    }));
    try {
      validateRoutePatterns(definitions);
    } catch (error) {
      throw new TypeError(`Invalid ${method} route table`, { cause: error });
    }
    const staticMethodRoutes = new Map<
      string,
      PreparedRoute<TLocals, TPlatform, TServices>
    >();
    const dynamicDefinitions: typeof definitions = [];
    for (let index = 0; index < routes.length; index++) {
      const route = routes[index]!;
      if (route.path.includes(':') || route.path.includes('*')) {
        dynamicDefinitions.push(definitions[index]!);
      } else {
        staticMethodRoutes.set(route.path, route);
      }
    }
    if (staticMethodRoutes.size > 0) staticRoutes.set(method, staticMethodRoutes);
    if (dynamicDefinitions.length > 0) {
      dynamicMatchers.set(method, createRouteMatcher(dynamicDefinitions));
    }
  }

  const groups: readonly PreparedGroup<TLocals, TPlatform, TServices>[] = Object.freeze(
    (options.groups ?? [])
      .map((group, order) => {
        const path = validateRoutePattern(group.path);
        return Object.freeze({
          path,
          depth: path === '/' ? 0 : path.split('/').length - 1,
          order,
          middleware: Object.freeze([...group.middleware]),
        });
      })
      .sort((left, right) => left.depth - right.depth || left.order - right.order),
  );
  const globalMiddleware = Object.freeze([...(options.middleware ?? [])]);

  function matchMethod(
    pathname: string,
    method: string,
  ): MethodMatch<TLocals, TPlatform, TServices> | null {
    const staticRoute = staticRoutes.get(method)?.get(pathname);
    if (staticRoute !== undefined) {
      return { route: staticRoute, params: EMPTY_PARAMS };
    }
    const dynamic = dynamicMatchers.get(method)?.match(pathname) ?? null;
    if (dynamic === null) return null;
    const route = routesById.get(dynamic.id)!;
    // `/_fn/` is the server functions' alone: a pattern such as `/*` never answers a call to one
    // this server no longer has, which must get `missingFunctionResponse` to reload its page.
    if (route.functionId === undefined && isServerFunctionPath(pathname)) return null;
    return { route, params: dynamic.params };
  }

  function select(
    pathname: string,
    method: string,
  ): RouteSelection<TLocals, TPlatform, TServices> | null {
    const normalizedMethod = normalizeMethod(method);
    const direct = matchMethod(pathname, normalizedMethod);
    if (direct !== null) {
      return {
        route: direct.route,
        params: direct.params,
      };
    }
    if (normalizedMethod !== 'HEAD') return null;
    const get = matchMethod(pathname, 'GET');
    return get === null
      ? null
      : {
          route: get.route,
          params: get.params,
        };
  }

  function allowedMethods(pathname: string): readonly string[] {
    const allowed = new Set<string>();
    for (const method of routesByMethod.keys()) {
      if (matchMethod(pathname, method) === null) continue;
      allowed.add(method);
      if (method === 'GET') allowed.add('HEAD');
    }
    if (allowed.size > 0) allowed.add('OPTIONS');
    return Object.freeze([...allowed].sort(sortMethods));
  }

  function matchingGroups(
    pathname: string,
  ): {
    readonly middleware: readonly ServerMiddleware<TLocals, TPlatform, TServices>[];
    readonly params: Readonly<Record<string, string>>;
  } {
    if (groups.length === 0) {
      return { middleware: globalMiddleware, params: EMPTY_PARAMS };
    }
    const middleware = [...globalMiddleware];
    const params: Record<string, string> = {};
    for (const group of groups) {
      const match = matchRoutePattern(group.path, pathname, { end: false });
      if (match === null) continue;
      middleware.push(...group.middleware);
      for (const [name, value] of Object.entries(match.params)) {
        if (name !== '*') params[name] = value;
      }
    }
    return {
      middleware,
      params: Object.keys(params).length === 0
        ? EMPTY_PARAMS
        : Object.freeze(params),
    };
  }

  /** What runs around a route and the parameters it gets: the same for every request of a static route. */
  interface Pipeline {
    readonly middleware: readonly ServerMiddleware<TLocals, TPlatform, TServices>[];
    readonly params: Readonly<Record<string, string>>;
  }

  const fixedPipelines = new Map<PreparedRoute<TLocals, TPlatform, TServices>, Pipeline>();

  function pipelineFor(pathname: string, selection: RouteSelection<TLocals, TPlatform, TServices> | null): Pipeline {
    if (selection === null) return matchingGroups(pathname);
    const { route } = selection;
    let fixed = fixedPipelines.get(route);
    if (fixed !== undefined) {
      return selection.params === EMPTY_PARAMS ? fixed : { middleware: fixed.middleware, params: selection.params };
    }
    const group = matchingGroups(pathname);
    const pipeline: Pipeline = {
      middleware: route.middleware.length === 0 ? group.middleware : Object.freeze([...group.middleware, ...route.middleware]),
      params: group.params === EMPTY_PARAMS ? selection.params : Object.freeze({ ...group.params, ...selection.params }),
    };
    // A static route has one path, so the same groups match every time. With no groups, only the
    // parameters differ from one request to the next.
    if (selection.params === EMPTY_PARAMS || groups.length === 0) {
      fixed = groups.length === 0 ? { middleware: pipeline.middleware, params: EMPTY_PARAMS } : pipeline;
      fixedPipelines.set(route, fixed);
    }
    return pipeline;
  }

  function dispatch(
    request: Request,
    dispatchOptions: ServerDispatchOptions<TLocals, TPlatform, TServices> = {},
  ): Promise<Response> {
    const { livePartition } = options;
    return livePartition === undefined
      ? dispatchWithinPartition(request, dispatchOptions)
      : dispatchInItsPartition(livePartition, request, dispatchOptions);
  }

  async function dispatchInItsPartition(
    livePartition: (request: Request) => string | undefined,
    request: Request,
    dispatchOptions: ServerDispatchOptions<TLocals, TPlatform, TServices>,
  ): Promise<Response> {
    const partition = resolveLivePartition(livePartition(request));
    return runWithLivePartition(partition, () => dispatchWithinPartition(request, dispatchOptions));
  }

  async function dispatchWithinPartition(
    request: Request,
    dispatchOptions: ServerDispatchOptions<TLocals, TPlatform, TServices> = {},
  ): Promise<Response> {
    // Not from a browser: no URL can be made of what it asked for.
    if (!hasAddress(request)) return new Response('Bad Request', { status: 400 });
    const requestedPath = requestPath(request);
    if (requestedPath === LIVE_SESSION_PATH) return liveSessions.handle(request, dispatchOptions.platform);
    const method = normalizeMethod(request.method);
    // A static route's own path needs no normalizing, which costs more than finding the route.
    const exact = staticRoutes.get(method)?.get(requestedPath);
    const pathname = exact === undefined ? normalizeRoutePath(requestedPath) : requestedPath;
    const selection = exact === undefined ? select(pathname, method) : { route: exact, params: EMPTY_PARAMS };
    // Before any middleware, which may itself act for the user whose cookies came along. A read
    // is left alone: another origin's page can't see the answer unless the author's CORS lets it.
    if (selection?.route.ownPages === true &&
      ((method !== 'GET' && method !== 'HEAD') || socketUpgrade(request) !== undefined || socketRoomProbe(request) !== undefined) &&
      fromAnotherOrigin(request, options.trustedOrigins)) {
      return new Response(CROSS_ORIGIN_CALL, { status: 403 });
    }
    const allowed = selection === null ? allowedMethods(pathname) : NO_METHODS;
    const { middleware, params } = pipelineFor(pathname, selection);
    const state = dispatchOptions.state ?? options.createState?.(request) ??
      (Object.create(null) as TLocals);
    const platform = dispatchOptions.platform ?? options.createPlatform?.(request);
    const services = dispatchOptions.services ?? defaultServices;
    const checksAccess = selection?.route.checksAccess === true;
    // Both made when first read: most handlers read neither. An in-memory dispatch has its page
    // request's id (`trace.ts`).
    let url: URL | undefined;
    let requestId = dispatchOptions.requestId;
    const idOfRequest = (): string => requestId ??= requestIdOf(request);
    const tracer = options.onTrace === undefined ? undefined : createTracer(options.onTrace, idOfRequest);
    const started = tracer === undefined ? 0 : performance.now();
    const contextOf = (current: Request, currentState: TLocals): ServerContext<TLocals, TPlatform, TServices> => {
      const created = {
        request: current,
        get url() { return url ??= new URL(request.url); },
        params,
        state: currentState,
        platform,
        services,
        get requestId() { return idOfRequest(); },
      };
      if (tracer !== undefined) Object.defineProperty(created, TRACE, { value: tracer });
      // A live read checks its access again before each later read (`live-access.ts`): the same
      // middleware, as a new request with these headers and fresh state. Nothing else pays for it.
      if (checksAccess) {
        Object.defineProperty(created, LIVE_HEARTBEAT_INTERVAL, { value: liveHeartbeatInterval });
        Object.defineProperty(created, LIVE_ACCESS, { value: checkAccessAgain });
      }
      // Only a server function answers with a stream the framework produces.
      if (selection?.route.kind === 'function') {
        startFunctionCall(created, async error => {
          // Headers/status are already committed: use onError for server-side
          // observation, discard its replacement response and release its body.
          if (options.onError === undefined) { reportUnhandledError(request, error); return; }
          const response = await options.onError(error, created);
          await response.body?.cancel();
        });
      }
      return Object.freeze(created);
    };
    const enter: typeof runMiddleware<TLocals, TPlatform, TServices> = (layers, last, value) => enclose === undefined
      ? runMiddleware(layers, last, value)
      : enclose(value, () => runMiddleware(layers, last, value), selection?.route.kind ?? 'other');
    const checkAccessAgain: LiveAccessCheck = async (signal) => {
      const again = new Request(request.url, { method: request.method, headers: request.headers, signal });
      let reached = false;
      const answer = await enter(middleware, async () => {
        reached = true;
        return new Response(null, { status: 204 });
      }, contextOf(again, options.createState?.(again) ?? (Object.create(null) as TLocals)));
      if (reached && answer.ok) {
        await answer.body?.cancel();
        return undefined;
      }
      return answer;
    };
    const context = contextOf(request, state);

    let terminal: (
      value: ServerContext<TLocals, TPlatform, TServices>,
    ) => Promise<Response>;
    const functionId = selection?.route.functionId;
    if (selection !== null && tracer !== undefined && functionId !== undefined && request.headers.get('x-aw-stream') !== 'live') {
      // A call, timed to its answer's start. A live read's reads are traced one by one instead.
      terminal = value => tracer.time('function', functionId, async () => normalizeHandlerResult(await selection.route.handler(value)));
    } else if (selection !== null) {
      terminal = selection.route.answer;
    } else if (method === 'OPTIONS' && allowed.length > 0) {
      terminal = async () => new Response(null, {
        status: 204,
        headers: { allow: allowed.join(', ') },
      });
    } else if (allowed.length > 0) {
      terminal = async () => new Response('Method Not Allowed', {
        status: 405,
        headers: { allow: allowed.join(', ') },
      });
    } else if (isServerFunctionPath(pathname)) {
      // Never a page or an asset: a page older than this server called a function it no longer has.
      terminal = async () => missingFunctionResponse(pathname);
    } else if (options.fallback !== undefined) {
      terminal = async value => normalizeHandlerResult(await options.fallback!(value));
    } else {
      terminal = async () => new Response('Not Found', { status: 404 });
    }

    // The request as a whole, once: an in-memory dispatch is part of its page request.
    const traced = (response: Response, error?: unknown): Response => {
      if (tracer === undefined || dispatchOptions.requestId !== undefined) return response;
      const outcome = error !== undefined || response.status >= 500 ? 'error' : 'ok';
      tracer.emit('request', `${method} ${requestedPath}`, started, outcome, error === undefined ? { status: response.status } : { status: response.status, error });
      return response;
    };
    try {
      // A Cloudflare Worker room-probe only resolves `live()` to pick the target Durable Object;
      // route middleware runs once inside that Durable Object so one-use tickets are never spent twice.
      const answer = socketRoomProbe(request) !== undefined
        ? await terminal(context)
        : await enter(middleware, terminal, context);
      // What a server function and `$routed` work answer is this person's own.
      const response = selection?.route.ownPages === true ? withCacheControl(answer, PRIVATE_RESPONSE) : answer;
      return traced(method === 'HEAD' ? withoutBody(response) : response);
    } catch (error) {
      // Not the application's failure: `limitBody`'s caller answers it.
      if (error instanceof BodyTooLargeError) return traced(new Response(null, { status: 413 }));
      if (options.onError === undefined) reportUnhandledError(request, error);
      const response = options.onError === undefined
        ? new Response('Internal Server Error', { status: 500 })
        : await options.onError(error, context);
      return traced(method === 'HEAD' ? withoutBody(response) : response, error);
    }
  }

  return Object.freeze({
    fetch: (request: Request) => dispatch(request),
    dispatch,
    matches(pathname: string, method: string) {
      return select(normalizeRoutePath(pathname), method) !== null;
    },
    allowedMethods(pathname: string) {
      return allowedMethods(normalizeRoutePath(pathname));
    },
  });
}
