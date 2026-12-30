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
  FUNCTION_CALL,
  FunctionCall,
  withCacheControl,
  type DirectServerFunctionRoute,
  type InternalServerFunctionRoute,
} from './handler-results';
import { InnerRequest } from './inner-request';
import { isPending, promised, settled, type Answer } from './answer';
import { BodyTooLargeError } from './request-body';
import type { AnswerLimit } from './request-timeout';
import { hasAddress, requestPath, writtenPath } from './request-path';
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

const LATER = Symbol('auwla:read-later');

/** What a request's context makes of its request when it is first read: most handlers read neither. */
interface ReadLater {
  readonly request: Request;
  url: URL | undefined;
  /** The id, once it was read, or what gives it. Making one is a random number from the system. */
  requestId: string | (() => string) | undefined;
}

function idFor(later: ReadLater): string {
  const { requestId } = later;
  if (typeof requestId === 'string') return requestId;
  return later.requestId = requestId === undefined ? requestIdOf(later.request) : requestId();
}

/**
 * The context a handler gets. `url` and `requestId` are the class's: an object with getters of its own
 * took longer to make than the rest of a request on Node, and left more to collect (`bench/server`).
 * So `{ ...context }` has neither; `contextWithRequest` makes one with another request.
 *
 * Not in private fields, which a `Proxy` of the context, or an object made from it, can't read.
 */
class RequestContext<TLocals extends object, TPlatform, TServices extends object>
implements ServerContext<TLocals, TPlatform, TServices> {
  readonly [LATER]: ReadLater;
  /** What a server function's call keeps, `undefined` for anything else (`handler-results.ts`). */
  readonly [FUNCTION_CALL]: FunctionCall | undefined;

  constructor(
    later: ReadLater,
    readonly request: Request,
    readonly params: Readonly<Record<string, string>>,
    readonly state: TLocals,
    readonly platform: TPlatform | undefined,
    readonly services: TServices,
    functionCall: FunctionCall | undefined,
  ) {
    this[LATER] = later;
    this[FUNCTION_CALL] = functionCall;
  }

  get url(): URL {
    const later = this[LATER];
    return later.url ??= new URL(later.request.url);
  }

  get requestId(): string {
    return idFor(this[LATER]);
  }
}

/** A context made from another one, with a request of its own that is made when it is read. */
class DerivedContext<TLocals extends object, TPlatform, TServices extends object>
implements ServerContext<TLocals, TPlatform, TServices> {
  readonly [LATER]: { readonly from: ServerContext<TLocals, TPlatform, TServices>; request: Request | undefined; readonly makeRequest: () => Request };
  readonly params: Readonly<Record<string, string>>;
  readonly state: TLocals;
  readonly platform: TPlatform | undefined;
  readonly services: TServices;

  constructor(from: ServerContext<TLocals, TPlatform, TServices>, makeRequest: () => Request) {
    this[LATER] = { from, request: undefined, makeRequest };
    this.params = from.params;
    this.state = from.state;
    this.platform = from.platform;
    this.services = from.services;
  }

  get request(): Request {
    const later = this[LATER];
    return later.request ??= later.makeRequest();
  }

  get url(): URL { return this[LATER].from.url; }
  get requestId(): string { return this[LATER].from.requestId; }
}

/** The context with another request, such as one with its own abort signal. */
export function contextWithRequest<TLocals extends object, TPlatform, TServices extends object>(
  context: ServerContext<TLocals, TPlatform, TServices>,
  request: Request,
): ServerContext<TLocals, TPlatform, TServices> {
  return new DerivedContext(context, () => request);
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
  /** The request id of the request an in-memory dispatch is made for, or what gives it when it is read. */
  readonly requestId?: string | (() => string);
  /** The largest body, in bytes, the host itself reads for this request (`application-handler.ts`). */
  readonly hostBodyLimit?: number;
  /** The request's path, where the host matched it to one of the application's own (`fixedPath`). */
  readonly path?: string;
  /** @internal Nesting depth of an in-memory `$fetch` dispatch. */
  readonly dispatchDepth?: number;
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
  readonly scope?: (
    context: ServerContext<TLocals, TPlatform, TServices>,
    kind: RouteKind,
    dispatchDepth?: number,
  ) => RequestScope;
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
  /** `dispatch`, answered at once where nothing was waited for (`answer.ts`), and otherwise within `limit`. */
  answer(
    request: Request,
    options?: ServerDispatchOptions<TLocals, TPlatform, TServices>,
    limit?: AnswerLimit,
  ): Answer;
  matches(pathname: string, method: string): boolean;
  allowedMethods(pathname: string): readonly string[];
  /** @internal Static GET server function eligible for direct in-process SSR invocation. */
  directGet?(pathname: string): DirectServerFunctionRoute<TLocals, TPlatform, TServices> | undefined;
  /** @internal Route an error thrown by a direct in-process SSR server function through `onError` / 500. */
  handleDirectError?(
    request: Request,
    context: ServerContext<TLocals, TPlatform, TServices>,
    error: unknown,
  ): Answer;
}

/**
 * One run of a server function's handler, which can be cancelled apart from its request: when its value
 * is out of date, or it failed with work still going. The handler sees that through its `request`, so
 * both the request and its signal are made only when it reads one.
 */
export class HandlerRun<TLocals extends object, TPlatform, TServices extends object> {
  readonly context: ServerContext<TLocals, TPlatform, TServices>;
  #cancellation: AbortController | undefined;
  #cancelled = false;

  constructor(context: ServerContext<TLocals, TPlatform, TServices>) {
    this.context = new DerivedContext(context, () => {
      this.#cancellation = new AbortController();
      if (this.#cancelled) this.#cancellation.abort();
      return new Request(context.url, {
        method: context.request.method,
        headers: context.request.headers,
        signal: AbortSignal.any([context.request.signal, this.#cancellation.signal]),
      });
    });
  }

  cancel(): void {
    this.#cancelled = true;
    this.#cancellation?.abort();
  }
}

/** An answer that isn't on the ordinary way out, within the limit all the same. */
function withinLimit(request: Request, answer: Answer, limit: AnswerLimit | undefined): Answer {
  return limit !== undefined && isPending(answer) ? limit(request, answer) : answer;
}

/** What the application keeps around one request, from its middleware to its answer. */
export interface RequestScope {
  /** Runs the middleware and what follows inside it. */
  run<TValue>(next: () => TValue): TValue | Promise<Awaited<TValue>>;
  /** Runs one more step of the request inside it, at once. */
  within<TValue>(step: () => TValue): TValue;
  /** Whether the answer, once it is known, has something to wait for, and the wait. */
  holds(): boolean;
  released(): Promise<void>;
  /** The answer is on its way, or there is none. */
  answered(): void;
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
  readonly answer: (context: ServerContext<TLocals, TPlatform, TServices>) => Answer;
  readonly kind: RouteKind;
  /** A route only this application's own pages call: a server function or `$routed` work. */
  readonly ownPages: boolean;
  /** What it opens checks access again (`live-access.ts`): a WebSocket always, a live function when read live. */
  readonly checksAccess: 'always' | 'live' | 'never';
  /** A server function's id, which names its calls in a trace. */
  readonly functionId: string | undefined;
  /** Direct in-process SSR invocation descriptor when eligible (`server-function-routes.ts`). */
  readonly direct: DirectServerFunctionRoute<TLocals, TPlatform, TServices> | undefined;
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
const EMPTY_METHODS: readonly string[] = Object.freeze([]);
const NO_OPTIONS: ServerDispatchOptions<never, never, never> = Object.freeze({});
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
  ) => Answer,
  context: ServerContext<TLocals, TPlatform, TServices>,
): Answer {
  if (middleware.length === 0) return terminal(context);
  let activeIndex = -1;
  // The last answer that was there at once, and the promise `next()` gave of it. A middleware that
  // returns that promise as it got it has waited for nothing, so neither does the request.
  let known: Response | undefined;
  let promiseOfKnown: Promise<Response> | undefined;
  const next = (index: number): Promise<Response> => {
    try {
      const answer = run(index);
      if (isPending(answer)) return answer;
      known = answer;
      return promiseOfKnown = Promise.resolve(answer);
    } catch (error) {
      return Promise.reject(error);
    }
  };
  // Not an async function: each layer would add promises of its own to every request.
  const run = (index: number): Answer => {
    if (index <= activeIndex) {
      throw new Error('Server middleware called next() more than once');
    }
    activeIndex = index;
    const current = middleware[index];
    if (current === undefined) return terminal(context);
    const answer = current(context, () => next(index + 1));
    return answer === promiseOfKnown && answer !== undefined ? known! : answer;
  };
  return run(0);
}

/**
 * What a handler answers. One that returns its value at once is answered at once, without the
 * promises an `await` of it would add.
 */
function answerOf<TContext>(handler: (context: TContext) => unknown): (context: TContext) => Answer {
  return (context) => {
    const value = handled(handler, context);
    return waits(value) ? Promise.resolve(value).then((result) => normalizeHandlerResult(result)) : value;
  };
}

/** Whether what a handler gave is still to come. */
function waits(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as { then?: unknown } | null | undefined)?.then === 'function';
}

/** An author's handler: the response its value makes, or what it waits for, whose value isn't a response yet. */
function handled<TContext>(handler: (context: TContext) => unknown, context: TContext): Response | PromiseLike<unknown> {
  const value = settled(handler(context));
  return waits(value) ? value : normalizeHandlerResult(value);
}

/**
 * The response made of a value that was waited for. A value may have a `toJSON`, which is the author's
 * code, so making it runs inside the request, as its handler did.
 */
function responseOf(value: unknown, scope: RequestScope | undefined): Response {
  if (value instanceof Response) return value;
  return scope === undefined || typeof value !== 'object' || value === null
    ? normalizeHandlerResult(value)
    : scope.within(() => normalizeHandlerResult(value));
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
        // A server function's handler makes its response itself (`server-function-routes.ts`).
        answer: internal[SERVER_FUNCTION_ROUTE_KEY] === true ? declared.handler as (context: ServerContext<TLocals, TPlatform, TServices>) => Answer : answerOf(declared.handler),
        kind: internal[SERVER_FUNCTION_ROUTE_KEY] === true ? 'function' : path === ROUTED_PATH ? 'routed' : 'other',
        ownPages: internal[SERVER_FUNCTION_ROUTE_KEY] === true || path === ROUTED_PATH,
        checksAccess: internal.__awSocket === true ? 'always' : internal.__awLive === true ? 'live' : 'never',
        functionId: internal[SERVER_FUNCTION_ROUTE_KEY] === true ? declared.id ?? path : undefined,
        direct: method === 'GET' ? internal.__awDirect : undefined,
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
  const fallbackAnswer = options.fallback === undefined ? undefined : answerOf(options.fallback);

  // Precompute the set of static GET server functions that have zero middleware, no custom
  // `createState`, no `onTrace`, and no `livePartition` — eligible for direct in-process SSR
  // invocation without Request/Response boxing or child AsyncLocalStorage frames.
  const directGetFunctions = new Map<string, DirectServerFunctionRoute<TLocals, TPlatform, TServices>>();
  if (
    options.onTrace === undefined
    && options.livePartition === undefined
    && options.createState === undefined
    && globalMiddleware.length === 0
  ) {
    const getStatics = staticRoutes.get('GET');
    if (getStatics !== undefined) {
      for (const [pathname, route] of getStatics) {
        if (route.direct !== undefined && route.middleware.length === 0 && matchingGroups(pathname).middleware.length === 0) {
          directGetFunctions.set(pathname, route.direct);
        }
      }
    }
  }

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

  function hasMethod(pathname: string, method: string): boolean {
    if (staticRoutes.get(method)?.has(pathname) === true) return true;
    const dynamic = dynamicMatchers.get(method)?.match(pathname) ?? null;
    if (dynamic === null) return false;
    const route = routesById.get(dynamic.id)!;
    return !(route.functionId === undefined && isServerFunctionPath(pathname));
  }

  function allowedMethods(pathname: string): readonly string[] {
    let allowed: Set<string> | undefined;
    for (const method of routesByMethod.keys()) {
      if (!hasMethod(pathname, method)) continue;
      if (allowed === undefined) allowed = new Set<string>();
      allowed.add(method);
      if (method === 'GET') allowed.add('HEAD');
    }
    if (allowed === undefined) return EMPTY_METHODS;
    allowed.add('OPTIONS');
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
    dispatchOptions?: ServerDispatchOptions<TLocals, TPlatform, TServices>,
  ): Promise<Response> {
    return promised(() => answer(request, dispatchOptions));
  }

  function answer(
    request: Request,
    dispatchOptions: ServerDispatchOptions<TLocals, TPlatform, TServices> = NO_OPTIONS,
    limit?: AnswerLimit,
  ): Answer {
    const { livePartition } = options;
    return livePartition === undefined
      ? answerWithinPartition(request, dispatchOptions, limit)
      : runWithLivePartition(resolveLivePartition(livePartition(request)), () => answerWithinPartition(request, dispatchOptions, limit));
  }

  /** One request on its way through: what its context, its trace and its access checks share. */
  interface Call {
    readonly request: Request;
    readonly method: string;
    readonly requestedPath: string;
    readonly route: PreparedRoute<TLocals, TPlatform, TServices> | undefined;
    readonly middleware: readonly ServerMiddleware<TLocals, TPlatform, TServices>[];
    readonly params: Readonly<Record<string, string>>;
    readonly platform: TPlatform | undefined;
    readonly services: TServices;
    /** Both made when first read: most handlers read neither. */
    url: URL | undefined;
    requestId: string | (() => string) | undefined;
    tracer: ReturnType<typeof createTracer> | undefined;
    /** Whether its trace is a part of its page request's: an in-memory dispatch. */
    readonly inMemory: boolean;
    readonly started: number;
  }

  function answerWithinPartition(
    request: Request,
    dispatchOptions: ServerDispatchOptions<TLocals, TPlatform, TServices>,
    limit: AnswerLimit | undefined,
  ): Answer {
    // Not from a browser: no URL can be made of what it asked for.
    // Where the host matched the path, that is found out by whoever reads the address (`failed`).
    const { path: matched } = dispatchOptions;
    if (matched === undefined && !hasAddress(request)) return new Response('Bad Request', { status: 400 });
    const method = normalizeMethod(request.method);
    // A static route's own path needs no checking or normalizing, which cost more than finding it.
    const written = matched ?? writtenPath(request);
    const exact = written === undefined ? undefined : staticRoutes.get(method)?.get(written);
    const requestedPath = exact === undefined ? requestPath(request, written) : written!;
    if (requestedPath === LIVE_SESSION_PATH) return withinLimit(request, liveSessions.handle(request, dispatchOptions.platform), limit);
    const pathname = exact === undefined ? normalizeRoutePath(requestedPath) : requestedPath;
    const selection = exact === undefined ? select(pathname, method) : { route: exact, params: EMPTY_PARAMS };
    // Before any middleware, which may itself act for the user whose cookies came along. A read
    // is left alone: another origin's page can't see the answer unless the author's CORS lets it.
    if (selection?.route.ownPages === true &&
      ((method !== 'GET' && method !== 'HEAD') || socketUpgrade(request) !== undefined || socketRoomProbe(request) !== undefined) &&
      fromAnotherOrigin(request, options.trustedOrigins)) {
      return new Response(CROSS_ORIGIN_CALL, { status: 403 });
    }
    const { middleware, params } = pipelineFor(pathname, selection);
    const state = dispatchOptions.state ?? options.createState?.(request) ??
      (Object.create(null) as TLocals);
    const call: Call = {
      request,
      method,
      requestedPath,
      route: selection?.route,
      middleware,
      params,
      platform: dispatchOptions.platform ?? options.createPlatform?.(request),
      services: dispatchOptions.services ?? defaultServices,
      url: undefined,
      // An in-memory dispatch has its page request's id (`trace.ts`).
      requestId: dispatchOptions.requestId,
      tracer: undefined,
      inMemory: dispatchOptions.requestId !== undefined,
      started: options.onTrace === undefined ? 0 : performance.now(),
    };
    if (options.onTrace !== undefined) call.tracer = createTracer(options.onTrace, () => idOf(call));
    const context = contextOf(call, request, state);
    const terminal = selection === null ? unmatched(pathname, method) : terminalOf(selection.route, call);

    const scope = options.scope?.(context, call.route?.kind ?? 'other', dispatchOptions.dispatchDepth);
    try {
      // With no middleware waiting for a response, what the author's handler waits for is waited for
      // once, by `finishedLater`, which makes the response.
      const authored = middleware.length === 0 && call.route?.kind === 'other' ? call.route.handler : undefined;
      // A Cloudflare Worker room-probe only resolves `live()` to pick the target Durable Object;
      // route middleware runs once inside that Durable Object so one-use tickets are never spent twice.
      const reached: unknown = socketRoomProbe(request) !== undefined
        ? terminal(context)
        : authored === undefined
          ? enter(call, terminal, context, scope)
          : scope === undefined ? handled(authored, context) : scope.run(() => handled(authored, context));
      if (waits(reached) || scope?.holds() === true) return finishedLater(call, context, scope, reached, limit);
      scope?.answered();
      return finished(call, reached as Response);
    } catch (error) {
      scope?.answered();
      return withinLimit(request, failed(call, context, error), limit);
    }
  }

  /**
   * The rest of a request that waited, in one step after what it waited for: a response, or what an
   * author's handler returned, which is made into one here rather than in a promise of its own.
   */
  function finishedLater(
    call: Call,
    context: ServerContext<TLocals, TPlatform, TServices>,
    scope: RequestScope | undefined,
    reached: unknown,
    limit: AnswerLimit | undefined,
  ): Promise<Response> {
    const fail = (error: unknown): Answer => {
      scope?.answered();
      return failed(call, context, error);
    };
    const finish = (value: unknown): Answer => {
      let response: Response;
      try {
        response = responseOf(value, scope);
      } catch (error) {
        return fail(error);
      }
      return scope?.holds() === true
        ? scope.released().then(() => end(call, context, scope, response))
        : end(call, context, scope, response);
    };
    const answer = Promise.resolve(reached);
    return limit === undefined ? answer.then(finish, fail) : limit(call.request, answer, finish, fail);
  }

  /** The last step of a request that waited, once nothing holds its answer back. */
  function end(
    call: Call,
    context: ServerContext<TLocals, TPlatform, TServices>,
    scope: RequestScope | undefined,
    response: Response,
  ): Answer {
    scope?.answered();
    try {
      return finished(call, response);
    } catch (error) {
      return failed(call, context, error);
    }
  }

  function idOf(call: Call): string {
    return idFor(call);
  }

  function contextOf(call: Call, request: Request, state: TLocals): ServerContext<TLocals, TPlatform, TServices> {
    const { route } = call;
    // Only a server function answers with a stream the framework produces.
    const functionCall = route?.kind === 'function' ? new FunctionCall(call.request, options.onError as never) : undefined;
    const created = new RequestContext(call, request, call.params, state, call.platform, call.services, functionCall);
    if (functionCall !== undefined) functionCall.context = created;
    if (call.tracer !== undefined) Object.defineProperty(created, TRACE, { value: call.tracer });
    // A live read checks its access again before each later read (`live-access.ts`): the same
    // middleware, as a new request with these headers and fresh state. Nothing else pays for it.
    if (route?.checksAccess === 'always' || (route?.checksAccess === 'live' && InnerRequest.streamMode(request) === 'live')) {
      const checkAccess: LiveAccessCheck = (signal) => checkAccessAgain(call, signal);
      Object.defineProperty(created, LIVE_HEARTBEAT_INTERVAL, { value: liveHeartbeatInterval });
      Object.defineProperty(created, LIVE_ACCESS, { value: checkAccess });
    }
    return Object.freeze(created);
  }

  /** A call's middleware, inside the application's own request scope, then `last`. */
  function enter(
    call: Call,
    last: (context: ServerContext<TLocals, TPlatform, TServices>) => Answer,
    context: ServerContext<TLocals, TPlatform, TServices>,
    scope: RequestScope | undefined,
  ): Answer {
    return scope === undefined
      ? runMiddleware(call.middleware, last, context)
      : scope.run(() => runMiddleware(call.middleware, last, context));
  }

  async function checkAccessAgain(call: Call, signal: AbortSignal): Promise<Response | undefined> {
    const { request } = call;
    const again = new Request(request.url, { method: request.method, headers: request.headers, signal });
    const context = contextOf(call, again, options.createState?.(again) ?? (Object.create(null) as TLocals));
    const scope = options.scope?.(context, call.route?.kind ?? 'other');
    let reached = false;
    try {
      const answer = await enter(call, () => {
        reached = true;
        return new Response(null, { status: 204 });
      }, context, scope);
      if (scope?.holds() === true) await scope.released();
      if (!reached || !answer.ok) return answer;
      await answer.body?.cancel();
      return undefined;
    } finally {
      scope?.answered();
    }
  }

  /** What a matched route answers with, after its middleware. */
  function terminalOf(
    route: PreparedRoute<TLocals, TPlatform, TServices>,
    { tracer, request }: Call,
  ): (context: ServerContext<TLocals, TPlatform, TServices>) => Answer {
    const { functionId } = route;
    if (tracer === undefined || functionId === undefined || request.headers.get('x-aw-stream') === 'live') return route.answer;
    // A call, timed to its answer's start. A live read's reads are traced one by one instead.
    return context => tracer.time('function', functionId, async () => normalizeHandlerResult(await route.handler(context)));
  }

  /** What answers a request no route matched, after the middleware of its path. */
  function unmatched(
    pathname: string,
    method: string,
  ): (context: ServerContext<TLocals, TPlatform, TServices>) => Answer {
    const allowed = allowedMethods(pathname);
    if (allowed.length > 0) {
      const headers = { allow: allowed.join(', ') };
      return method === 'OPTIONS'
        ? () => new Response(null, { status: 204, headers })
        : () => new Response('Method Not Allowed', { status: 405, headers });
    }
    // Never a page or an asset: a page older than this server called a function it no longer has.
    if (isServerFunctionPath(pathname)) return () => missingFunctionResponse(pathname);
    if (fallbackAnswer !== undefined) return fallbackAnswer;
    return () => new Response('Not Found', { status: 404 });
  }

  function finished(call: Call, answer: Response): Response {
    // What a server function and `$routed` work answer is this person's own.
    const response = call.route?.ownPages === true ? withCacheControl(answer, PRIVATE_RESPONSE) : answer;
    return traced(call, call.method === 'HEAD' ? withoutBody(response) : response);
  }

  function failed(call: Call, context: ServerContext<TLocals, TPlatform, TServices>, error: unknown): Answer {
    // Not the application's failure: `limitBody`'s caller answers it.
    if (error instanceof BodyTooLargeError) return traced(call, new Response(null, { status: 413 }));
    // Nor is this: something read the URL of a request whose `Host` makes none.
    if (!hasAddress(call.request)) return traced(call, new Response('Bad Request', { status: 400 }));
    const answerTo = (response: Response): Response =>
      traced(call, call.method === 'HEAD' ? withoutBody(response) : response, error);
    if (options.onError === undefined) {
      reportUnhandledError(call.request, error);
      return answerTo(new Response('Internal Server Error', { status: 500 }));
    }
    const response = options.onError(error, context);
    return isPending(response) ? response.then(answerTo) : answerTo(response);
  }

  /** The request as a whole, once: an in-memory dispatch is part of its page request. */
  function traced(call: Call, response: Response, error?: unknown): Response {
    if (call.tracer === undefined || call.inMemory) return response;
    const outcome = error !== undefined || response.status >= 500 ? 'error' : 'ok';
    call.tracer.emit('request', `${call.method} ${call.requestedPath}`, call.started, outcome,
      error === undefined ? { status: response.status } : { status: response.status, error });
    return response;
  }

  return Object.freeze({
    fetch: (request: Request) => dispatch(request),
    dispatch,
    answer,
    matches(pathname: string, method: string) {
      const normalizedMethod = normalizeMethod(method);
      if (staticRoutes.get(normalizedMethod)?.has(pathname) === true) return true;
      return select(normalizeRoutePath(pathname), normalizedMethod) !== null;
    },
    allowedMethods(pathname: string) {
      return allowedMethods(normalizeRoutePath(pathname));
    },
    directGet: directGetFunctions.size === 0 ? undefined : (pathname: string) => directGetFunctions.get(pathname),
    handleDirectError(
      request: Request,
      context: ServerContext<TLocals, TPlatform, TServices>,
      error: unknown,
    ): Answer {
      if (error instanceof BodyTooLargeError) return new Response(null, { status: 413 });
      if (!hasAddress(request)) return new Response('Bad Request', { status: 400 });
      if (options.onError === undefined) {
        reportUnhandledError(request, error);
        return new Response('Internal Server Error', { status: 500 });
      }
      return options.onError(error, context);
    },
  });
}
