/**
 * Internal application request handler.
 *
 * Combines normalized routes, middleware, page rendering, and the
 * same-origin in-memory `$fetch` bridge behind serve().
 */
import { createStorage, rootFactoryStore } from '@auwla/runtime/server';
import { resolveRoutePath } from '@auwla/router';
import { RoutedPreparationRedirectError, withinBasePath } from '@auwla/router/internal';
import { createServerDataRuntime } from '@auwla/data/internal';
import { runWithDataRuntime } from '@auwla/data';
import {
  createServerRouter,
  type RegisteredServerState,
  type RegisteredServerPlatform,
  type RegisteredServerServices,
  type ServerContext,
  type ServerMiddleware,
  type ServerMiddlewareGroup,
  type ServerRoute,
  type ServerRouter,
  type ServerRouterOptions,
  type ServerDispatchOptions,
  type RequestScope,
} from './http-router';
import {
  directAnswerOf,
  FUNCTION_CALL,
  FunctionCall,
  makeServerPageFetch,
  normalizeHandlerResult,
  PRIVATE_RESPONSE,
  serverFunctionValue,
  withCacheControl,
  type DirectServerFunctionRoute,
  type InternalServerFunctionRoute,
} from './handler-results';
import { settled } from './answer';
import { assertNothingLost, hostText, inDevelopment, textResponse } from './json-check';
import { isServerPage } from './page-definition';
import {
  extractDirectGetArguments,
  serverFunctionError,
  ServerFunctionInputError,
} from './server-function-arguments';
import { onlyFirst } from './server-function-routes';
import { fetchInitMeta, forwardedHeaders, hasForwardedHeaders, InnerRequest, pageRequests, signalOf } from './inner-request';
import { renderForDocument } from './render';
import {
  composeDocumentStream,
  loadDocumentTemplate,
  splitDocumentTemplate,
  type DocumentTemplate,
} from './document';
import {
  render,
  type RenderOptions,
  type ServerComponent,
} from './index';
import type { RenderSettlement } from './session';
import { prepareRenderToReadableStream } from './stream';
import type { ServerIntegration } from './integration';
import { withRouteFiles } from './route-styles';
import { withCspNonce, withPageHead } from './page-head';
import { enhancedFormResponse, isFormRequest, submitNativeForm } from './native-forms';
import { bodyTooLarge, limitBody } from './request-body';
import { forwardedRequest } from './forwarded';
import { hasAddress, requestPath } from './request-path';
import { createAnswerLimit } from './request-timeout';
import type { Answer } from './answer';
import { startAfterWork, type AfterWork } from './after';
import { belowBase } from './base-path';
import { traceOf, type TraceEvent, type TraceHook } from './trace';
import { currentLivePartition, resolveLivePartition, runWithLivePartition } from './live-bus';

/**
 * How one SSR root renders and is delivered. Application defaults merge
 * with per-`app.ssr()` overrides.
 */
export interface RenderPolicy {
  /**
   * `resolve` (default) awaits request data; `shell` serializes pending UI;
   * `stream` sends the shell, then each region as its data settles. Buffered
   * delivery settles a `stream` render like `resolve`.
   */
  readonly mode?: RenderOptions['mode'];
  /**
   * Per-request Content Security Policy nonce, in every mode: it goes on the inline scripts
   * `stream` mode sends, on a server page's `<style>` elements, and in
   * `<meta property="csp-nonce">`, from which the browser takes it for the styles it adds.
   */
  readonly nonce?: (request: Request) => string | undefined;
  /** Emit hydration markers and the payload (default `true`). */
  readonly markers?: boolean;
  /** Soft settle budget in ms; delivery without a browser rejects incomplete data. */
  readonly timeout?: number;
  /** Hard budget in ms for the whole render, route preparation included. */
  readonly deadline?: number;
  /**
   * `stream` (default) commits status and headers as soon as route
   * preparation has decided the response (authentication, redirects, routed
   * data), flushes the document head immediately, and streams the
   * application when it completes. `buffer` responds only with the complete
   * document, so any failure can still change the status.
   *
   * With `mode: 'resolve'`, markup and payload are emitted together after
   * success. `mode: 'stream'` sends a complete shell followed by region
   * replacements. Failure after the shell leaves undelivered sources for the
   * browser to fetch; failure before it leaves a client-rendered outlet.
   * Compiler-proven pages without browser code are buffered so incomplete
   * data and render failures remain response errors before headers commit.
   */
  readonly delivery?: 'stream' | 'buffer';
}

export interface SsrTarget {
  readonly component: ServerComponent;
  readonly policy: RenderPolicy;
}

export interface RenderReport {
  readonly url: URL;
  readonly delivery: 'stream' | 'buffer';
  readonly outcome:
    | RenderSettlement['status']
    | 'redirect'
    | 'deadline'
    | 'aborted'
    | 'error';
  /** Time spent waiting for request data in `resolve` mode. */
  readonly settleMs?: number;
  /** Request-relative render duration, preparation through serialization. */
  readonly durationMs: number;
  /** Set when the render did not complete. */
  readonly error?: unknown;
}

export interface ApplicationHandlerOptions<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  readonly resolveApp?: (
    context: ServerContext<TLocals, TPlatform, TServices>,
  ) => SsrTarget | undefined;
  readonly document?: string | URL;
  readonly documentTemplate?: string;
  readonly resolveDocumentTemplate?: (request: Request) => string | undefined | Promise<string | undefined>;
  readonly resolveAsset?: ServerIntegration['assets'];
  /** The stylesheets each lazily loaded route component's chunk brings (`route-styles.ts`). */
  readonly routeStyles?: ServerIntegration['routeStyles'];
  /** The scripts of each such chunk (`route-styles.ts`). */
  readonly routeScripts?: ServerIntegration['routeScripts'];
  readonly middleware?: readonly ServerMiddleware<TLocals, TPlatform, TServices>[];
  readonly routes?: readonly ServerRoute<TLocals, TPlatform, TServices>[];
  readonly groups?: readonly ServerMiddlewareGroup<TLocals, TPlatform, TServices>[];
  readonly render?: RenderPolicy;
  readonly onRender?: (
    report: RenderReport,
    context: ServerContext<TLocals, TPlatform, TServices>,
  ) => void;
  readonly init?: ResponseInit;
  readonly createState?: (request: Request) => TLocals;
  readonly createPlatform?: (request: Request) => TPlatform | undefined;
  readonly services: TServices;
  /** Idle live SSE keep-alive interval in milliseconds; defaults to 15,000. */
  readonly liveHeartbeatInterval?: number;
  /** Other origins whose pages may call this application's server functions. */
  readonly trustedOrigins?: ReadonlySet<string>;
  /** The largest request body, in bytes. */
  readonly maxBodySize?: number;
  /** Read the address the browser asked for from a proxy's `X-Forwarded-*` headers (`forwarded.ts`). */
  readonly trustProxy?: boolean;
  /** Live sessions open at a time, one per tab. */
  readonly maxLiveSessions?: number;
  /** Optional tenant/workspace partition derived from each incoming request. */
  readonly livePartition?: (request: Request) => string | undefined;
  /** Acquire/release a bus partition subscription while a live session is active. */
  readonly acquireLivePartition?: (request: Request) => () => void;
  /** How long a request may take to start its answer, in milliseconds; `0` for no limit (`request-timeout.ts`). */
  readonly requestTimeout?: number;
  /** Told about every request, server function call, page render and live read (`trace.ts`). */
  readonly onTrace?: TraceHook;
  /** The path the application is served below (`/app`), taken off its own endpoints (`base-path.ts`). */
  readonly base?: string;
  /**
   * The base a built application's pages read their routes below: its `base`, or `/`. Set for an
   * application a tool integrated (`integration.ts`); its renders keep it, whatever another
   * application in the process declared. Omitted: the compiled route table's (`RenderOptions.basePath`).
   */
  readonly applicationBase?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly onError?: (
    error: unknown,
    context: ServerContext<TLocals, TPlatform, TServices>,
  ) => Response | Promise<Response>;
}

export type ApplicationHandler = (request: Request, options?: ServerDispatchOptions<object, unknown, object>) => Answer;

interface ActiveServerContext {
  readonly context: ServerContext<object, unknown, object>;
  readonly dispatchDepth: number;
  /** Work for after the answer (`after()`), and whether that came. */
  after?: AfterWork[];
  answeredYet?: boolean;
  /** Sends the answer waits for (`beforeAnswer`): changes on their way to the app's other instances. */
  sending?: Promise<unknown>[];
}

/**
 * How long an answer waits, at most, for its changes to be sent to the app's other instances. A host
 * that freezes or throttles an instance once it has answered (Vercel, Cloud Run, Lambda) would cut
 * a send still running, and `waitUntil` isn't always there to keep it: a Vercel function behind its
 * own listener runs outside Vercel's request context. A bus that takes longer is slow or down; the
 * send then carries on after the answer, as other work does.
 */
export const BEFORE_ANSWER_LIMIT = 2000;

/**
 * Hold this request's answer until `sending` settles, up to `BEFORE_ANSWER_LIMIT`: a live change
 * on its way to the app's other instances (`live-bus.ts`). False outside a request, or once it is
 * answered, where nothing can wait for it.
 */
export function beforeAnswer(sending: Promise<unknown>): boolean {
  const active = activeServerContext.getStore();
  if (active === undefined || active.answeredYet === true) return false;
  (active.sending ??= []).push(sending);
  return true;
}

/** Every send held so far, including any started while waiting, or until the limit. */
async function settleSending(active: ActiveServerContext): Promise<void> {
  const deadline = Date.now() + BEFORE_ANSWER_LIMIT;
  while (active.sending !== undefined && active.sending.length > 0) {
    const batch = active.sending.splice(0);
    const left = deadline - Date.now();
    if (left <= 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, left); });
    await Promise.race([Promise.allSettled(batch), limit]);
    clearTimeout(timer);
  }
}

/**
 * Run `work` once the request is answered, without the browser waiting for it: a receipt to send, a
 * cache to warm, a log to ship (`after.ts`). Workers are kept running for it with `waitUntil`; a built
 * Bun or Node server waits for it before it stops. Outside a request, as in a job, it starts at once.
 */
export function after(work: AfterWork): void {
  const active = activeServerContext.getStore();
  if (active === undefined) {
    startAfterWork([work], undefined);
  } else if (active.answeredYet === true) {
    startAfterWork([work], active.context.platform);
  } else if (active.after !== undefined) {
    active.after.push(work);
  } else {
    active.after = [work];
  }
}

const activeServerContext = createStorage<ActiveServerContext>(
  'auwla:server-context',
);
const MAX_DISPATCH_DEPTH = 8;
const DEFAULT_TIMEOUT = 10_000;
/** A path and query the URL standard keeps as they are written: no other host's, and no `.` or `..` in it. */
const PLAIN_PATH = /^\/(?!\/)(?!.*\/(?:\.|%2e))[\w\-.~!$&()*+,;=:@%/?]*$/i;

function prepareDocument<
  TLocals extends object,
  TPlatform,
  TServices extends object,
>(
  options: ApplicationHandlerOptions<TLocals, TPlatform, TServices>,
): DocumentTemplate | undefined {
  if (options.document !== undefined && options.documentTemplate !== undefined) {
    throw new TypeError(
      'auwla: application handler accepts either a document or documentTemplate, not both',
    );
  }
  const template = options.documentTemplate !== undefined
    ? splitDocumentTemplate(options.documentTemplate)
    : options.document !== undefined
      ? loadDocumentTemplate(options.document)
      : undefined;
  if (
    options.resolveApp !== undefined &&
    template === undefined && options.resolveDocumentTemplate === undefined
  ) {
    throw new TypeError(
      'auwla: SSR requires a document template',
    );
  }
  return template;
}

/** The scope each request runs in: its context, what `after()` and `beforeAnswer` keep, and its own `$fetch`. */
function requestScope<
  TLocals extends object,
  TPlatform,
  TServices extends object,
>(
  requestFetch: (context: ServerContext<TLocals, TPlatform, TServices>) => typeof globalThis.fetch,
): NonNullable<ServerRouterOptions<TLocals, TPlatform, TServices>['scope']> {
  const runRouted = async <TValue>(context: ServerContext<TLocals, TPlatform, TServices>, next: () => TValue): Promise<Awaited<TValue>> => {
    const data = createServerDataRuntime({ fetch: requestFetch(context), baseURL: context.url });
    const cancel = () => data.clear();
    context.request.signal.addEventListener('abort', cancel, { once: true });
    try {
      context.request.signal.throwIfAborted();
      return await runWithDataRuntime(data, async () => next());
    } finally {
      context.request.signal.removeEventListener('abort', cancel);
      data.clear();
    }
  };
  return (context, kind, dispatchDepth) => {
    if (kind === 'function') makeServerPageFetch(context, requestFetch);
    return new ActiveRequest(
      context as unknown as ServerContext<object, unknown, object>,
      dispatchDepth ?? activeServerContext.getStore()?.dispatchDepth ?? 0,
      kind === 'routed' ? (next) => runRouted(context, next) : undefined,
    );
  };
}

/** A request while it is answered. A class, since every request makes one and most use little of it. */
class ActiveRequest implements ActiveServerContext, RequestScope {
  after?: AfterWork[] = undefined;
  answeredYet = false;
  sending?: Promise<unknown>[] = undefined;

  constructor(
    readonly context: ServerContext<object, unknown, object>,
    readonly dispatchDepth: number,
    readonly routed: (<TValue>(next: () => TValue) => Promise<Awaited<TValue>>) | undefined,
  ) {}

  run<TValue>(next: () => TValue): TValue | Promise<Awaited<TValue>> {
    const { routed } = this;
    return routed === undefined ? activeServerContext.run(this, next) : activeServerContext.run(this, () => routed(next));
  }

  within<TValue>(step: () => TValue): TValue {
    return activeServerContext.run(this, step);
  }

  // Changes this request made reach the app's other instances before it answers (`beforeAnswer`).
  holds(): boolean {
    return this.sending !== undefined;
  }

  released(): Promise<void> {
    return settleSending(this);
  }

  answered(): void {
    if (this.answeredYet) return;
    this.answeredYet = true;
    if (this.after !== undefined) startAfterWork(this.after, this.context.platform);
  }
}

const DIRECT_FETCH = Symbol.for('auwla:direct-fetch');
const FETCH_INIT = Symbol.for('auwla:fetch-init');
const DIRECT_SLOT = Symbol('auwla:direct-context');
const EMPTY_DIRECT_PARAMS: Readonly<Record<string, string>> = Object.freeze(
  Object.create(null) as Record<string, string>,
);
const GET_DEFINITION = Object.freeze({ method: 'GET' });

interface DirectCancellationLike {
  readonly signal: AbortSignal;
  readonly aborted: boolean;
}

interface DirectFetchSink {
  onDirect(data: object, text: string): void;
  onResponse(response: Response): void;
  onError(error: unknown): void;
}

type DirectFetchFn = (
  url: string,
  cancellation: DirectCancellationLike,
  sink: DirectFetchSink,
) => false | 'sync' | 'async';

interface DirectContextSlot<TLocals extends object, TPlatform, TServices extends object> {
  readonly parent: ServerContext<TLocals, TPlatform, TServices>;
  readonly relativeUrl: string;
  readonly cancellation: DirectCancellationLike;
  state: TLocals | undefined;
  url: URL | undefined;
  request: Request | undefined;
}

/**
 * Lightweight ServerContext for direct in-process SSR server-function calls.
 * Lazily materializes `state`, `url`, and `request` only when the handler actually reads them,
 * using a symbol slot (no private fields) so Proxy wrappers still work identically.
 * Wires both `parent.request.signal` and the resource's `cancellation.signal` lazily so
 * `resource.abort()` reaches `ctx.request.signal` without allocating an `AbortController`
 * when the handler never reads `ctx.request`.
 */
class DirectServerContext<TLocals extends object, TPlatform, TServices extends object>
implements ServerContext<TLocals, TPlatform, TServices> {
  readonly [DIRECT_SLOT]: DirectContextSlot<TLocals, TPlatform, TServices>;
  readonly params: Readonly<Record<string, string>> = EMPTY_DIRECT_PARAMS;
  readonly platform: TPlatform | undefined;
  readonly services: TServices;

  constructor(
    parent: ServerContext<TLocals, TPlatform, TServices>,
    relativeUrl: string,
    cancellation: DirectCancellationLike,
  ) {
    this[DIRECT_SLOT] = { parent, relativeUrl, cancellation, state: undefined, url: undefined, request: undefined };
    this.platform = parent.platform;
    this.services = parent.services;
  }

  get state(): TLocals {
    const slot = this[DIRECT_SLOT];
    return slot.state ??= Object.create(null) as TLocals;
  }

  get url(): URL {
    const slot = this[DIRECT_SLOT];
    return slot.url ??= new URL(slot.parent.url.origin + slot.relativeUrl);
  }

  get request(): Request {
    const slot = this[DIRECT_SLOT];
    if (slot.request === undefined) {
      const fullUrl = slot.parent.url.origin + slot.relativeUrl;
      const { cancellation } = slot;
      const init: RequestInit & { readonly [FETCH_INIT]: { readonly headers: undefined; readonly cancellation: DirectCancellationLike } } = {
        method: 'GET',
        get signal() { return cancellation.signal; },
        [FETCH_INIT]: { headers: undefined, cancellation },
      };
      let req = InnerRequest.of(fullUrl, slot.parent.request, init);
      if (req === undefined) {
        const headers = hasForwardedHeaders(slot.parent.request)
          ? forwardedHeaders(undefined, slot.parent.request)
          : undefined;
        req = new Request(fullUrl, {
          method: 'GET',
          ...(headers === undefined ? {} : { headers }),
          signal: signalOf([slot.parent.request.signal, cancellation.signal]),
        });
      }
      pageRequests.add(req);
      slot.request = req;
    }
    return slot.request;
  }

  get requestId(): string {
    return this[DIRECT_SLOT].parent.requestId;
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return value !== null && (typeof value === 'object' || typeof value === 'function')
    && typeof (value as { readonly then?: unknown }).then === 'function';
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return value !== null && typeof value === 'object' && Symbol.asyncIterator in value && !(value instanceof ReadableStream);
}

function routerMatches(
  router: ServerRouter<object, unknown, object>,
  pathname: string,
  method: string,
): boolean {
  return router.matches(pathname, method) || router.allowedMethods(pathname).length > 0;
}

function directAbortError(parent: ServerContext<object, unknown, object>, cancellation: DirectCancellationLike): unknown {
  if (parent.request.signal.aborted) {
    return parent.request.signal.reason ?? new DOMException('The operation was aborted', 'AbortError');
  }
  return cancellation.signal.reason ?? new DOMException('The operation was aborted', 'AbortError');
}

function deliverDirect(
  scope: ActiveRequest,
  sink: DirectFetchSink,
  data: object,
  text: string,
): 'sync' | 'async' {
  if (scope.holds()) {
    scope.released().then(
      () => { scope.answered(); sink.onDirect(data, text); },
      error => { scope.answered(); sink.onError(error); },
    );
    return 'async';
  }
  scope.answered();
  sink.onDirect(data, text);
  return 'sync';
}

function deliverResponse(
  scope: ActiveRequest,
  sink: DirectFetchSink,
  response: Response,
): 'sync' | 'async' {
  if (scope.holds()) {
    scope.released().then(
      () => { scope.answered(); sink.onResponse(response); },
      error => { scope.answered(); sink.onError(error); },
    );
    return 'async';
  }
  scope.answered();
  sink.onResponse(response);
  return 'sync';
}

function finishDirectValue<TLocals extends object, TPlatform, TServices extends object>(
  router: ServerRouter<TLocals, TPlatform, TServices>,
  parent: ServerContext<TLocals, TPlatform, TServices>,
  value: unknown,
  ctx: DirectServerContext<TLocals, TPlatform, TServices>,
  direct: DirectServerFunctionRoute<TLocals, TPlatform, TServices>,
  serverFetch: typeof globalThis.fetch,
  cancellation: DirectCancellationLike,
  scope: ActiveRequest,
  sink: DirectFetchSink,
): 'sync' | 'async' {
  if (value instanceof Response) {
    return deliverResponse(scope, sink, withCacheControl(value, PRIVATE_RESPONSE));
  }
  if (value !== null && typeof value === 'object') {
    if (isServerPage(value)) {
      const fc = new FunctionCall(ctx.request, (err, c) => router.handleDirectError!(ctx.request, c, err) as Response | Promise<Response>);
      fc.context = ctx as unknown as ServerContext<object, unknown, object>;
      fc.fetch = serverFetch;
      serverFunctionValue(value, ctx as unknown as ServerContext<object, unknown, object>, { [FUNCTION_CALL]: fc }, true).then(
        rendered => { deliverResponse(scope, sink, withCacheControl(normalizeHandlerResult(rendered, PRIVATE_RESPONSE), PRIVATE_RESPONSE)); },
        error => { failDirect(router, parent, ctx, error, cancellation, scope, sink); },
      );
      return 'async';
    }
    if (isAsyncIterable(value)) {
      onlyFirst(GET_DEFINITION, value).then(
        response => { deliverResponse(scope, sink, withCacheControl(response, PRIVATE_RESPONSE)); },
        error => { failDirect(router, parent, ctx, error, cancellation, scope, sink); },
      );
      return 'async';
    }
    if (value instanceof ReadableStream) {
      return deliverResponse(scope, sink, normalizeHandlerResult(value, PRIVATE_RESPONSE));
    }
    if (inDevelopment()) assertNothingLost(value, direct.path);
    const directAnswer = directAnswerOf(value);
    if (directAnswer !== undefined) {
      return deliverDirect(scope, sink, directAnswer.data, directAnswer.text);
    }
  } else if (inDevelopment()) {
    assertNothingLost(value, direct.path);
  }
  return deliverResponse(scope, sink, normalizeHandlerResult(value, PRIVATE_RESPONSE));
}

function failDirect<TLocals extends object, TPlatform, TServices extends object>(
  router: ServerRouter<TLocals, TPlatform, TServices>,
  parent: ServerContext<TLocals, TPlatform, TServices>,
  ctx: DirectServerContext<TLocals, TPlatform, TServices>,
  error: unknown,
  cancellation: DirectCancellationLike,
  scope: ActiveRequest,
  sink: DirectFetchSink,
): 'sync' | 'async' {
  scope.answered();
  if (parent.request.signal.aborted || cancellation.aborted) {
    sink.onError(directAbortError(parent as unknown as ServerContext<object, unknown, object>, cancellation));
    return 'sync';
  }
  let handled: Answer;
  try {
    handled = router.handleDirectError!(ctx.request, ctx, error);
  } catch (handlerError) {
    sink.onError(handlerError);
    return 'sync';
  }
  if (isPromiseLike(handled)) {
    const promise = handled instanceof Promise ? handled : Promise.resolve(handled);
    promise.then(
      response => sink.onResponse(response),
      handlerError => sink.onError(handlerError),
    );
    return 'async';
  }
  sink.onResponse(handled);
  return 'sync';
}

function runDirectWithArgs<TLocals extends object, TPlatform, TServices extends object>(
  router: ServerRouter<TLocals, TPlatform, TServices>,
  parent: ServerContext<TLocals, TPlatform, TServices>,
  serverFetch: typeof globalThis.fetch,
  direct: DirectServerFunctionRoute<TLocals, TPlatform, TServices>,
  ctx: DirectServerContext<TLocals, TPlatform, TServices>,
  args: unknown[] | Response,
  cancellation: DirectCancellationLike,
  scope: ActiveRequest,
  sink: DirectFetchSink,
): 'sync' | 'async' {
  if (args instanceof Response) {
    return deliverResponse(scope, sink, withCacheControl(args, PRIVATE_RESPONSE));
  }
  let returned: unknown;
  try {
    returned = activeServerContext.run(scope, () => settled(direct.handler(ctx, ...args)));
  } catch (error) {
    return failDirect(router, parent, ctx, error, cancellation, scope, sink);
  }

  if (!isPromiseLike(returned)) {
    try {
      return finishDirectValue(router, parent, returned, ctx, direct, serverFetch, cancellation, scope, sink);
    } catch (error) {
      return failDirect(router, parent, ctx, error, cancellation, scope, sink);
    }
  }

  const promise = returned instanceof Promise ? returned : Promise.resolve(returned);
  promise.then(
    value => {
      if (parent.request.signal.aborted || cancellation.aborted) {
        scope.answered();
        sink.onError(directAbortError(parent as unknown as ServerContext<object, unknown, object>, cancellation));
        return;
      }
      try {
        finishDirectValue(router, parent, value, ctx, direct, serverFetch, cancellation, scope, sink);
      } catch (error) {
        failDirect(router, parent, ctx, error, cancellation, scope, sink);
      }
    },
    error => {
      failDirect(router, parent, ctx, error, cancellation, scope, sink);
    },
  );
  return 'async';
}

function executeDirectFetch<TLocals extends object, TPlatform, TServices extends object>(
  router: ServerRouter<TLocals, TPlatform, TServices>,
  directGet: NonNullable<ServerRouter<TLocals, TPlatform, TServices>['directGet']>,
  parent: ServerContext<TLocals, TPlatform, TServices>,
  serverFetch: typeof globalThis.fetch,
  url: string,
  cancellation: DirectCancellationLike,
  sink: DirectFetchSink,
): false | 'sync' | 'async' {
  // Static server-function paths are always `/_fn/...` without `//` or `#`.
  if (url.length < 6 || url.charCodeAt(0) !== 47 || url.charCodeAt(1) === 47 || url.indexOf('#') !== -1) {
    return false;
  }
  const queryIndex = url.indexOf('?');
  const pathname = queryIndex === -1 ? url : url.slice(0, queryIndex);
  const direct = directGet(pathname);
  if (direct === undefined) return false;

  const current = activeServerContext.getStore();
  const dispatchDepth = (current?.dispatchDepth ?? 0) + 1;
  if (dispatchDepth > MAX_DISPATCH_DEPTH) {
    sink.onError(new Error(
      'auwla: in-memory $fetch dispatch exceeded the maximum depth; a route handler appears to fetch itself',
    ));
    return 'sync';
  }
  if (parent.request.signal.aborted || cancellation.aborted) {
    sink.onError(directAbortError(parent as unknown as ServerContext<object, unknown, object>, cancellation));
    return 'sync';
  }

  const rawQuery = queryIndex === -1 ? '' : url.slice(queryIndex + 1);
  const ctx = new DirectServerContext(parent, url, cancellation);
  // Establish an independent ActiveRequest scope so `after()`, `beforeAnswer()`, and nested
  // `dispatchDepth` behave identically to full `router.dispatch()`.
  const scope = new ActiveRequest(ctx as unknown as ServerContext<object, unknown, object>, dispatchDepth, undefined);
  let argsOrPromise: unknown[] | Response | Promise<unknown[] | Response>;
  try {
    argsOrPromise = extractDirectGetArguments(rawQuery, direct.parameters, direct.schemaInput, direct.input);
  } catch (error) {
    if (error instanceof ServerFunctionInputError) {
      return deliverResponse(scope, sink, withCacheControl(serverFunctionError(error), PRIVATE_RESPONSE));
    }
    return failDirect(router, parent, ctx, error, cancellation, scope, sink);
  }
  if (isPromiseLike(argsOrPromise)) {
    const promise = argsOrPromise instanceof Promise ? argsOrPromise : Promise.resolve(argsOrPromise);
    promise.then(
      args => { runDirectWithArgs(router, parent, serverFetch, direct, ctx, args, cancellation, scope, sink); },
      error => {
        if (error instanceof ServerFunctionInputError) {
          deliverResponse(scope, sink, withCacheControl(serverFunctionError(error), PRIVATE_RESPONSE));
        } else {
          failDirect(router, parent, ctx, error, cancellation, scope, sink);
        }
      },
    );
    return 'async';
  }
  return runDirectWithArgs(router, parent, serverFetch, direct, ctx, argsOrPromise, cancellation, scope, sink);
}

function createServerFetch<
  TLocals extends object,
  TPlatform,
  TServices extends object,
>(
  router: ServerRouter<TLocals, TPlatform, TServices>,
  parent: ServerContext<TLocals, TPlatform, TServices>,
  hostFetch: typeof globalThis.fetch,
): typeof globalThis.fetch {
  const anyRouter = router as unknown as ServerRouter<object, unknown, object>;
  const serverFetch = ((input, init) => {
    let matchedPath: string | undefined;
    let request: Request | undefined;
    if (typeof input === 'string' && init !== undefined && PLAIN_PATH.test(input)) {
      const query = input.indexOf('?');
      const pathname = query === -1 ? input : input.slice(0, query);
      const inner = InnerRequest.of(parent.url.origin + input, parent.request, init);
      if (inner !== undefined && routerMatches(anyRouter, pathname, inner.method)) {
        request = inner;
        if (pathname.length === 1 || !pathname.endsWith('/')) matchedPath = pathname;
      }
    }
    if (request === undefined && typeof input === 'string' && PLAIN_PATH.test(input)) {
      const query = input.indexOf('?');
      const pathname = query === -1 ? input : input.slice(0, query);
      const method = (init?.method ?? 'GET').toUpperCase();
      const fullUrl = parent.url.origin + input;
      const meta = fetchInitMeta(init);
      const ownHeaders = meta !== undefined ? meta.headers : init?.headers;
      const signal = signalOf([parent.request.signal, init?.signal]);
      if (!routerMatches(anyRouter, pathname, method)) {
        return hostFetch(new Request(fullUrl, {
          ...init,
          ...(ownHeaders === undefined ? {} : { headers: ownHeaders }),
          ...(signal === undefined ? {} : { signal }),
        }));
      }
      if (pathname.length === 1 || !pathname.endsWith('/')) matchedPath = pathname;
      // Single Request allocation with forwarded headers when needed (skip Headers allocation if both are empty).
      const headers = ownHeaders !== undefined || hasForwardedHeaders(parent.request)
        ? forwardedHeaders(ownHeaders, parent.request)
        : undefined;
      request = new Request(fullUrl, {
        method,
        ...(init?.body === undefined ? {} : { body: init.body }),
        ...(headers === undefined ? {} : { headers }),
        ...(signal === undefined ? {} : { signal }),
      });
    } else if (request === undefined) {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        parent.url,
      );
      const signal = signalOf([
        parent.request.signal,
        input instanceof Request ? input.signal : undefined,
        init?.signal,
      ]);
      const asked = new Request(input instanceof Request ? input : url, {
        ...init,
        ...(signal === undefined ? {} : { signal }),
      });
      if (url.origin !== parent.url.origin || !routerMatches(anyRouter, url.pathname, asked.method)) return hostFetch(asked);
      // A browser attaches these to its own same-origin `fetch`. In-memory dispatch
      // stands in for that request, so it carries them from the page request unless
      // the call sets them explicitly.
      request = new Request(asked, { headers: forwardedHeaders(asked.headers, parent.request) });
    }
    pageRequests.add(request);
    const current = activeServerContext.getStore();
    const dispatchDepth = (current?.dispatchDepth ?? 0) + 1;
    if (dispatchDepth > MAX_DISPATCH_DEPTH) {
      return Promise.reject(new Error(
        'auwla: in-memory $fetch dispatch exceeded the maximum depth; a route handler appears to fetch itself',
      ));
    }
    return router.dispatch(request, {
      // In-memory delivery is an optimization, not a different request-state
      // contract. Each derived dispatch initializes state exactly like the
      // equivalent browser request, so parallel server functions cannot
      // mutate the page request or one another through hidden shared locals.
      platform: parent.platform,
      services: parent.services,
      requestId: () => parent.requestId,
      path: matchedPath,
      dispatchDepth,
    });
  }) as typeof globalThis.fetch & { [DIRECT_FETCH]?: DirectFetchFn };

  const directGet = router.directGet;
  if (directGet !== undefined) {
    serverFetch[DIRECT_FETCH] = (url, cancellation, sink) =>
      executeDirectFetch(router, directGet, parent, serverFetch, url, cancellation, sink);
  }

  return serverFetch;
}

/**
 * A page can hold one person's data. It may stay in their browser (Back restores it at once) and
 * nowhere else; `no-store` would take Back away.
 */
const PAGE_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-cache' };
const PAGE_RESPONSE_INIT: ResponseInit = { headers: PAGE_HEADERS };

function htmlResponse(body: string | ReadableStream<Uint8Array>, init?: ResponseInit): Response {
  const made = typeof body === 'string' ? hostText(body, PAGE_HEADERS, init) : undefined;
  if (made !== undefined) return made;
  if (init === undefined || (init.headers === undefined && init.status === undefined && init.statusText === undefined)) {
    return typeof body === 'string' ? textResponse(body, PAGE_RESPONSE_INIT) : new Response(body, PAGE_RESPONSE_INIT);
  }
  if (init.headers === undefined) {
    const resolved = { ...init, headers: PAGE_HEADERS };
    return typeof body === 'string' ? textResponse(body, resolved) : new Response(body, resolved);
  }
  const headers = new Headers(init.headers);
  if (!headers.has('content-type')) headers.set('content-type', PAGE_HEADERS['content-type']);
  if (!headers.has('cache-control')) headers.set('cache-control', PAGE_HEADERS['cache-control']);
  return typeof body === 'string' ? textResponse(body, { ...init, headers }) : new Response(body, { ...init, headers });
}

/** How a render ended, as a trace says it (`trace.ts`). */
function traceOutcome(outcome: RenderReport['outcome']): TraceEvent['outcome'] {
  if (outcome === 'redirect' || outcome === 'aborted' || outcome === 'error') return outcome;
  if (outcome === 'timeout' || outcome === 'deadline') return 'timeout';
  return 'ok';
}

function failureOutcome(error: unknown, request: Request): RenderReport['outcome'] {
  if (error instanceof RoutedPreparationRedirectError) return 'redirect';
  const name = (error as { name?: unknown } | null)?.name;
  if (name === 'TimeoutError') return 'deadline';
  return request.signal.aborted || name === 'AbortError' ? 'aborted' : 'error';
}

async function renderPage<
  TLocals extends object,
  TPlatform,
  TServices extends object,
>(
  context: ServerContext<TLocals, TPlatform, TServices>,
  options: ApplicationHandlerOptions<TLocals, TPlatform, TServices>,
  router: ServerRouter<TLocals, TPlatform, TServices>,
  template: DocumentTemplate | undefined,
  nativeFormPaths: ReadonlySet<string>,
): Promise<Response> {
  const nativeForm = context.request.method === 'POST' && nativeFormPaths.size > 0 && options.resolveApp?.(context) !== undefined
    ? await submitNativeForm(context.request, nativeFormPaths, request => router.dispatch(request, {
      services: context.services,
      ...(context.platform === undefined ? {} : { platform: context.platform }),
    }), options.trustedOrigins)
    : undefined;
  if (nativeForm instanceof Response) return nativeForm;
  if (nativeForm === undefined && context.request.method !== 'GET' && context.request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { allow: 'GET, HEAD' },
    });
  }
  const target = options.resolveApp?.(context);
  if (target !== undefined && options.resolveDocumentTemplate !== undefined) {
    const resolved = options.resolveDocumentTemplate(context.request);
    const source = typeof resolved === 'string' || resolved === undefined ? resolved : await resolved;
    if (source !== undefined) template = splitDocumentTemplate(source);
  }
  // A page outside the application's base is none of its pages: its router would refuse the URL.
  // Until 2026-12-12 the render threw for it (`c66a7307` gave each render the base), a 500.
  if (target === undefined || template === undefined
    || (options.applicationBase !== undefined && !withinBasePath(context.url.pathname, options.applicationBase))) {
    return new Response('Not Found', { status: 404 });
  }

  const defaultRender = options.render;
  const targetPolicy = target.policy;
  const markers = targetPolicy.markers ?? defaultRender?.markers ?? true;
  const policyMode = targetPolicy.mode ?? defaultRender?.mode ?? 'resolve';
  const policyDelivery = targetPolicy.delivery ?? defaultRender?.delivery ?? 'stream';
  const policyTimeout = targetPolicy.timeout ?? defaultRender?.timeout ?? DEFAULT_TIMEOUT;
  const policyDeadline = targetPolicy.deadline ?? defaultRender?.deadline;
  const policyNonce = targetPolicy.nonce ?? defaultRender?.nonce;
  const contract = rootFactoryStore().get(target.component)?.initialDelivery;
  const initial = template.initial;
  const requestHtml = initial!==undefined && contract?.browser==='none' && contract.html===undefined;
  // With no browser program, incomplete request data cannot resume on the
  // client. Settle and validate the body before committing the response.
  const delivery = requestHtml || nativeForm !== undefined ? 'buffer' : policyDelivery;
  const nonce = policyNonce?.(context.request);
  // A streamed page in `resolve` mode answers once its render has finished (FINALIZE N1, below),
  // so a browser that leaves meanwhile must stop that render: it has no body to cancel yet. HEAD
  // renders no body, so it answers after preparation as before.
  const waitsForRender = delivery === 'stream' && policyMode === 'resolve' && context.request.method !== 'HEAD';
  const pageUrl = context.url;
  const renderOptions: RenderOptions = {
    mode: requestHtml || nativeForm !== undefined ? 'resolve' : policyMode,
    markers,
    text: waitsForRender || delivery === 'buffer' ? true : undefined,
    initialKey: initial?.key,
    timeout: policyTimeout,
    deadline: policyDeadline,
    nonce,
    url: pageUrl.search === '' ? pageUrl.pathname : pageUrl.pathname + pageUrl.search,
    basePath: options.applicationBase,
    fetch: createServerFetch(router, context, options.fetch ?? globalThis.fetch),
    routedContext: context,
    nativeForm,
    signal: waitsForRender ? context.request.signal : undefined,
  };
  const tracer = traceOf(context);
  const needsReport = options.onRender !== undefined || tracer !== undefined;
  const started = needsReport || delivery === 'buffer' ? performance.now() : 0;
  const report = (
    outcome: RenderReport['outcome'],
    detail: { settleMs?: number; error?: unknown } = {},
  ): void => {
    tracer?.emit('render', pageUrl.pathname, started, traceOutcome(outcome), detail.error === undefined ? {} : { error: detail.error });
    if (options.onRender === undefined) {
      // A page whose render failed still reaches the browser (an empty outlet
      // the client mounts fresh, or a 500); without onRender, say why here.
      if (outcome === 'error' || outcome === 'deadline') {
        console.error(`[auwla] server render of ${pageUrl.pathname} failed (${outcome}):`, detail.error);
      }
      return;
    }
    options.onRender({
      url: pageUrl,
      delivery,
      outcome,
      durationMs: performance.now() - started,
      ...detail,
    }, context);
  };
  const settled = (settlement: RenderSettlement): void => {
    if (!needsReport) return;
    report(settlement.status, settlement.status === 'shell'
      ? {}
      : { settleMs: settlement.settleMs });
  };

  try {
    if (initial && (initial.key !== contract?.key || initial.target !== contract.target || initial.browser !== contract.browser)) {
      throw new Error('auwla: page template and server root compiler delivery contracts do not match');
    }
    if (delivery === 'buffer') {
      const result = await render(target.component, renderOptions);
      settled(result.settlement);
      const headers = new Headers(options.init?.headers);
      headers.append('server-timing', serverTiming(result.settlement, performance.now() - started));
      if (nativeForm !== undefined) {
        headers.set('cache-control', 'private, no-store');
        for (const cookie of nativeForm.cookies) headers.append('set-cookie', cookie);
      }
      return htmlResponse(
        withCspNonce(withPageHead(withRouteFiles(template.prefix, result.routeComponents, options, nonce), result.head), nonce) +
          (markers ? result.html + result.scriptTag : result.html) +
          template.suffix,
        {
          ...options.init,
          // A `$routed` that returned `error(…, { status })`; the page shows a catch-all instead.
          ...(result.status === undefined ? {} : { status: result.status }),
          ...(nativeForm === undefined ? {} : { status: nativeForm.status }),
          headers,
        },
      );
    }

    if (waitsForRender) {
      // The page waits for all its data anyway, so it waits for its render too before answering
      // (FINALIZE N1): a render that throws answers 500, not an empty page with 200 that a
      // crawler would index. The document still goes with it, its outlet empty, so the browser
      // renders the page itself, as a component that needs the browser expects.
      const page = await renderForDocument(target.component, renderOptions);
      const prefix = withCspNonce(withPageHead(withRouteFiles(template.prefix, page.routeComponents, options, nonce), page.head), nonce);
      if (page.failure !== undefined) {
        const { error } = page.failure;
        report(failureOutcome(error, context.request), { error });
        return htmlResponse(prefix + (developmentRenderFailure(error, context.url) ?? '') + template.suffix, {
          ...options.init,
          status: 500,
        });
      }
      settled(page.settlement!);
      return htmlResponse(
        prefix + page.html + template.suffix,
        page.status === undefined ? options.init : { ...options.init, status: page.status },
      );
    }

    const application = prepareRenderToReadableStream(target.component, renderOptions);
    // Commit only once preparation has decided the response: redirects and
    // gate failures still produce their own status through the error path.
    // The matched routes are known by now, before any HTML is sent: their styles go in the head.
    const routeComponents = await application.prepared;
    // A `$routed` that returned `error(…, { status })`: the page shows a catch-all, with that status.
    const status = await application.status;
    // The first render runs at once after preparation. One that fails sends the page with no
    // head tags of its own, and the stream reports the failure, as before head tags existed.
    const head = await application.head.catch(() => []);
    const prefix = withCspNonce(withPageHead(withRouteFiles(template.prefix, routeComponents, options, nonce), head), nonce);
    application.ready.then(settled, (error: unknown) => {
      report(failureOutcome(error, context.request), { error });
    });
    return htmlResponse(
      composeDocumentStream({
        prefix,
        body: application.stream,
        suffix: template.suffix,
        // Post-commit failure: leave the outlet empty so the client mounts
        // fresh; the failure is reported through `onRender`. In development
        // the page also shows it (`developmentRenderFailure`).
        onBodyError: (error) => developmentRenderFailure(error, context.url),
      }),
      status === undefined ? options.init : { ...options.init, status },
    );
  } catch (error) {
    let failure = error;
    let location: URL | undefined;
    if (error instanceof RoutedPreparationRedirectError) {
      // Same destination rules as client navigation: application-relative only.
      const to = String(error.redirect.to);
      try {
        location = new URL(resolveRoutePath(context.url.pathname, to), context.url);
      } catch (cause) {
        failure = new TypeError(
          `auwla: route preparation redirect '${to}' must stay on the application origin`,
          { cause },
        );
      }
    }
    report(failureOutcome(failure, context.request), { error: failure });
    if (location === undefined) throw failure;
    return Response.redirect(location, 302);
  }
}

/**
 * A development host can show a page whose render failed, where the page would have been: Vite's
 * dev server installs this function in its process and gives the markup of its error overlay
 * (`packages/vite/src/dev-recovery.ts`). A built server has none, and the outlet stays empty.
 */
const DEVELOPMENT_RENDER_FAILURE = Symbol.for('auwla:development-render-failure');

function developmentRenderFailure(error: unknown, url: URL): string | undefined {
  const show = (globalThis as Record<symbol, unknown>)[DEVELOPMENT_RENDER_FAILURE];
  return typeof show === 'function' ? (show as (error: unknown, url: URL) => string | undefined)(error, url) : undefined;
}

function serverTiming(settlement: RenderSettlement, durationMs: number): string {
  const total = `ssr;dur=${durationMs.toFixed(1)};desc="${settlement.status}"`;
  return settlement.status === 'shell'
    ? total
    : `${total}, ssr-settle;dur=${settlement.settleMs.toFixed(1)}`;
}

/** Build the Web handler from serve()'s normalized application declarations. */
export function createApplicationHandler<
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
>(
  options: ApplicationHandlerOptions<TLocals, TPlatform, TServices>,
): ApplicationHandler {
  const template = prepareDocument(options);
  const nativeFormPaths = new Set(
    (options.routes ?? [])
      .filter(route => (route as InternalServerFunctionRoute<TLocals, TPlatform, TServices>).__awNativeForm)
      .map(route => route.path),
  );
  let router: ServerRouter<TLocals, TPlatform, TServices>;
  router = createServerRouter({
    routes: options.routes ?? [],
    groups: options.groups,
    scope: requestScope(context =>
      createServerFetch(router, context, options.fetch ?? globalThis.fetch)),
    middleware: options.middleware ?? [],
    createState: options.createState,
    createPlatform: options.createPlatform,
    services: options.services,
    onError: options.onError,
    ...(options.onTrace === undefined ? {} : { onTrace: options.onTrace }),
    liveHeartbeatInterval: options.liveHeartbeatInterval,
    ...(options.trustedOrigins === undefined ? {} : { trustedOrigins: options.trustedOrigins }),
    ...(options.maxLiveSessions === undefined ? {} : { maxLiveSessions: options.maxLiveSessions }),
    ...(options.livePartition === undefined ? {} : { livePartition: options.livePartition }),
    ...(options.acquireLivePartition === undefined ? {} : { acquireLivePartition: options.acquireLivePartition }),
    fallback: options.resolveAsset === undefined
      ? (context) => renderPage(context, options, router, template, nativeFormPaths)
      : (context) => {
          const asset = options.resolveAsset!(context.request, context.platform);
          if (asset === undefined) return renderPage(context, options, router, template, nativeFormPaths);
          if (typeof (asset as { then?: unknown }).then === 'function') {
            return (asset as Promise<Response | undefined>).then(
              (resolved) => resolved ?? renderPage(context, options, router, template, nativeFormPaths),
            );
          }
          return asset;
        },
  });
  // What the host sent. The application's own requests to itself (`createServerFetch`) are part of one of these.
  const inTime = createAnswerLimit(options.requestTimeout ?? 0);
  const dispatch = (request: Request, dispatchOptions: Parameters<ApplicationHandler>[1]) =>
    router.answer(request, dispatchOptions as ServerDispatchOptions<TLocals, TPlatform, TServices>, inTime);
  const limitedDispatch = (request: Request, dispatchOptions: Parameters<ApplicationHandler>[1]): Answer => {
    const limit = options.maxBodySize;
    if (limit === undefined || request.method === 'GET' || request.method === 'HEAD') return dispatch(request, dispatchOptions);
    // Bun refuses a larger body itself, declared or not, and with an answer of its own whatever comes
    // from here. Asking the request for its size makes all its headers, 1 µs of a short write.
    const hostLimit = dispatchOptions?.hostBodyLimit;
    if (hostLimit !== undefined && hostLimit <= limit) return dispatch(request, dispatchOptions);
    const limited = limitBody(request, limit);
    if (limited.exceeded()) return bodyTooLarge(limit);
    // The same request is one whose size is known already. Another is counted as it is read.
    return limited.request === request
      ? dispatch(request, dispatchOptions)
      : dispatchCounted(limit, limited, dispatchOptions);
  };
  const dispatchCounted = async (limit: number, limited: ReturnType<typeof limitBody>, dispatchOptions: Parameters<ApplicationHandler>[1]): Promise<Response> => {
    const response = await dispatch(limited.request, dispatchOptions);
    // Whatever the reader of the body made of its failure: a 400, a 500, or an answer of its own.
    if (!limited.exceeded()) return response;
    await response.body?.cancel();
    return bodyTooLarge(limit);
  };
  const answered = (request: Request, dispatchOptions: Parameters<ApplicationHandler>[1]): Answer => {
    const answer = limitedDispatch(request, dispatchOptions);
    // By its address first: reading a request's headers makes them on Bun.
    return nativeFormPaths.size > 0 && request.method === 'POST' && nativeFormPaths.has(requestPath(request)) && isFormRequest(request)
      ? Promise.resolve(answer).then((response) => enhancedFormResponse(request, response))
      : answer;
  };
  if (options.trustProxy !== true && options.base === undefined && options.livePartition === undefined) {
    // Outside any partition, also when another application's request reaches this one in memory.
    return (request, dispatchOptions) => currentLivePartition() === undefined
      ? answered(request, dispatchOptions)
      : runWithLivePartition(undefined, () => answered(request, dispatchOptions));
  }
  return (received, dispatchOptions) => {
    // Its `Host` made no URL, which everything below reads.
    if (!hasAddress(received)) return new Response('Bad Request', { status: 400 });
    const proxied = options.trustProxy === true ? forwardedRequest(received) : received;
    const request = options.base === undefined ? proxied : belowBase(proxied, options.base);
    const partition = options.livePartition === undefined ? undefined : resolveLivePartition(options.livePartition(request));
    return runWithLivePartition(partition, () => answered(request, dispatchOptions));
  };
}
