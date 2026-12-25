import type { StandardSchemaV1 } from '@auwla/data';
import { promised } from './answer';
import { inDevelopment } from './json-check';
import {
  liveHub,
  liveRefreshMilliseconds,
  type LiveHub,
  type LiveKey,
  type LiveRefresh,
  type LiveRefreshPlan,
} from './live';

export type { LiveRefresh } from './live';
import type { ServerSocketSession } from './websocket/definition';
import { currentLivePartition, type LiveBusConnection } from './live-bus';
import type {
  RegisteredServerServices,
  ServerContext,
  ServerMiddleware,
} from './http-router';

export type ServerFunctionMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

declare const SERVER_FUNCTION_TYPES: unique symbol;

export interface DefinedServerFunction<
  TArguments extends readonly unknown[] = readonly unknown[],
  TResult = unknown,
  TState extends object = object,
  TPlatform = unknown,
  TServices extends object = RegisteredServerServices,
  THandlerArguments extends readonly unknown[] = TArguments,
> {
  readonly [SERVER_FUNCTION_TYPES]?: {
    readonly arguments: TArguments;
    readonly result: TResult;
  };
  readonly method: ServerFunctionMethod;
  readonly handler: (
    context: ServerContext<TState, TPlatform, TServices>,
    ...args: THandlerArguments
  ) => Promise<TResult> | AsyncGenerator<TResult, unknown, unknown>;
  readonly middleware: readonly ServerMiddleware<TState, TPlatform, TServices>[];
  readonly input?: StandardSchemaV1;
  readonly live?: (context: ServerContext<TState, TPlatform, TServices>, ...args: THandlerArguments) => LiveKey;
  readonly updates?: (context: ServerContext<TState, TPlatform, TServices>, ...args: THandlerArguments) => LiveKey;
  /** `refresh`: milliseconds, or the author's callback choosing from each result. */
  readonly refresh?: LiveRefreshPlan;
}

export type ServerFunctionArguments<TFunction> =
  TFunction extends { readonly [SERVER_FUNCTION_TYPES]?: { readonly arguments: infer TArguments } }
    ? TArguments
    : never;

export type ServerFunctionResult<TFunction> =
  TFunction extends { readonly [SERVER_FUNCTION_TYPES]?: { readonly result: infer TResult } }
    ? TResult
    : never;

export interface DefinedServerSocket<
  TArguments extends readonly unknown[],
  TSession extends ServerSocketSession,
  TState extends object,
  TPlatform,
  TServices extends object,
  THandlerArguments extends readonly unknown[] = TArguments,
> {
  readonly [SERVER_FUNCTION_TYPES]?: { readonly arguments: TArguments; readonly result: TSession };
  readonly method: 'WEBSOCKET';
  readonly handler: (
    context: ServerContext<TState, TPlatform, TServices>,
    ...args: THandlerArguments
  ) => TSession | Response | Promise<TSession | Response>;
  readonly middleware: readonly ServerMiddleware<TState, TPlatform, TServices>[];
  readonly input?: StandardSchemaV1;
  readonly live: (
    context: ServerContext<TState, TPlatform, TServices>,
    ...args: THandlerArguments
  ) => LiveKey;
}

type ServerFunctionHandler<
  TState extends object,
  TPlatform,
  TServices extends object,
  TArguments extends readonly unknown[],
  TResult,
> = (
  context: ServerContext<TState, TPlatform, TServices>,
  ...args: TArguments
) => Promise<TResult> | AsyncGenerator<TResult, unknown, unknown>;

type FunctionInvalidation<
  TState extends object,
  TPlatform,
  TServices extends object,
  TArguments extends readonly unknown[],
  TResult = unknown,
> = {
  /** Observe a hierarchical key. Receives context, then the handler's server arguments in positional order. */
  readonly live?: (context: ServerContext<TState, TPlatform, TServices>, ...args: { [K in keyof TArguments]: NoInfer<TArguments[K]> }) => LiveKey;
  /** Invalidate a key and related active queries after success; arguments follow the handler's positional order. */
  readonly updates?: (context: ServerContext<TState, TPlatform, TServices>, ...args: { [K in keyof TArguments]: NoInfer<TArguments[K]> }) => LiveKey;
  /**
   * With `live`: while someone reads it, rerun the read this often on the server, and send
   * readers the result only when it changed. For data another system changes without telling
   * this server. A callback chooses from each reader's last result instead: a duration, or
   * `false` to stop checking until another result arrives (an `updates` key, `define.invalidate`).
   */
  readonly refresh?: LiveRefresh | ((result: NoInfer<Exclude<TResult, Response>>) => LiveRefresh | false);
};

type ServerFunctionVerb = 'get' | 'post' | 'put' | 'patch' | 'delete';

type OneFunctionMethod<THandler> = {
  [TMethod in ServerFunctionVerb]:
    { readonly [TKey in TMethod]: THandler } &
    { readonly [TKey in Exclude<ServerFunctionVerb, TMethod>]?: never };
}[ServerFunctionVerb] & { readonly websocket?: never };

export type ServerFunctionDescriptor<
  TState extends object,
  TPlatform,
  TServices extends object,
  TArguments extends readonly unknown[],
  TResult,
> = {
  readonly middleware?: readonly ServerMiddleware<TState, TPlatform, TServices>[];
  readonly input?: undefined;
} & FunctionInvalidation<TState, TPlatform, TServices, TArguments, TResult> & OneFunctionMethod<ServerFunctionHandler<
  TState,
  TPlatform,
  TServices,
  TArguments,
  TResult
>>;

type SchemaInput<TSchema> =
  TSchema extends StandardSchemaV1<infer TInput, unknown> ? TInput : never;

type SchemaOutput<TSchema> =
  TSchema extends StandardSchemaV1<unknown, infer TOutput> ? TOutput : never;

type SocketDescriptor<
  TState extends object,
  TPlatform,
  TServices extends object,
  TArguments extends readonly unknown[],
  TSession extends ServerSocketSession | Response,
> = {
  readonly websocket: (
    context: ServerContext<TState, TPlatform, TServices>,
    ...args: TArguments
  ) => TSession | Response | Promise<TSession | Response>;
  readonly live: NonNullable<FunctionInvalidation<TState, TPlatform, TServices, TArguments>['live']>;
  readonly middleware?: readonly ServerMiddleware<TState, TPlatform, TServices>[];
  readonly updates?: never;
  readonly refresh?: never;
} & { readonly [Key in ServerFunctionVerb]?: never };

export type ServerFunctionInputDescriptor<
  TState extends object,
  TPlatform,
  TServices extends object,
  TSchema extends StandardSchemaV1,
  TResult,
> = {
  readonly middleware?: readonly ServerMiddleware<TState, TPlatform, TServices>[];
  readonly input: TSchema;
} & FunctionInvalidation<TState, TPlatform, TServices, readonly [input: SchemaOutput<TSchema>], TResult> & OneFunctionMethod<ServerFunctionHandler<
  TState,
  TPlatform,
  TServices,
  readonly [input: SchemaOutput<TSchema>],
  TResult
>>;

export interface DefineServerFunction<
  TState extends object,
  TPlatform,
  TServices extends object,
> {
  <TSchema extends StandardSchemaV1, TSession extends ServerSocketSession | Response>(
    descriptor: SocketDescriptor<TState, TPlatform, TServices, readonly [SchemaOutput<TSchema>], TSession>
      & { readonly input: TSchema },
  ): DefinedServerSocket<readonly [SchemaInput<TSchema>], Exclude<TSession, Response>, TState, TPlatform, TServices, readonly [SchemaOutput<TSchema>]>;
  <TArguments extends readonly unknown[], TSession extends ServerSocketSession | Response>(
    descriptor: SocketDescriptor<TState, TPlatform, TServices, TArguments, TSession>
      & { readonly input?: undefined },
  ): DefinedServerSocket<TArguments, Exclude<TSession, Response>, TState, TPlatform, TServices>;
  <TSchema extends StandardSchemaV1, TResult>(
    descriptor: ServerFunctionInputDescriptor<
      TState,
      TPlatform,
      TServices,
      TSchema,
      TResult
    >,
  ): DefinedServerFunction<
    readonly [input: SchemaInput<TSchema>],
    TResult,
    TState,
    TPlatform,
    TServices,
    readonly [input: SchemaOutput<TSchema>]
  >;
  <TArguments extends readonly unknown[], TResult>(
    descriptor: ServerFunctionDescriptor<
      TState,
      TPlatform,
      TServices,
      TArguments,
      TResult
    >,
  ): DefinedServerFunction<TArguments, TResult, TState, TPlatform, TServices>;
}

export interface ServiceDefinition<
  TName extends string = string,
  TValue = unknown,
> {
  readonly name: TName;
  readonly dependencies: Readonly<Record<string, ServiceDefinition>>;
  readonly create: (
    dependencies: Readonly<Record<string, unknown>>,
  ) => TValue | Promise<TValue>;
}

export type ServiceValue<TService> =
  TService extends ServiceDefinition
    ? Awaited<ReturnType<TService['create']>>
    : never;

type ServiceDependencies = Readonly<Record<string, ServiceDefinition>>;

type ResolvedDependencies<TDependencies extends ServiceDependencies> = {
  readonly [TKey in keyof TDependencies]: ServiceValue<TDependencies[TKey]>;
};

export interface ServiceDescriptor<
  TDependencies extends ServiceDependencies,
  TValue,
> {
  readonly dependencies: TDependencies;
  readonly create: (
    dependencies: ResolvedDependencies<TDependencies>,
  ) => TValue | Promise<TValue>;
}

/**
 * Shared via `Symbol.for` so a dev-server reload or Vite SSR optimizer re-evaluation of
 * `@auwla/server` still recognizes a `define` object created by an earlier module instance.
 */
const SERVER_DEFINITION: unique symbol = Symbol.for('auwla.server-definition') as never;

interface ServerDefinitionRuntime {
  readonly services: Map<string, ServiceDefinition>;
  /** Every service definition ever created by this `define` object (including before HMR reload). */
  readonly ownedServices: WeakSet<ServiceDefinition>;
  /** Notifies active service resolvers to drop cached instances after a dev HMR reload. */
  readonly onServiceReplaced: Set<(name: string) => void>;
  readonly hubs: Set<LiveHub>;
  /** The buses of the apps served with this definition (`serve({ bus })`, `live-bus.ts`). */
  readonly buses: Set<LiveBusConnection>;
}

/**
 * `TState` as a guard leaves it: what the guard returned replaces the fields of the same name. A
 * guard that returns one of several things leaves one of several states. An application without a
 * declared state (its keys are any `string`) has just what its guards found.
 */
export type GuardedState<TState extends object, TAdded> =
  [TAdded] extends [never] ? TState
    : TAdded extends object
      ? string extends keyof TState
        ? TAdded
        : Flat<{ [TKey in keyof TState as TKey extends keyof TAdded ? never : TKey]: TState[TKey] } & TAdded>
      : TState;

/** An intersection written out as one object, as an editor shows it. */
type Flat<TValue> = { [TKey in keyof TValue]: TValue[TKey] } & {};

declare const GUARDED: unique symbol;

/**
 * A check that also says what it proved (`define.guard`). It is a middleware, so it goes wherever
 * one does, and it makes functions whose `state` has what the check found.
 */
export interface ServerGuard<
  TState extends object,
  TGuarded extends object,
  TPlatform,
  TServices extends object,
> {
  (
    context: ServerContext<TState, TPlatform, TServices>,
    next: () => Promise<Response>,
  ): Response | Promise<Response>;
  readonly [GUARDED]?: TGuarded;
  /** `define.function` with this guard before its own middleware. */
  readonly function: DefineServerFunction<TGuarded, TPlatform, TServices>;
  /** A guard that runs after this one, and reads what it found. */
  guard<TAdded extends object | void>(
    check: (context: ServerContext<TGuarded, TPlatform, TServices>) => TAdded | Response | Promise<TAdded | Response>,
  ): ServerGuard<TState, GuardedState<TGuarded, Exclude<TAdded, Response>>, TPlatform, TServices>;
}

type GuardCheck = (context: ServerContext<object, unknown, object>) => unknown;

/**
 * What a guard returns is put on `context.state`; a `Response`, such as `error()`, answers the
 * request instead. A guard runs once for a request however often it is listed: in a folder's
 * `_middleware.ts` and again by the function made with it, its session is looked up once.
 * A live read's later access checks each have a context of their own (`checkAccessAgain` in
 * `http-router.ts`), so the guard runs for every one of them.
 */
function createGuard(
  check: GuardCheck,
  before: ServerMiddleware<object, unknown, object> | undefined,
): ServerGuard<object, object, unknown, object> {
  if (typeof check !== 'function') throw new TypeError('auwla: a guard is given its check, a function');
  const passed = new WeakSet<object>();

  const pass = (context: ServerContext<object, unknown, object>, next: () => Promise<Response>, found: unknown): Response | Promise<Response> => {
    if (found instanceof Response) return found;
    if (typeof found === 'object' && found !== null) Object.assign(context.state, found);
    passed.add(context);
    return next();
  };
  // A check that waits for nothing makes the request wait for nothing (`runMiddleware`).
  const run: ServerMiddleware<object, unknown, object> = (context, next) => {
    if (passed.has(context)) return next();
    const found = check(context);
    return typeof (found as PromiseLike<unknown> | null | undefined)?.then === 'function'
      ? Promise.resolve(found).then(settled => pass(context, next, settled))
      : pass(context, next, found);
  };
  const middleware: ServerMiddleware<object, unknown, object> = before === undefined
    ? run
    : (context, next) => before(context, () => promised(() => run(context, next)));

  const define = createFunctionDefinition<object, unknown, object>([middleware]);
  return Object.freeze(Object.assign(
    ((context, next) => middleware(context, next)) as ServerMiddleware<object, unknown, object>,
    { function: define, guard: (next: GuardCheck) => createGuard(next, middleware) },
  )) as unknown as ServerGuard<object, object, unknown, object>;
}

export interface ServerDefinition<
  TState extends object = Record<string, never>,
  TPlatform = unknown,
  TServices extends object = RegisteredServerServices,
> {
  readonly [SERVER_DEFINITION]: ServerDefinitionRuntime & {
    readonly state?: TState;
    readonly platform?: TPlatform;
    readonly serviceTypes?: TServices;
  };
  readonly function: DefineServerFunction<TState, TPlatform, TServices>;
  /** Invalidate a dependency and its active ancestor/descendant queries after external changes. */
  invalidate(key: LiveKey, options?: { readonly partition?: string }): void;
  middleware<TMiddleware extends ServerMiddleware<TState, TPlatform, TServices>>(
    middleware: TMiddleware,
  ): TMiddleware;
  /**
   * A check before a handler that also types what the handler can count on. Return what it found,
   * which goes on `state`, or a response, such as `error()`, to answer instead:
   *
   *     export const member = define.guard(({ state }) =>
   *       state.session ? { session: state.session } : error({ message: 'Sign in.' }, { status: 401 }));
   *
   *     export const getOrders = member.function({ async get({ state }) { … state.session.userId … } });
   */
  guard<TAdded extends object | void>(
    check: (context: ServerContext<TState, TPlatform, TServices>) => TAdded | Response | Promise<TAdded | Response>,
  ): ServerGuard<TState, GuardedState<TState, Exclude<TAdded, Response>>, TPlatform, TServices>;
  service<TName extends string, TValue>(
    name: TName,
    create: () => TValue | Promise<TValue>,
  ): ServiceDefinition<TName, TValue>;
  service<
    TName extends string,
    TDependencies extends ServiceDependencies,
    TValue,
  >(
    name: TName,
    descriptor: ServiceDescriptor<TDependencies, TValue>,
  ): ServiceDefinition<TName, TValue>;
}

export type DefinitionState<TDefinition> =
  TDefinition extends { readonly [SERVER_DEFINITION]: { readonly state?: infer TState } }
    ? TState
    : never;

export type DefinitionPlatform<TDefinition> =
  TDefinition extends { readonly [SERVER_DEFINITION]: { readonly platform?: infer TPlatform } }
    ? TPlatform
    : never;

function createFunctionDefinition<
  TState extends object,
  TPlatform,
  TServices extends object,
>(
  /** Runs before the function's own middleware: the guard it was made with. */
  first: readonly ServerMiddleware<TState, TPlatform, TServices>[] = [],
): DefineServerFunction<TState, TPlatform, TServices> {
  return (<TArguments extends readonly unknown[], TResult>(
    descriptor:
      | ServerFunctionDescriptor<TState, TPlatform, TServices, TArguments, TResult>
      | ServerFunctionInputDescriptor<TState, TPlatform, TServices, StandardSchemaV1, TResult>
      | (SocketDescriptor<TState, TPlatform, TServices, TArguments, ServerSocketSession>
        & { readonly input?: StandardSchemaV1 }),
  ) => {
    if (typeof descriptor !== 'object' || descriptor === null) {
      throw new TypeError('auwla: define.function() requires an object definition');
    }
    const methods = (['get', 'post', 'put', 'patch', 'delete'] as const)
      .filter(method => Object.hasOwn(descriptor, method));
    if ('websocket' in descriptor) {
      if (methods.length > 0 || typeof descriptor.websocket !== 'function' || 'updates' in descriptor
        || descriptor.websocket.constructor.name === 'AsyncGeneratorFunction'
        || typeof descriptor.live !== 'function') {
        throw new TypeError('auwla: websocket requires one handler and a live key callback');
      }

      return Object.freeze({
        method: 'WEBSOCKET',
        handler: descriptor.websocket,
        middleware: Object.freeze([...first, ...(descriptor.middleware ?? [])]),
        input: descriptor.input,
        live: descriptor.live,
      });
    }
    if (methods.length !== 1) {
      throw new TypeError('auwla: define.function() requires exactly one HTTP method: get, post, put, patch, or delete');
    }
    const method = methods[0]!;
    const handler = descriptor[method];
    if (typeof handler !== 'function') {
      throw new TypeError(`auwla: define.function() '${method}' must be a function`);
    }
    if (descriptor.live !== undefined && (method !== 'get' || descriptor.updates !== undefined ||
      handler.constructor.name === 'AsyncGeneratorFunction')) {
      throw new TypeError('auwla: live requires an ordinary GET handler without updates');
    }
    if (descriptor.updates !== undefined && method === 'get') {
      throw new TypeError('auwla: updates belongs to mutation functions, not GET');
    }
    if ((descriptor.live !== undefined && typeof descriptor.live !== 'function') ||
      (descriptor.updates !== undefined && typeof descriptor.updates !== 'function')) {
      throw new TypeError('auwla: live and updates must be key callbacks');
    }
    if (descriptor.refresh !== undefined && descriptor.live === undefined) {
      throw new TypeError('auwla: refresh needs a live key: it keeps a live read fresh while someone reads it');
    }
    return Object.freeze({
      method: method.toUpperCase() as ServerFunctionMethod,
      handler,
      middleware: Object.freeze([...first, ...(descriptor.middleware ?? [])]),
      ...(descriptor.input === undefined ? {} : { input: descriptor.input }),
      ...(descriptor.live === undefined ? {} : { live: descriptor.live }),
      ...(descriptor.updates === undefined ? {} : { updates: descriptor.updates }),
      ...(descriptor.refresh === undefined ? {} : {
        refresh: typeof descriptor.refresh === 'function'
          ? descriptor.refresh as (result: unknown) => unknown
          : liveRefreshMilliseconds(descriptor.refresh),
      }),
    }) as unknown as DefinedServerFunction<
      TArguments,
      TResult,
      TState,
      TPlatform,
      TServices
    >;
  }) as DefineServerFunction<TState, TPlatform, TServices>;
}

/** Create the one definition object shared by an application's server code. */
export function createDefine<
  TState extends object = Record<string, never>,
  TPlatform = unknown,
  TServices extends object = RegisteredServerServices,
>(): ServerDefinition<TState, TPlatform, TServices> {
  const runtime: ServerDefinitionRuntime = {
    services: new Map(),
    ownedServices: new WeakSet(),
    onServiceReplaced: new Set(),
    hubs: new Set(),
    buses: new Set(),
  };
  const registerService = <TName extends string, TValue>(
    name: TName,
    value: (() => TValue | Promise<TValue>) | ServiceDescriptor<ServiceDependencies, TValue>,
  ): ServiceDefinition<TName, TValue> => {
    if (name.length === 0) {
      throw new TypeError('auwla: define.service() requires a non-empty name');
    }
    const replacing = runtime.services.has(name);
    if (replacing && !inDevelopment()) {
      throw new TypeError(`auwla: service '${name}' is already defined`);
    }
    const descriptor = typeof value === 'function'
      ? { dependencies: Object.freeze({}), create: () => value() }
      : value;
    const service: ServiceDefinition<TName, TValue> = Object.freeze({
      name,
      dependencies: Object.freeze({ ...descriptor.dependencies }),
      create: descriptor.create as ServiceDefinition<TName, TValue>['create'],
    });
    runtime.ownedServices.add(service);
    runtime.services.set(name, service);
    if (replacing) {
      for (const listener of runtime.onServiceReplaced) listener(name);
    }
    return service;
  };
  return Object.freeze({
    [SERVER_DEFINITION]: runtime,
    function: createFunctionDefinition<TState, TPlatform, TServices>(),
    invalidate(key: LiveKey, options?: { readonly partition?: string }) {
      const partition = options?.partition ?? currentLivePartition();
      // Readers on this instance, then the app's other instances through its bus (`live-bus.ts`).
      for (const hub of runtime.hubs) hub.invalidate(key, undefined, partition);
      for (const bus of runtime.buses) bus.publish([{ key }], partition);
    },
    middleware<TMiddleware extends ServerMiddleware<TState, TPlatform, TServices>>(
      middleware: TMiddleware,
    ): TMiddleware {
      return middleware;
    },
    guard: ((check: GuardCheck) => createGuard(check, undefined)) as unknown as
      ServerDefinition<TState, TPlatform, TServices>['guard'],
    service: registerService,
  }) as ServerDefinition<TState, TPlatform, TServices>;
}

/** Build an isolated lazy service cache for one serve() application. */
export function createServiceResolver<
  TState extends object,
  TPlatform,
  TServices extends object,
>(
  definition: ServerDefinition<TState, TPlatform, TServices>,
  bus?: LiveBusConnection,
  onInvalidate?: () => void,
): () => Promise<Record<string, unknown>> {
  const runtime = definition[SERVER_DEFINITION];
  if (bus !== undefined) runtime.buses.add(bus);
  const values = new Map<ServiceDefinition, Promise<unknown>>();
  const resolving: ServiceDefinition[] = [];

  const resolveService = (service: ServiceDefinition): Promise<unknown> => {
    if (!runtime.ownedServices.has(service)) {
      return Promise.reject(new Error(
        `auwla: service dependency '${service.name}' must be registered on the same define object`,
      ));
    }
    // After a dev HMR reload, follow the latest definition registered under this name so
    // dependents that were not themselves edited receive the hot-reloaded service instance.
    const current = runtime.services.get(service.name);
    if (current === undefined) {
      return Promise.reject(new Error(
        `auwla: service dependency '${service.name}' must be registered on the same define object`,
      ));
    }
    const cached = values.get(current);
    if (cached !== undefined) return cached;
    const cycleAt = resolving.indexOf(current);
    if (cycleAt !== -1) {
      const cycle = [...resolving.slice(cycleAt), current]
        .map(item => item.name)
        .join(' -> ');
      return Promise.reject(new Error(`auwla: service dependency cycle: ${cycle}`));
    }
    resolving.push(current);
    const pending = Promise.all(Object.entries(current.dependencies).map(
      async ([name, dependency]) => [name, await resolveService(dependency)] as const,
    )).then(entries => current.create(Object.freeze(Object.fromEntries(entries))));
    resolving.pop();
    values.set(current, pending);
    pending.catch(() => values.delete(current));
    return pending;
  };

  let all: Promise<Record<string, unknown>> | undefined;
  runtime.onServiceReplaced.add((replacedName) => {
    const invalidated = new Set<string>([replacedName]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const [serviceName, definition] of runtime.services) {
        if (invalidated.has(serviceName)) continue;
        if (Object.values(definition.dependencies).some(dependency => invalidated.has(dependency.name))) {
          invalidated.add(serviceName);
          grew = true;
        }
      }
    }
    for (const cached of [...values.keys()]) {
      if (invalidated.has(cached.name)) {
        values.delete(cached);
      }
    }
    all = undefined;
    onInvalidate?.();
  });
  return async () => {
    if (all === undefined) {
      all = Promise.all([...runtime.services].map(
        async ([name, service]) => [name, await resolveService(service)] as const,
      )).then(entries => {
        const services = Object.freeze(Object.fromEntries(entries));
        const hub = liveHub(services);
        hub.onActivity = active => { if (active) runtime.hubs.add(hub); else runtime.hubs.delete(hub); };
        bus?.attach(hub);
        return services;
      });
      all.catch(() => { all = undefined; });
    }
    return all;
  };
}
