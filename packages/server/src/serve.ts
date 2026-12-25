import {
  createRouteMatcher,
  validateRoutePattern,
  validateRoutePatterns,
  type RouteTableMatcher,
} from '@auwla/router';
import {
  createApplicationHandler,
  type ApplicationHandler,
  type RenderPolicy,
  type RenderReport,
  type SsrTarget,
} from './application-handler';
import type {
  RegisteredServerState,
  RegisteredServerPlatform,
  RegisteredServerServices,
  ServerContext,
  ServerHandlerResult,
  ServerMiddleware,
  ServerMiddlewareGroup,
  ServerRoute,
  ServerDispatchOptions,
} from './http-router';
import type { InferSchemaOutput, StandardSchemaV1 } from '@auwla/data';
import {
  createServiceResolver,
  type ServerDefinition,
  type ServerGuard,
} from './define';
import { checkRouteSchemas, isRouteSchemas, withRouteInput, type RouteSchemas } from './route-input';
import type { ServerComponent } from './index';
import type { ServerIntegration } from './integration';
import { bunIdleTimeout, resolveLiveHeartbeatInterval } from './live-heartbeat';
import { bodySizeBytes, DEFAULT_MAX_BODY_SIZE, type BodySize } from './request-body';
import { fetchOf } from './answer';
import { trustedOriginSet } from './request-origin';
import { resolveMaxLiveSessions } from './live-session';
import { LiveBusConnection, type LiveBus } from './live-bus';
import { resolveRequestTimeout } from './request-timeout';
import type { TraceHook } from './trace';

type ServerMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'HEAD'
  | 'OPTIONS';

const ALL_SERVER_METHODS: readonly ServerMethod[] = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
];

/**
 * Auth handler mountable with `app.auth(auth)`. Kept minimal so `@auwla/server`
 * stays decoupled from any specific auth implementation (`@auwla/auth`, etc.).
 */
export interface ServerAuthHandler<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  /** Base route prefix for auth HTTP endpoints such as OAuth callbacks. Default `'/api/auth'`. */
  readonly basePath?: string;
  /** Handle an incoming request under `basePath`. Returning `null` replies with 404. */
  handle(
    context: ServerContext<TLocals, TPlatform, TServices>,
  ): Response | null | Promise<Response | null>;
}

function normalizeAuthBasePath(basePath: string | undefined): string {
  const raw = (basePath ?? '/api/auth').trim().replace(/\/+$/, '');
  if (!raw.startsWith('/') || raw === '/' || raw.includes('*') || raw.includes(':')) {
    throw new TypeError(
      `auwla: app.auth() basePath must be a static non-root path like '/api/auth', got '${basePath ?? ''}'`,
    );
  }
  return validateRoutePattern(raw);
}

type SegmentParams<TSegment extends string> =
  TSegment extends `:${infer TName}`
    ? { readonly [TKey in TName]: string }
    : TSegment extends '*'
      ? { readonly '*': string }
      : Record<string, never>;

export type ServerRouteParams<TPath extends string> =
  string extends TPath
    ? Readonly<Record<string, string>>
    : TPath extends `${infer THead}/${infer TTail}`
      ? SegmentParams<THead> & ServerRouteParams<TTail>
      : SegmentParams<TPath>;

export type ServerRouteContext<
  TPath extends string,
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> = Omit<ServerContext<TLocals, TPlatform, TServices>, 'params'> & {
  readonly params: Readonly<ServerRouteParams<TPath>>;
};

export type ServerRouteHandler<
  TPath extends string,
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> = (
  context: ServerRouteContext<TPath, TLocals, TPlatform, TServices>,
) => ServerHandlerResult | Promise<ServerHandlerResult>;

/** What a route's handler gets for its schemas: each checked part, as its schema gives it. */
type CheckedInput<TPath extends string, TSchemas extends RouteSchemas> = {
  readonly params: TSchemas extends { readonly params: infer TSchema extends StandardSchemaV1 }
    ? InferSchemaOutput<TSchema>
    : Readonly<ServerRouteParams<TPath>>;
} & (TSchemas extends { readonly query: infer TSchema extends StandardSchemaV1 }
  ? { readonly query: InferSchemaOutput<TSchema> }
  : unknown)
& (TSchemas extends { readonly body: infer TSchema extends StandardSchemaV1 }
  ? { readonly body: InferSchemaOutput<TSchema> }
  : unknown);

type CheckedRouteHandler<
  TPath extends string,
  TSchemas extends RouteSchemas,
  TLocals extends object,
  TPlatform,
  TServices extends object,
> = (
  context: Omit<ServerContext<TLocals, TPlatform, TServices>, 'params'> & CheckedInput<TPath, TSchemas>,
) => ServerHandlerResult | Promise<ServerHandlerResult>;

/**
 * `app.get`, `app.post` and the others. After the path come the route's schemas, if it has any,
 * then its middleware, then its handler:
 *
 *     app.post('/notes', { body: NoteInput }, member, ({ body, state }) => …);
 *
 * A guard (`define.guard`) written first types the `state` of what follows it.
 */
export interface ServerRouteMethod<
  TApplication,
  TLocals extends object,
  TPlatform,
  TServices extends object,
> {
  <TPath extends string, TGuarded extends object>(
    path: TPath,
    guard: ServerGuard<TLocals, TGuarded, TPlatform, TServices>,
    ...pipeline: readonly [
      ...middleware: ServerMiddleware<NoInfer<TGuarded>, TPlatform, TServices>[],
      handler: ServerRouteHandler<TPath, NoInfer<TGuarded>, TPlatform, TServices>,
    ]
  ): TApplication;
  <TPath extends string, TSchemas extends RouteSchemas, TGuarded extends object>(
    path: TPath,
    schemas: TSchemas,
    guard: ServerGuard<TLocals, TGuarded, TPlatform, TServices>,
    ...pipeline: readonly [
      ...middleware: ServerMiddleware<NoInfer<TGuarded>, TPlatform, TServices>[],
      handler: CheckedRouteHandler<TPath, TSchemas, NoInfer<TGuarded>, TPlatform, TServices>,
    ]
  ): TApplication;
  <TPath extends string, TSchemas extends RouteSchemas>(
    path: TPath,
    schemas: TSchemas,
    ...pipeline: readonly [
      ...middleware: ServerMiddleware<TLocals, TPlatform, TServices>[],
      handler: CheckedRouteHandler<TPath, TSchemas, TLocals, TPlatform, TServices>,
    ]
  ): TApplication;
  <TPath extends string>(
    path: TPath,
    ...pipeline: readonly [
      ...middleware: ServerMiddleware<TLocals, TPlatform, TServices>[],
      handler: ServerRouteHandler<TPath, TLocals, TPlatform, TServices>,
    ]
  ): TApplication;
}

export interface LiveScalingOptions {
  /** Number of `AuwlaLiveHost` Durable Object shards per partition on Cloudflare Workers (default `1`). */
  readonly shards?: number;
  /** Optional tenant/workspace partition derived from each request. */
  readonly partition?: (request: Request) => string | undefined;
  /**
   * How `AuwlaWebSocketHost` Durable Objects are addressed on Cloudflare Workers:
   * - `'per-room'`: routes each WebSocket endpoint + argument set to its own Durable Object.
   * - `(request) => string | undefined`: custom Durable Object host key per WebSocket upgrade.
   * - `'single'` (default): routes all WebSocket rooms in the partition to one Durable Object.
   */
  readonly socketHost?: 'single' | 'per-room' | ((request: Request) => string | undefined);
}

export interface ServeOptions<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  readonly define: ServerDefinition<TLocals, TPlatform, TServices>;
  /** Idle live SSE keep-alive interval in milliseconds; defaults to 15,000. */
  readonly liveHeartbeatInterval?: number;
  /**
   * Other origins whose pages may change data here, like `['https://admin.example.com']`. A server
   * function other than a `get` refuses a call from any other website's page, so that such a page
   * can't act for a signed-in user. Routes such as `app.post` are not checked.
   */
  readonly trustedOrigins?: readonly string[];
  /** The largest request body this server reads, such as `'25mb'`; a larger one answers 413. Default `'10mb'`. */
  readonly maxBodySize?: BodySize;
  /**
   * The server runs behind a proxy that ends HTTPS, such as a load balancer: requests carry the
   * address the browser asked for, from the proxy's `X-Forwarded-Proto` and `X-Forwarded-Host`.
   * Only behind such a proxy, since anyone can send these headers to a server reached directly.
   */
  readonly trustProxy?: boolean;
  /**
   * Live sessions this process keeps open at a time; a tab with live data holds one. Default 5,000.
   * A tab over the limit is told to wait, and keeps trying. Each session holds memory and a connection.
   */
  readonly maxLiveSessions?: number;
  /**
   * Optional scaling and isolation for live data:
   * - `shards`: number of `AuwlaLiveHost` Durable Objects per partition on Cloudflare Workers (default `1`).
   * - `partition`: derives a tenant/workspace partition from each request, routing both Cloudflare DOs
   *   and partitioned `LiveBus` channels (`redisBus`, `postgresBus`, `pgBus`, `memoryBus`) per partition.
   */
  readonly live?: LiveScalingOptions;
  /**
   * For an app that runs as several instances (processes behind a load balancer, a cluster,
   * replicas): the service they share, through which a change made on one reaches the live readers
   * on the others. `redisBus(...)` or `postgresBus(sql)` with the app's own client, or any
   * `{ publish, subscribe }`. Bun and Node socket hosts, including Vercel, also use it to relay room
   * broadcasts. Cloudflare keeps a room's sockets together in a Durable Object.
   */
  readonly bus?: LiveBus;
  /**
   * How long a request may take before the server answers 504, in milliseconds; `0` for no limit.
   * Default 60,000. It bounds the start of the answer, not its body: a live read, a streamed page or
   * a download starts at once and streams as long as it needs. Raise it with `maxBodySize` for large
   * uploads over slow connections.
   */
  readonly requestTimeout?: number;
  readonly state?: (request: Request) => NoInfer<TLocals>;
  readonly platform?: (request: Request) => NoInfer<TPlatform> | undefined;
  /**
   * Handle request errors. For live/generator body failures this observes the
   * original error/context, but its Response cannot replace the selected stream.
   */
  readonly onError?: (
    error: unknown,
    context: ServerContext<TLocals, TPlatform, TServices>,
  ) => Response | Promise<Response>;
  /** Application-wide SSR defaults; `app.ssr(..., policy)` overrides them per root. */
  readonly render?: RenderPolicy;
  /**
   * Observe every SSR page: how it was delivered and how it concluded
   * (data complete, settle timeout, redirect, deadline, abort, or error).
   */
  readonly onRender?: (
    report: RenderReport,
    context: ServerContext<TLocals, TPlatform, TServices>,
  ) => void;
  /**
   * Told about every request, server function call, page render and live read: its request's id,
   * when it started, how long it took and how it ended. Feed OpenTelemetry, logs or metrics from it.
   * Nothing is timed without it.
   */
  readonly onTrace?: TraceHook;
}

export interface ServerApplication<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  fetch(request: Request, options?: ServerDispatchOptions<TLocals, TPlatform, TServices>): Promise<Response>;

  /**
   * Seconds Bun lets a connection stay quiet, read from the default export. Bun's own 10 are less
   * than the heartbeat of a live connection, which it would cut. Other hosts ignore it.
   */
  readonly idleTimeout: number;

  /** `maxBodySize` in bytes, read by Bun from the default export, so that it stops reading a larger body itself. */
  readonly maxRequestBodySize: number;

  use(...middleware: readonly ServerMiddleware<TLocals, TPlatform, TServices>[]): this;
  use(
    path: string,
    ...middleware: readonly ServerMiddleware<TLocals, TPlatform, TServices>[]
  ): this;

  readonly get: ServerRouteMethod<this, TLocals, TPlatform, TServices>;
  readonly post: ServerRouteMethod<this, TLocals, TPlatform, TServices>;
  readonly put: ServerRouteMethod<this, TLocals, TPlatform, TServices>;
  readonly patch: ServerRouteMethod<this, TLocals, TPlatform, TServices>;
  readonly delete: ServerRouteMethod<this, TLocals, TPlatform, TServices>;
  readonly head: ServerRouteMethod<this, TLocals, TPlatform, TServices>;
  readonly options: ServerRouteMethod<this, TLocals, TPlatform, TServices>;

  ssr(component: ServerComponent, policy?: RenderPolicy): this;
  ssr(path: string, component: ServerComponent, policy?: RenderPolicy): this;

  /**
   * Mount an authentication handler (such as one created with `createAuth()` from `@auwla/auth`)
   * on its `basePath` (default `'/api/auth'`) and `${basePath}/*`.
   */
  auth(handler: ServerAuthHandler<TLocals, TPlatform, TServices>): this;
}

interface SsrRegistration extends SsrTarget {
  readonly id: string;
  readonly path: string;
}

interface InstallableServerApplication<
  TLocals extends object,
  TPlatform,
  TServices extends object,
> extends ServerApplication<TLocals, TPlatform, TServices> {
  installServerFunctions(
    routes: readonly ServerRoute<TLocals, TPlatform, TServices>[],
  ): void;
  installDocumentTemplate(template: string): void;
  installIntegration(integration: ServerIntegration): void;
}

/**
 * Create one composable Web application. Registration methods validate and
 * retain declarations; the proven router/renderer engine is rebuilt lazily
 * before the next request.
 */
export function serve<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
>(
  options: ServeOptions<
    TLocals,
    TPlatform,
    TServices
  >,
): ServerApplication<TLocals, TPlatform, TServices> {
  const liveHeartbeatInterval = resolveLiveHeartbeatInterval(options.liveHeartbeatInterval);
  const trustedOrigins = trustedOriginSet(options.trustedOrigins);
  const maxBodySize = bodySizeBytes(options.maxBodySize ?? DEFAULT_MAX_BODY_SIZE);
  const maxLiveSessions = resolveMaxLiveSessions(options.maxLiveSessions);
  const requestTimeout = resolveRequestTimeout(options.requestTimeout);
  const middleware: ServerMiddleware<TLocals, TPlatform, TServices>[] = [];
  const groups: ServerMiddlewareGroup<TLocals, TPlatform, TServices>[] = [];
  const routes: ServerRoute<TLocals, TPlatform, TServices>[] = [];
  const ssr: SsrRegistration[] = [];
  let fallback: SsrTarget | undefined;
  let ssrMatcher: RouteTableMatcher | undefined;
  let installedServerFunctions: readonly ServerRoute<
    TLocals,
    TPlatform,
    TServices
  >[] = [];
  let documentTemplate: string | undefined;
  let integration: ServerIntegration | undefined;
  let current: ApplicationHandler | undefined;
  let dirty = true;

  const invalidate = (): void => {
    dirty = true;
  };

  const busConnection = options.bus === undefined ? undefined : new LiveBusConnection(options.bus);
  const livePartition = options.live?.partition;
  const resolveDefinedServices = createServiceResolver(
    options.define,
    busConnection,
    invalidate,
  );

  const rebuildSsrMatcher = (): void => {
    validateRoutePatterns(ssr.map(entry => ({
      id: entry.id,
      pattern: entry.path,
    })));
    ssrMatcher = ssr.length === 0
      ? undefined
      : createRouteMatcher(ssr.map(entry => ({
          id: entry.id,
          pattern: entry.path,
        })));
  };

  const resolveApp = (
    context: ServerContext<TLocals, TPlatform, TServices>,
  ): SsrTarget | undefined => {
    const match = ssrMatcher?.match(context.url.pathname);
    if (match !== null && match !== undefined) {
      return ssr[Number(match.id)];
    }
    return fallback;
  };

  const resolveServices = async (): Promise<TServices> => {
    return await resolveDefinedServices() as TServices;
  };

  const handler = async (): Promise<ApplicationHandler> => {
    while (dirty || current === undefined) {
      dirty = false;
      const services = await resolveServices();
      if (dirty) continue;
      const next = createApplicationHandler({
        ...(documentTemplate === undefined ? {} : { documentTemplate }),
        resolveDocumentTemplate: integration?.document,
        resolveAsset: integration?.assets,
        ...(integration?.routeStyles === undefined ? {} : { routeStyles: integration.routeStyles }),
        ...(integration?.base === undefined ? {} : { base: integration.base }),
        ...(integration === undefined ? {} : { applicationBase: integration.base ?? '/' }),
        ...(fallback === undefined && ssr.length === 0 ? {} : { resolveApp }),
        middleware,
        groups,
        routes: [...installedServerFunctions, ...routes],
        createState: options.state,
        createPlatform: options.platform,
        services,
        onError: options.onError,
        liveHeartbeatInterval,
        trustedOrigins,
        maxBodySize,
        trustProxy: options.trustProxy === true,
        maxLiveSessions,
        ...(livePartition === undefined ? {} : { livePartition }),
        ...(busConnection === undefined || livePartition === undefined ? {} : {
          acquireLivePartition: (request: Request) => busConnection.acquirePartition(livePartition(request)),
        }),
        requestTimeout,
        render: options.render,
        onRender: options.onRender,
        ...(options.onTrace === undefined ? {} : { onTrace: options.onTrace }),
      });
      current = next;
      return next;
    }
    return current!;
  };

  /** `app.get`, `app.post`, …: `ServerRouteMethod` types what it is given. */
  const routeMethod = (method: ServerMethod) => ((path: string, ...given: readonly unknown[]) => {
    const schemas = isRouteSchemas(given[0]) ? given[0] : undefined;
    if (schemas !== undefined) checkRouteSchemas(method, path, schemas);
    const pipeline = schemas === undefined ? given : given.slice(1);
    if (pipeline.length === 0) {
      throw new TypeError(
        `auwla: ${method} route '${path}' requires a handler`,
      );
    }
    if (!pipeline.every(step => typeof step === 'function')) {
      throw new TypeError(
        `auwla: ${method} route '${path}' takes its schemas first, then middleware and a handler, which are functions`,
      );
    }
    const routeHandler = pipeline[pipeline.length - 1] as ServerRoute<TLocals, TPlatform, TServices>['handler'];
    routes.push({
      method,
      path: validateRoutePattern(path),
      middleware: Object.freeze(pipeline.slice(0, -1) as ServerMiddleware<TLocals, TPlatform, TServices>[]),
      handler: schemas === undefined ? routeHandler : withRouteInput(schemas, routeHandler),
    });
    invalidate();
    return application;
  }) as ServerRouteMethod<InstallableServerApplication<TLocals, TPlatform, TServices>, TLocals, TPlatform, TServices>;

  const application: InstallableServerApplication<
    TLocals,
    TPlatform,
    TServices
  > = {
    // Built already, except for the first request and after a change to the routes or services.
    fetch: fetchOf((request: Request, dispatchOptions?: ServerDispatchOptions<TLocals, TPlatform, TServices>) =>
      dirty || current === undefined
        ? handler().then((built) => built(request, dispatchOptions))
        : current(request, dispatchOptions)),

    idleTimeout: bunIdleTimeout(liveHeartbeatInterval),

    maxRequestBodySize: maxBodySize,

    use(
      first: string | ServerMiddleware<TLocals, TPlatform, TServices>,
      ...rest: readonly ServerMiddleware<TLocals, TPlatform, TServices>[]
    ) {
      if (typeof first === 'string') {
        if (rest.length === 0) {
          throw new TypeError(
            `auwla: app.use('${first}') requires at least one middleware`,
          );
        }
        groups.push({
          path: validateRoutePattern(first),
          middleware: Object.freeze([...rest]),
        });
      } else {
        middleware.push(first, ...rest);
      }
      invalidate();
      return application;
    },

    get: routeMethod('GET'),
    post: routeMethod('POST'),
    put: routeMethod('PUT'),
    patch: routeMethod('PATCH'),
    delete: routeMethod('DELETE'),
    head: routeMethod('HEAD'),
    options: routeMethod('OPTIONS'),

    ssr(
      pathOrComponent: string | ServerComponent,
      componentOrPolicy?: ServerComponent | RenderPolicy,
      policy?: RenderPolicy,
    ) {
      if (typeof pathOrComponent === 'function') {
        if (fallback !== undefined) {
          throw new TypeError('auwla: app.ssr() fallback is already registered');
        }
        fallback = {
          component: pathOrComponent,
          policy: Object.freeze({ ...(componentOrPolicy as RenderPolicy | undefined) }),
        };
      } else {
        if (typeof componentOrPolicy !== 'function') {
          throw new TypeError(
            `auwla: app.ssr('${pathOrComponent}') requires a component`,
          );
        }
        const registration: SsrRegistration = {
          id: String(ssr.length),
          path: validateRoutePattern(pathOrComponent),
          component: componentOrPolicy,
          policy: Object.freeze({ ...policy }),
        };
        ssr.push(registration);
        try {
          rebuildSsrMatcher();
        } catch (error) {
          ssr.pop();
          rebuildSsrMatcher();
          throw error;
        }
      }
      invalidate();
      return application;
    },

    auth(authHandler) {
      if (authHandler === null || typeof authHandler !== 'object' || typeof authHandler.handle !== 'function') {
        throw new TypeError('auwla: app.auth() requires an auth handler with a handle(context) method');
      }
      const basePath = normalizeAuthBasePath(authHandler.basePath);
      const routeHandler: ServerRouteHandler<string, TLocals, TPlatform, TServices> = async (context) => {
        const response = await authHandler.handle(context);
        if (response !== null && response !== undefined) {
          return response;
        }
        return Response.json({ message: 'Not found.' }, { status: 404 });
      };
      for (const method of ALL_SERVER_METHODS) {
        const route = routeMethod(method);
        route(basePath, routeHandler);
        route(`${basePath}/*`, routeHandler);
      }
      return application;
    },

    installServerFunctions(next) {
      if (next === installedServerFunctions) return;
      installedServerFunctions = next;
      invalidate();
    },

    installDocumentTemplate(next) {
      if (next === documentTemplate) return;
      documentTemplate = next;
      invalidate();
    },

    installIntegration(next) {
      integration = next;
      invalidate();
    },
  };

  return application;
}

export type { RenderPolicy, RenderReport };
