/**
 * Server functions as ordinary router routes. Each definition the compiler discovered becomes a
 * route under `/_fn/`: its arguments are decoded (`server-function-arguments.ts`), and its value
 * is answered in the way the request asks (`x-aw-stream`): a live subscription, a generator
 * stream, a snapshot that stays consistent with its live key, or a plain response with the keys a
 * mutation changed (`x-aw-updates`). A WebSocket function prepares its room instead.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { settled, type Answer } from './answer';
import { generatorResponse, liveHub, liveQueryRejection, liveResponse, scopedLiveKey, type LiveHub, type LiveKey, type LiveStamp } from './live';
import { captureLiveResponse, createLiveSubscription } from './live-session';
import { busOf, currentLivePartition } from './live-bus';
import { LIVE_HEARTBEAT_INTERVAL } from './live-heartbeat';
import { liveAccessOf } from './live-access';
import { traceOf } from './trace';
import { contextWithRequest, HandlerRun } from './http-router';
import { LiveRefreshPool } from './live-refresh';
import { IN_WORKER, liveRefreshIdentity, observedContext } from './live-refresh-identity';
import { formFields, isFormRequest } from './native-forms';
import { socketRoomProbe, socketUpgrade } from './websocket/upgrade';
import {
  bodyArguments,
  isMultipartServerFunction,
  multipartArguments,
  multipartPayload,
  parseBody,
  queryArguments,
  querySchemaInput,
  serverFunctionError,
  unreadableBody,
  ServerFunctionInputError,
  socketArguments,
  validateServerFunctionArguments,
} from './server-function-arguments';
import {
  answerToPage,
  discardServerFunctionValue,
  isOrdinaryValue,
  normalizeHandlerResult,
  PRIVATE_RESPONSE,
  serverFunctionValue,
  SERVER_FUNCTION_ROUTE_KEY,
  streamErrorReporter,
  withHeaders,
  type InternalServerFunctionRoute,
} from './handler-results';
import { InnerRequest, pageRequests } from './inner-request';
import { requestQuery } from './request-path';
import type {
  ServerContext,
  RegisteredServerPlatform,
  RegisteredServerServices,
  RegisteredServerState,
  ServerFunctionRouteDefinition,
  ServerRoute,
  ServerSocketRouteDefinition,
} from './http-router';

const SAFE_CONTEXT_PROPS = new Set(['url', 'params', 'request', 'platform', 'services', 'requestId']);

/**
 * Checks whether a WebSocket `live(context, ...args)` selector is statically independent of
 * middleware-populated `context.state`. Evaluated once per route so canonical room names and
 * aliases on the same endpoint always follow the exact same Cloudflare Durable Object routing rule.
 */
function isStaticallyStateFreeLiveSelector(fn: (...args: never[]) => unknown): boolean {
  const source = Function.prototype.toString.call(fn).trim();
  if (source.includes('[native code]')) return false;
  // Never regex-strip `//` or `/* */` comments from source: strings like `'chat://'` or template
  // literals would be mistaken for comments and could hide a `context.state` access. Leaving
  // comments in place is strictly conservative (can only fall back safely, never split a room).
  const header = /^(?:async\s+)?(?:function(?:\s+[A-Za-z_$][\w$]*)?\s*\(([^)]*)\)|(?:\(([^)]*)\)|([A-Za-z_$][\w$]*))\s*=>|(?:[A-Za-z_$][\w$]*)\s*\(([^)]*)\))/.exec(source);
  if (header === null) return false;

  const singleParam = header[3];
  const paramList = singleParam ?? header[1] ?? header[2] ?? header[4] ?? '';
  const body = source.slice(header[0].length);
  if (/\barguments\b/.test(body)) return false;

  const trimmedParams = paramList.trim();
  if (trimmedParams === '') return true;
  const firstParam = trimmedParams.split(',')[0]!.trim().replace(/=[\s\S]*$/, '').trim();
  // Destructured or rest first parameter (e.g. `({ state })` or `...args`) may read `context.state`.
  if (!/^[A-Za-z_$][\w$]*$/.test(firstParam)) return false;

  const escaped = firstParam.replaceAll('$', '\\$');
  const usage = new RegExp(`(^|[^.\\w$])${escaped}(?![\\w$])`, 'g');
  let match: RegExpExecArray | null;
  while ((match = usage.exec(body)) !== null) {
    const after = body.slice(match.index + match[0].length);
    const propMatch = /^\s*\.\s*([A-Za-z_$][\w$]*)/.exec(after);
    if (propMatch === null || !SAFE_CONTEXT_PROPS.has(propMatch[1]!)) {
      return false;
    }
  }
  return true;
}

/** A generator's values. A `ReadableStream` is async-iterable too, but it is a body to send (`normalizeHandlerResult`). */
/** The 400 for input the client sent wrong. Anything else is a failure, for the router to answer. */
function refusalOf(error: unknown): Response {
  if (error instanceof ServerFunctionInputError) return serverFunctionError(error);
  throw error;
}

function isPromise(value: unknown): value is Promise<unknown> {
  return typeof (value as { readonly then?: unknown } | null | undefined)?.then === 'function';
}

/** A call of a server function while it runs. */
interface FunctionRun<TLocals extends object, TPlatform, TServices extends object> {
  readonly read: LiveRead | undefined;
  readonly cancellable: boolean;
  run: HandlerRun<TLocals, TPlatform, TServices> | undefined;
  stamp: LiveStamp | undefined;
}

interface LiveRead {
  /** The stamp of what is read from here on. */
  start(): LiveStamp;
  /** Whether the key changed since: what was read may be the value before the change. */
  overtaken(): boolean;
  /** Also stops when the reader leaves: a handler may ignore that, or finish much later. */
  stopWith(signal: AbortSignal): void;
  stop(): void;
}

/**
 * One read of a live key by someone who won't hear of its later changes. It must still not answer
 * with the value before a change under a stamp from after it. Subscribing keeps the key's own
 * revision: without that a key follows every change, and an unrelated one would run the read again.
 */
function readOf(hub: LiveHub, key: LiveKey): LiveRead {
  const text = hub.key(key);
  // A listener of its own: the hub tells readers of the same key apart by it.
  const release = hub.subscribe(text, () => {}, key);
  let revision = 0;
  let left: AbortSignal | undefined;
  return {
    start() {
      const stamp = hub.stamp(text);
      revision = stamp.revision;
      return stamp;
    },
    overtaken: () => revision !== hub.stamp(text).revision,
    stopWith(signal) {
      // Its handler has run already, up to where it first waited: an abort during that is over.
      if (signal.aborted) {
        release();
        return;
      }
      left = signal;
      signal.addEventListener('abort', release, { once: true });
    },
    stop() {
      left?.removeEventListener('abort', release);
      release();
    },
  };
}

function isIterable(value: unknown): value is AsyncIterable<unknown> {
  return value !== null && typeof value === 'object' && Symbol.asyncIterator in value && !(value instanceof ReadableStream);
}

/**
 * What a call that doesn't stream gets of a generator. SSR and read preparation consume only one
 * yield. A mutation's stream must run through its generated streaming client, never as a snapshot.
 */
export async function onlyFirst(
  definition: { readonly method: string },
  values: AsyncIterable<unknown>,
  stop: () => void = () => {},
): Promise<Response> {
  const iterator = values[Symbol.asyncIterator]();
  try {
    if (definition.method !== 'GET') {
      return new Response('Mutation streams require their streaming client', { status: 400 });
    }
    const first = await iterator.next();
    if (first.done) throw new Error('Streaming functions must yield an initial value');
    return normalizeHandlerResult(first.value);
  } finally {
    stop();
    void iterator.return?.().catch(() => {});
  }
}

/** A function's value as its response, already saying that it is this person's own (`withCacheControl`). */
function ownResponse(value: unknown, request: Request): Response {
  return pageRequests.has(request) ? answerToPage(value, PRIVATE_RESPONSE) : normalizeHandlerResult(value, PRIVATE_RESPONSE);
}

/** Convert discovered named HTTP functions into ordinary router definitions. */
export function createServerFunctionRoutes<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
>(
  definitions: readonly (
    ServerFunctionRouteDefinition<TLocals, TPlatform, TServices>
    | ServerSocketRouteDefinition<TLocals, TPlatform, TServices>
  )[],
): readonly ServerRoute<TLocals, TPlatform, TServices>[] {
  const runOutsideRequests = AsyncLocalStorage.snapshot?.();
  return definitions.map((definition) => {
    if (!definition.path.startsWith('/_fn/')) {
      throw new TypeError(
        `Server function '${definition.id}' must use the reserved /_fn/ namespace`,
      );
    }
    if (definition.middleware?.some(middleware => typeof middleware !== 'function')) {
      throw new TypeError(`Server function '${definition.id}' middleware must contain functions`);
    }
    if (definition.input !== undefined && (
      definition.input?.['~standard']?.version !== 1 ||
      typeof definition.input?.['~standard']?.validate !== 'function'
    )) {
      throw new TypeError(`Server function '${definition.id}' input must implement Standard Schema v1`);
    }
    if (definition.schemaInput === true && definition.input === undefined) {
      throw new TypeError(`Server function '${definition.id}' schema input requires an input validator`);
    }
    if (definition.input !== undefined && definition.schemaInput !== true) {
      throw new TypeError(`Server function '${definition.id}' input validator requires schema input transport`);
    }
    if (definition.method === 'WEBSOCKET') {
      const stateFreeLive = isStaticallyStateFreeLiveSelector(definition.live as (...args: never[]) => unknown);
      const route: InternalServerFunctionRoute<TLocals, TPlatform, TServices> = {
        [SERVER_FUNCTION_ROUTE_KEY]: true,
        __awSocket: true,
        id: definition.id,
        path: definition.path,
        method: 'GET',
        middleware: definition.middleware,
        async handler(context) {
          const capture = socketUpgrade(context.request);
          const probe = capture === undefined ? socketRoomProbe(context.request) : undefined;
          if (capture === undefined && probe === undefined) {
            return new Response('WebSocket upgrade required', { status: 426, headers: { upgrade: 'websocket' } });
          }

          let args: unknown[] | Response;
          try {
            args = definition.schemaInput
              ? await validateServerFunctionArguments(definition.input!, querySchemaInput(requestQuery(context.request)))
              : socketArguments(context.url, definition.parameters);
          } catch (error) {
            if (error instanceof ServerFunctionInputError) return serverFunctionError(error);
            throw error;
          }
          if (args instanceof Response) return args;

          const hub = liveHub(context.services);
          if (probe !== undefined) {
            if (!stateFreeLive) {
              // This endpoint's `live()` may consult `context.state` (populated by middleware inside
              // the Durable Object). Route EVERY upgrade for this endpoint through the same partition
              // host so canonical names and middleware-resolved aliases never split across two DOs.
              probe.fallback = true;
              return new Response(null, { status: 204 });
            }
            let readState = false;
            const observed = new Proxy(context, {
              get(target, prop, receiver) {
                if (prop === 'state') {
                  readState = true;
                }
                return Reflect.get(target, prop, receiver);
              },
            });
            try {
              const key = hub.key(scopedLiveKey(definition.live(observed, ...args), currentLivePartition()));
              if (readState) {
                probe.fallback = true;
              } else {
                probe.room = JSON.stringify([definition.id, key]);
              }
            } catch {
              probe.fallback = true;
            }
            return new Response(null, { status: 204 });
          }

          const session = await definition.handler(context, ...args);
          if (session instanceof Response) return session;
          if (typeof session?.message !== 'function') {
            throw new TypeError(`WebSocket function '${definition.id}' must return a message handler`);
          }

          // Endpoints can have different message types even when using the same key.
          const key = hub.key(scopedLiveKey(definition.live(context, ...args), currentLivePartition()));
          const access = liveAccessOf(context);
          capture!.prepared = { room: JSON.stringify([definition.id, key]), session, access, bus: busOf(hub) };
          return new Response(null, { status: 204 });
        },
      };
      return route;
    }
    // Live readers share scheduled checks and the read after a change (`live-refresh.ts`).
    const refreshPool = definition.method === 'GET' && definition.live !== undefined ? new LiveRefreshPool() : undefined;
    type Context = ServerContext<TLocals, TPlatform, TServices>;

    /**
     * Answers with `next` once the handler's arguments are read and checked, or with what is wrong
     * with them. A body is waited for once, whatever is then done with it: a step of its own for each
     * of reading, checking and calling was a tenth of what a short write costs (`bench/server`).
     */
    const withArguments = (request: Request, next: (args: unknown[] | Response) => Answer): Answer => {
      const checked = (input: unknown): Answer => {
        const args = validateServerFunctionArguments(definition.input!, input);
        return isPromise(args) ? args.then(next as (args: unknown) => Answer) : next(args);
      };
      if (definition.method === 'GET') {
        return definition.schemaInput === true
          ? checked(querySchemaInput(requestQuery(request)))
          : next(queryArguments(requestQuery(request), definition.parameters));
      }
      if (isMultipartServerFunction(request) || (definition.method === 'POST' && definition.nativeForm === true && isFormRequest(request))) {
        return formArguments(request).then(next, refusalOf);
      }
      const read = (text: string): Answer => {
        try {
          return definition.schemaInput === true ? checked(parseBody(text)) : next(bodyArguments(text, definition.parameters));
        } catch (error) {
          return refusalOf(error);
        }
      };
      const unread = (): Response => {
        try {
          return unreadableBody();
        } catch (error) {
          return refusalOf(error);
        }
      };
      // At once for a request made here, as a page's own are; a browser's body comes after its headers.
      const text = settled(request.text());
      return typeof text === 'string' ? read(text) : (text as Promise<string>).then(read, unread);
    };

    /** The arguments a form sent, by the browser itself or with files in it. */
    const formArguments = async (request: Request): Promise<unknown[] | Response> => {
      const multipart = isMultipartServerFunction(request);
      if (definition.schemaInput !== true) {
        if (multipart) return multipartArguments(request, definition.parameters);
        return definition.parameters.length === 0 ? [] : bodyArguments(await request.text().catch(unreadableBody), definition.parameters);
      }
      if (multipart) return validateServerFunctionArguments(definition.input!, await multipartPayload(request));
      const fields = await request.formData().catch(() => undefined);
      if (fields === undefined) throw new ServerFunctionInputError('Invalid form body');
      return validateServerFunctionArguments(definition.input!, formFields(fields));
    };

    /** Runs the handler once more for a call: the first time, or because its data changed meanwhile. */
    const runHandler = (call: FunctionRun<TLocals, TPlatform, TServices>, context: Context, args: unknown[]): unknown => {
      InnerRequest.checkReader(context.request);
      call.stamp = call.read?.start();
      call.run = call.cancellable ? new HandlerRun(context) : undefined;
      return settled(definition.handler(call.run?.context ?? context, ...args));
    };

    const answerCall = (context: Context, args: unknown[] | Response): Answer => {
      if (args instanceof Response) return args;
      const mode = InnerRequest.streamMode(context.request);
      const key = definition.live === undefined ? undefined : scopedLiveKey(definition.live(context, ...args), currentLivePartition());
      if (key !== undefined && mode === 'live') return answerLive(context, args, key);
      const call: FunctionRun<TLocals, TPlatform, TServices> = {
        read: key === undefined ? undefined : readOf(liveHub(context.services), key),
        // A run of its own only where it may be cancelled apart from the request.
        cancellable: key !== undefined || mode === 'generator' || mode === 'snapshot',
        run: undefined,
        stamp: undefined,
      };
      let value: unknown;
      try {
        value = runHandler(call, context, args);
        if (isPromise(value) || !isOrdinaryValue(value, context) || isIterable(value) || call.read?.overtaken() === true) {
          return answerLater(context, args, call, value, mode);
        }
        if (call.cancellable && definition.method === 'GET') context.request.signal.throwIfAborted();
      } catch (error) {
        call.run?.cancel();
        call.read?.stop();
        throw error;
      }
      call.read?.stop();
      return answerWith(context, args, value, call.stamp);
    };

    /** The rest of a call that has something to wait for, from what its handler returned. */
    const answerLater = async (
      context: Context,
      args: unknown[],
      call: FunctionRun<TLocals, TPlatform, TServices>,
      returned: unknown,
      mode: string | null,
    ): Promise<Response> => {
      let value: unknown;
      call.read?.stopWith(context.request.signal);
      try {
        for (;;) {
          value = isPromise(returned) ? await returned : returned;
          const runContext = call.run?.context ?? context;
          if (!isOrdinaryValue(value, runContext)) value = await serverFunctionValue(value, runContext, context, true);
          // A read nobody waits for stops here. A write is done, whether or not its browser is
          // still there: its live readers must hear of it, in `answerWith`.
          if (call.cancellable && definition.method === 'GET') context.request.signal.throwIfAborted();
          if (call.read?.overtaken() !== true) break;
          call.run?.cancel();
          const discarded = value;
          value = undefined;
          await discardServerFunctionValue(discarded);
          returned = runHandler(call, context, args);
        }
      } catch (error) {
        call.run?.cancel();
        // Preserve the original handler/render failure if cleanup also fails.
        await discardServerFunctionValue(value).catch(() => {});
        throw error;
      } finally {
        call.read?.stop();
      }
      if (!isIterable(value)) return answerWith(context, args, value, call.stamp);
      const stop = () => call.run?.cancel();
      return mode === 'generator'
        ? generatorResponse(context.request, value[Symbol.asyncIterator](), stop, () => announce(context, args), streamErrorReporter(context))
        : onlyFirst(definition, value, stop);
    };

    /** Tells who reads what this call changed: here, then the app's other instances through its bus (`live-bus.ts`). */
    const announce = (context: Context, args: unknown[]): LiveStamp[] => {
      if (definition.updates === undefined) return [];
      const hub = liveHub(context.services);
      const partition = currentLivePartition();
      const changed = definition.updates(context, ...args);
      const stamp = hub.invalidate(changed, undefined, partition);
      // The stamp goes along: a page whose stream is on another instance confirms against it.
      busOf(hub)?.publish([{ key: changed, stamp }], partition);
      return [stamp];
    };

    const answerWith = (context: Context, args: unknown[], value: unknown, stamp: LiveStamp | undefined): Response => {
      const response = ownResponse(value, context.request);
      if (!response.ok || (stamp === undefined && definition.updates === undefined)) return response;
      const stamps = announce(context, args);
      return withHeaders(response, [
        ...(stamps.length > 0 ? [['x-aw-updates', JSON.stringify(stamps)] as const] : []),
        ...(stamp !== undefined ? [['x-aw-live', JSON.stringify(stamp)] as const] : []),
      ]);
    };

    /** A read that stays open and is sent again after each change. */
    const answerLive = (context: Context, args: unknown[], key: LiveKey): Response => {
      const hub = liveHub(context.services);
      const partition = currentLivePartition();
      const liveKey = hub.key(key);
      // A timer's check can run for any reader. This reader's own reads, and the checks it
      // shares with readers whose request is equal, run in the scope its middleware set up.
      // A check for readers whose requests differ runs outside all of them: the handler
      // hasn't read the context's request, and must not find one person's in the async
      // scope either.
      const runInRequest = refreshPool === undefined ? undefined : AsyncLocalStorage.snapshot?.();
      const reads = { request: false, state: false, platform: false };
      const sharedRefresh = refreshPool === undefined || runInRequest === undefined || runOutsideRequests === undefined
        ? undefined
        : {
          pool: refreshPool,
          identity: () => liveRefreshIdentity(liveKey, context, args, reads),
          run: <T>(work: () => T): T => reads.request || reads.platform || IN_WORKER ? runInRequest(work) : runOutsideRequests(work),
        };
      const read = async (signal: AbortSignal) => {
        const request = new Request(context.url, { method: context.request.method, headers: context.request.headers, signal });
        const liveContext = contextWithRequest(context, request);
        const handlerContext = sharedRefresh === undefined ? liveContext : observedContext(context, request, reads);
        const result = await serverFunctionValue(await definition.handler(handlerContext, ...args), liveContext, context);
        if (result instanceof Response) {
          if (!result.ok) throw await liveQueryRejection(result);
          return result.headers.get('content-type')?.includes('json') ? result.json() : result.text();
        }
        return result;
      };
      // Each read is a span of its own when the app traces (`trace.ts`).
      const tracer = traceOf(context);
      const timedRead = tracer === undefined ? read : (signal: AbortSignal) => tracer.time('live', definition.id, () => read(signal));
      const query = (signal: AbortSignal, sharedCheck = false) =>
        runInRequest === undefined || sharedCheck ? timedRead(signal) : runInRequest(timedRead, signal);
      const report = streamErrorReporter(context);
      // The reader's middleware, run again before each later read (`live-access.ts`).
      const access = liveAccessOf(context);
      // On the shared stream, the session takes the subscription; otherwise this request
      // becomes its own live stream.
      const shared = captureLiveResponse(context.request, (run) => createLiveSubscription(
        hub, liveKey, context.request, (signal, sharedCheck) => run(() => query(signal, sharedCheck), signal), report, definition.refresh, sharedRefresh,
        access,
      ));
      if (shared !== undefined) return shared;
      const releasePartition = busOf(hub)?.acquirePartition(partition);
      const response = liveResponse(
        hub, liveKey, context.request, query, report,
        Reflect.get(context, LIVE_HEARTBEAT_INTERVAL) as number | undefined, definition.refresh, sharedRefresh, access,
      );
      if (releasePartition === undefined) return response;
      context.request.signal.addEventListener('abort', releasePartition, { once: true });
      const body = response.body;
      if (body === null) {
        releasePartition();
        return response;
      }
      const reader = body.getReader();
      const tracked = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const next = await reader.read();
          if (next.done) {
            releasePartition();
            controller.close();
            return;
          }
          controller.enqueue(next.value);
        },
        async cancel(reason) {
          releasePartition();
          await reader.cancel(reason);
        },
      });
      return new Response(tracked, { status: response.status, statusText: response.statusText, headers: response.headers });
    };

    const route: InternalServerFunctionRoute<TLocals, TPlatform, TServices> = {
      [SERVER_FUNCTION_ROUTE_KEY]: true,
      __awLive: definition.method === 'GET' && definition.live !== undefined,
      __awNativeForm: definition.method === 'POST' && definition.nativeForm === true,
      ...(definition.method === 'GET' && definition.live === undefined && definition.updates === undefined
        ? {
            __awDirect: {
              id: definition.id,
              path: definition.path,
              parameters: definition.parameters,
              schemaInput: definition.schemaInput === true,
              input: definition.input,
              handler: definition.handler,
            },
          }
        : {}),
      id: definition.id,
      method: definition.method,
      path: definition.path,
      middleware: definition.middleware,
      // Its answer waits for what its arguments and its handler wait for, and for nothing else.
      handler(context) {
        try {
          return withArguments(context.request, args => answerCall(context, args));
        } catch (error) {
          return refusalOf(error);
        }
      },
    };
    return Object.freeze(route);
  });
}
