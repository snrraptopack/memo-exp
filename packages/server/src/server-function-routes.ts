/**
 * Server functions as ordinary router routes. Each definition the compiler discovered becomes a
 * route under `/_fn/`: its arguments are decoded (`server-function-arguments.ts`), and its value
 * is answered in the way the request asks (`x-aw-stream`): a live subscription, a generator
 * stream, a snapshot that stays consistent with its live key, or a plain response with the keys a
 * mutation changed (`x-aw-updates`). A WebSocket function prepares its room instead.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { generatorResponse, liveHub, liveQueryRejection, liveResponse, scopedLiveKey, type LiveStamp } from './live';
import { captureLiveResponse, createLiveSubscription } from './live-session';
import { busOf, currentLivePartition } from './live-bus';
import { LIVE_HEARTBEAT_INTERVAL } from './live-heartbeat';
import { liveAccessOf } from './live-access';
import { traceOf } from './trace';
import { contextWithRequest } from './http-router';
import { LiveRefreshPool } from './live-refresh';
import { IN_WORKER, liveRefreshIdentity, observedContext } from './live-refresh-identity';
import { formFields, isFormRequest } from './native-forms';
import { socketRoomProbe, socketUpgrade } from './websocket/upgrade';
import {
  bodyArguments,
  bodySchemaInput,
  isMultipartServerFunction,
  multipartArguments,
  multipartPayload,
  queryArguments,
  querySchemaInput,
  serverFunctionError,
  ServerFunctionInputError,
  socketArguments,
  validateServerFunctionArguments,
} from './server-function-arguments';
import {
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
import { requestQuery } from './request-path';
import type {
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
function isIterable(value: unknown): value is AsyncIterable<unknown> {
  return value !== null && typeof value === 'object' && Symbol.asyncIterator in value && !(value instanceof ReadableStream);
}

/**
 * What a call that doesn't stream gets of a generator. SSR and read preparation consume only one
 * yield. A mutation's stream must run through its generated streaming client, never as a snapshot.
 */
async function onlyFirst(
  definition: { readonly method: string },
  values: AsyncIterable<unknown>,
  stop: () => void = () => {},
): Promise<unknown> {
  const iterator = values[Symbol.asyncIterator]();
  try {
    if (definition.method !== 'GET') {
      return new Response('Mutation streams require their streaming client', { status: 400 });
    }
    const first = await iterator.next();
    if (first.done) throw new Error('Streaming functions must yield an initial value');
    return first.value;
  } finally {
    stop();
    void iterator.return?.().catch(() => {});
  }
}

/** A function's value as its response, already saying that it is this person's own (`withCacheControl`). */
function ownResponse(value: unknown): Response {
  return normalizeHandlerResult(value, OWN_RESPONSE);
}

const OWN_RESPONSE: Readonly<Record<string, string>> = { 'cache-control': PRIVATE_RESPONSE };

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
    const route: InternalServerFunctionRoute<TLocals, TPlatform, TServices> = {
      [SERVER_FUNCTION_ROUTE_KEY]: true,
      __awLive: definition.method === 'GET' && definition.live !== undefined,
      __awNativeForm: definition.method === 'POST' && definition.nativeForm === true,
      id: definition.id,
      method: definition.method,
      path: definition.path,
      middleware: definition.middleware,
      async handler(context) {
        try {
          const multipart = definition.method !== 'GET' && isMultipartServerFunction(context.request);
          const form = !multipart && definition.method === 'POST' && definition.nativeForm && isFormRequest(context.request);
          let args: unknown[];
          if (definition.schemaInput === true) {
            const fields = form ? await context.request.formData().catch(() => undefined) : undefined;
            if (form && fields === undefined) throw new ServerFunctionInputError('Invalid form body');
            const input = definition.method === 'GET'
              ? querySchemaInput(requestQuery(context.request))
              : multipart ? await multipartPayload(context.request)
              : fields === undefined ? await bodySchemaInput(context.request) : formFields(fields);
            const validated = await validateServerFunctionArguments(definition.input!, input);
            if (validated instanceof Response) return validated;
            args = validated;
          } else {
            args = form && definition.parameters.length === 0 ? [] : definition.method === 'GET'
              ? queryArguments(requestQuery(context.request), definition.parameters)
              : multipart ? await multipartArguments(context.request, definition.parameters)
              : await bodyArguments(context.request, definition.parameters);
          }
          const mode = context.request.headers.get('x-aw-stream');
          if (mode === null && definition.live === undefined && definition.updates === undefined) {
            // An ordinary call: nothing reads it again and it changes no live key. The rest below is
            // for the others.
            context.request.signal.throwIfAborted();
            const result = await definition.handler(context, ...args);
            const value = isOrdinaryValue(result, context) ? result : await serverFunctionValue(result, context, context, true);
            if (!isIterable(value)) return ownResponse(value);
            return await onlyFirst(definition, value);
          }
          const hub = liveHub(context.services);
          const key = definition.live?.(context, ...args);
          const partition = currentLivePartition();
          // Readers here, then the app's other instances through its bus (`live-bus.ts`).
          const update = (): LiveStamp[] => {
            if (definition.updates === undefined) return [];
            const changed = definition.updates(context, ...args);
            const stamp = hub.invalidate(changed, undefined, partition);
            // The stamp goes along: a page whose stream is on another instance confirms against it.
            busOf(hub)?.publish([{ key: changed, stamp }], partition);
            return [stamp];
          };
          if (key !== undefined && mode === 'live') {
            const liveKey = hub.key(scopedLiveKey(key, partition));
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
          }
          let cancellation = new AbortController();
          let value: unknown;
          let snapshotStamp: LiveStamp | undefined;
          // Snapshot reads need the same key-local cursor tracking as SSE reads.
          // Otherwise an unsubscribed key follows the global revision and retries
          // whenever an unrelated query family changes.
          const snapshotKey = key === undefined ? undefined : hub.key(scopedLiveKey(key, partition));
          const releaseSnapshot = snapshotKey === undefined ? undefined : hub.subscribe(snapshotKey, () => {});
          // A handler may ignore its signal or finish much later than the client.
          if (releaseSnapshot) context.request.signal.addEventListener('abort', releaseSnapshot, { once: true });
          try {
            for (;;) {
              context.request.signal.throwIfAborted();
              snapshotStamp = snapshotKey === undefined ? undefined : hub.stamp(snapshotKey);
              const attemptContext = mode === 'generator' || mode === 'snapshot' || snapshotKey !== undefined
                ? contextWithRequest(context, new Request(context.url, { method: context.request.method, headers: context.request.headers, signal: AbortSignal.any([context.request.signal, cancellation.signal]) }))
                : context;
              value = await definition.handler(attemptContext, ...args);
              value = await serverFunctionValue(value, attemptContext, context, true);
              // A read nobody waits for stops here. A write is done, whether or not its browser is
              // still there: its live readers must hear of it, below.
              if (definition.method === 'GET') context.request.signal.throwIfAborted();
              if (snapshotStamp === undefined || snapshotStamp.revision === hub.stamp(snapshotStamp.key).revision) break;
              cancellation.abort();
              const discarded = value;
              value = undefined;
              await discardServerFunctionValue(discarded);
              cancellation = new AbortController();
            }
          } catch (error) {
            cancellation.abort();
            // Preserve the original handler/render failure if cleanup also fails.
            await discardServerFunctionValue(value).catch(() => {});
            throw error;
          } finally {
            if (releaseSnapshot) context.request.signal.removeEventListener('abort', releaseSnapshot);
            releaseSnapshot?.();
          }
          if (isIterable(value)) {
            if (mode !== 'generator') return await onlyFirst(definition, value, () => cancellation.abort());
            const iterator = value[Symbol.asyncIterator]();
            return generatorResponse(context.request, iterator, () => cancellation.abort(), update, streamErrorReporter(context));
          }
          const response = ownResponse(value);
          if (!response.ok) return response;
          const stamps = update();
          return withHeaders(response, [
            ...(stamps.length > 0 ? [['x-aw-updates', JSON.stringify(stamps)] as const] : []),
            ...(snapshotStamp !== undefined ? [['x-aw-live', JSON.stringify(snapshotStamp)] as const] : []),
          ]);
        } catch (error) {
          if (error instanceof ServerFunctionInputError) {
            return serverFunctionError(error);
          }
          throw error;
        }
      },
    };
    return Object.freeze(route);
  });
}
