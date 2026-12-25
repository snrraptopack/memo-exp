/**
 * session.ts — one request-owned server render.
 *
 * Every renderer (string, DOM, result, stream) shares this lifecycle:
 * create request runtimes → scope them → prepare the route → mount →
 * optionally settle data → serialize → dispose. The session owns one
 * AbortController that merges the caller's signal, the routed request's
 * signal, and explicit aborts (stream reader cancellation, deadlines), and
 * propagates it into route preparation and data settlement. Disposal runs
 * exactly once and always releases route and data runtimes; the application
 * runtime is released too unless a successful `renderWithDom()` hands it to
 * its caller.
 */

import {
  createApplicationRuntime,
  runWithApplicationRuntime,
  unregisterSubtree,
  rootFactoryStore,
  resetScheduler,
  type ApplicationRuntime,
  type DocumentLike,
  type Creations,
  numberedDocument,
  prepareRequestModuleStates,
  serverCreations,
  serverPageHead,
  valueComponent,
  type ServerHeadTag,
} from '@auwla/runtime/server';
import {
  createMemoryRouteHistory,
  createRouteRuntime,
  type RouteRuntime,
} from '@auwla/router';
import {
  activateRouteRuntime,
  prepareInitialRoutedRuntime,
  RoutedPreparationRedirectError,
  routeTableAt,
  runWithLazyRouteRuntime,
  serializeRoutedPreparationState,
  type LazyRouteRuntime,
} from '@auwla/router/internal';
import {
  createDataRuntime,
  type DataRuntime,
} from '@auwla/data';
import {
  nextDataRuntimeSettlement,
  restoreServerForm,
  runWithLazyDataRuntime,
  type LazyDataRuntime,
} from '@auwla/data/internal';
import type { ViewDocument } from '@auwla/runtime';
import type { RenderOptions, RenderPayload } from './index';
import { serverRootId, type ServerComponent } from './root-id';
import { writeCreations } from './creation-numbers';

/**
 * How data settlement concluded:
 * - `shell`: no settlement requested; pending UI was serialized as-is.
 * - `complete`: every in-flight request settled within the budget.
 * - `timeout`: the budget elapsed; still-pending UI was serialized.
 */
export type RenderSettlement =
  | { readonly status: 'shell' }
  | { readonly status: 'complete' | 'timeout'; readonly settleMs: number };

export interface SessionTier {
  readonly mode: 'server-string' | 'server-dom';
  readonly document: DocumentLike;
  /** A successful render hands its application runtime to the caller. */
  readonly callerOwnsRuntime?: boolean;
  /** Synchronous shell renders never flush async microtask commits. */
  readonly synchronous?: boolean;
}

const DEFAULT_SETTLE_TIMEOUT = 5000;
const SHELL: RenderSettlement = Object.freeze({ status: 'shell' });
const NOOP_SCHEDULER = (): void => {};
let sessionSequence = 0;

/**
 * Whether what renders on `document` creates nodes, which the browser numbers as it creates them
 * (`runtime/src/adoption.ts`, `numberedDocument`). A server program creates views and records, each
 * taking its numbers from `creations` (`runtime/src/view.ts`), so the server's own document is not
 * numbered and its clones pay no proxy. Only a DOM the reference renderer is given (`dom.ts`),
 * where a browser's program renders, numbers its nodes.
 */
function rendersNodes(document: DocumentLike): boolean {
  return (document as Partial<ViewDocument>).cloneView === undefined;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('Server render aborted', 'AbortError');
}

export class RenderSession {
  readonly applicationRuntime: ApplicationRuntime;
  readonly rootId: string;
  readonly initialDelivery;
  settlement: RenderSettlement = SHELL;

  /** Created lazily when markers or route/data access need them. */
  private _creationIds: WeakMap<object, string> | null = null;
  private _routeRuntime: RouteRuntime | null = null;
  private _dataRuntime: DataRuntime | null = null;
  /** Set only when rendering with markers. */
  readonly creations: Creations | undefined;
  /** Created lazily so synchronous renders allocate no AbortController. */
  private _controller: AbortController | null = null;
  private readonly unlinkSignals: Array<() => void> = [];
  private retained = false;
  private disposed = false;

  get creationIds(): WeakMap<object, string> {
    return (this._creationIds ??= new WeakMap());
  }

  private readonly routeLazy: LazyRouteRuntime = {
    get: () => {
      if (this._routeRuntime === null) {
        const runtime = createRouteRuntime({
          routeHistory: createMemoryRouteHistory({
            initialEntries: [this.options.url ?? '/'],
          }),
          // An application's base names its table too (`RenderOptions.basePath`).
          ...(this.options.basePath === undefined ? {} : { basePath: this.options.basePath, resolver: routeTableAt(this.options.basePath) }),
        });
        this._routeRuntime = runtime;
        activateRouteRuntime(runtime);
      }
      return this._routeRuntime;
    },
  };

  private readonly dataLazy: LazyDataRuntime = {
    get: () => {
      if (this._dataRuntime === null) {
        // Relative targets stay relative: the request's own fetch (serve()'s
        // in-memory dispatch, or the caller's) resolves them against the request.
        // Without `baseURL: null` a process-wide `location`, from a DOM shim or
        // Deno's `--location`, would silently send them to another origin.
        this._dataRuntime = createDataRuntime({
          baseURL: null,
          ...(this.options.fetch === undefined ? {} : { fetch: this.options.fetch }),
        });
      }
      return this._dataRuntime;
    },
  };

  get routeRuntime(): RouteRuntime {
    this.routeLazy.get();
    return this._routeRuntime!;
  }

  get dataRuntime(): DataRuntime {
    this.dataLazy.get();
    return this._dataRuntime!;
  }

  private get controller(): AbortController {
    if (this._controller === null) {
      const controller = new AbortController();
      // Abort releases in-flight request data immediately rather than at the
      // asynchronous disposal that follows the rejected render.
      controller.signal.addEventListener('abort', () => this._dataRuntime?.clear(), { once: true });
      this._controller = controller;
    }
    return this._controller;
  }

  constructor(
    private readonly component: ServerComponent,
    readonly options: RenderOptions,
    private readonly tier: SessionTier,
  ) {
    this.rootId = serverRootId(component);
    // HTML a browser adopts numbers what the program creates (`runtime/src/adoption.ts`).
    const creations = options.markers === true && options.initialKey === undefined
      ? serverCreations(this.creationIds)
      : undefined;
    this.creations = creations;
    this.applicationRuntime = createApplicationRuntime(`ssr-${++sessionSequence}`, {
      mode: tier.mode,
      document: creations !== undefined && rendersNodes(tier.document) ? numberedDocument(tier.document, creations) : tier.document,
      effects: 'disabled',
      refs: 'disabled',
      ...(creations === undefined ? {} : { creations }),
      // A server page's `<style>` elements carry it (`runtime/src/content-region.ts`).
      ...(options.nonce === undefined ? {} : { nonce: options.nonce }),
    });
    if (options.nativeForm !== undefined) {
      restoreServerForm(this.dataRuntime, options.nativeForm.state, options.nativeForm.fields);
    }
    const delivery = rootFactoryStore().get(component)?.initialDelivery;
    if (options.initialKey !== undefined && delivery?.key !== options.initialKey) {
      this.dispose();
      throw new Error('auwla: server HTML and browser binding contracts do not match');
    }
    this.initialDelivery = options.initialKey === undefined ? undefined : delivery;
    // The session owns asynchronous update failures too. Preserve the normal
    // microtask drain, but reject this render instead of reporting a process-
    // global exception and serializing partially updated HTML.
    this.applicationRuntime.state.scheduler = tier.synchronous === true
      ? NOOP_SCHEDULER
      : flush => {
          queueMicrotask(() => {
            if (this.disposed || this._controller?.signal.aborted) return;
            try { flush(); } catch (error) { this.abort(error); }
          });
        };
    this.link(options.signal);
    this.link(options.routedContext?.request.signal);
    if (options.deadline !== undefined) {
      const timer = setTimeout(() => this.abort(new DOMException(
        `Server render exceeded its ${options.deadline}ms deadline`,
        'TimeoutError',
      )), options.deadline);
      this.unlinkSignals.push(() => clearTimeout(timer));
    }
  }

  /** The render-owned signal: aborted by any linked source or `abort()`. */
  get signal(): AbortSignal {
    return this.controller.signal;
  }

  abort(reason?: unknown): void {
    this.controller.abort(
      reason ?? new DOMException('Server render aborted', 'AbortError'),
    );
  }

  /** Run `fn` with this session's runtimes active, sync or async. */
  run<T>(fn: () => T): T {
    return runWithLazyRouteRuntime(this.routeLazy, () =>
      runWithLazyDataRuntime(this.dataLazy, () =>
        runWithApplicationRuntime(this.applicationRuntime, fn),
      ),
    );
  }

  /**
   * The status a `$routed` asked for by returning an error response (`error(…, { status: 404 })`).
   * The page shows what matches without its route, such as a catch-all; the response takes this.
   */
  status: number | undefined;

  /** Run matched route preparations; redirects surface as a typed error. */
  async prepare(): Promise<void> {
    this.signal.throwIfAborted();
    // Module state whose setup waits is built for this render before anything reads it
    // (`runtime/src/module-state.ts`): a component cannot stop to wait for it.
    await prepareRequestModuleStates();
    this.signal.throwIfAborted();
    const outcome = await prepareInitialRoutedRuntime(this.routeRuntime, {
      ...(this.options.routedContext === undefined
        ? {}
        : { serverContext: this.options.routedContext }),
      signal: this.signal,
    });
    if (outcome.kind === 'redirect') {
      throw new RoutedPreparationRedirectError(outcome.redirect);
    }
    if (outcome.kind === 'error') {
      this.status = outcome.status;
      return;
    }
    // `route-status={404}` on the deepest matched route that has one, such as a not-found page.
    // A `$routed` error's own status, above, is more precise and wins.
    for (const match of [...this.routeRuntime.route.matches].reverse()) {
      const status = (match.metadata as { readonly status?: unknown } | undefined)?.status;
      if (typeof status === 'number') {
        this.status = status;
        return;
      }
    }
  }

  /**
   * The keys of the route components the matched routes show that a browser loads with their
   * route (`componentKey` in the table, the compiler's `features/routes/split.ts`). The page links
   * their styles, which the browser's chunk would otherwise load after the page shows
   * (`route-styles.ts`).
   */
  routeComponents(): readonly string[] {
    const keys: string[] = [];
    for (const match of this.routeRuntime.route.matches) {
      const key = (match.metadata as { readonly componentKey?: unknown } | undefined)?.componentKey;
      if (typeof key === 'string' && !keys.includes(key)) keys.push(key);
    }
    return keys;
  }

  /**
   * The tags this render's `<head>` blocks show (`runtime/src/head.ts`), for the page's head
   * (`page-head.ts`). Read after the first render: what a block reads later, such as data that
   * settles while the page streams, reaches the browser's head once it arrives.
   */
  pageHead(): readonly ServerHeadTag[] {
    return runWithApplicationRuntime(this.applicationRuntime, serverPageHead);
  }

  mount(): Node {
    if (this._controller?.signal.aborted) this._controller.signal.throwIfAborted();
    if (this.initialDelivery?.html !== undefined) {
      const writer = this.tier.document.htmlWriter;
      if (writer === undefined) throw new Error('auwla: initial delivery requires the string renderer');
      const html = this.initialDelivery.html;
      return writer.create(() => html);
    }
    // A component handed to the server as a value (`app.ssr(App)` compiled by the compiler) is a
    // callable adapter returning a render value; the root is the component behind it.
    const component = valueComponent(this.component) as ServerComponent;
    return component(this.rootId, null);
  }

  /**
   * Request-only delivery always settles; other roots honor the mode. A
   * renderer that cannot stream regions settles a `stream` render fully.
   */
  async settle(): Promise<RenderSettlement> {
    if (this.options.mode !== 'resolve' && this.options.mode !== 'stream' &&
      !(this.initialDelivery && this.initialDelivery.html===undefined)) return (this.settlement = SHELL);
    const started = performance.now();
    const settled = await this.untilAborted(
      this.dataRuntime.settle(this.settleTimeout),
    );
    this.signal.throwIfAborted();
    if (!settled && this.initialDelivery && this.initialDelivery.html===undefined) {
      throw new DOMException('auwla: request-only HTML did not settle before its timeout','TimeoutError');
    }
    return (this.settlement = Object.freeze({
      status: settled ? 'complete' : 'timeout',
      settleMs: performance.now() - started,
    }));
  }

  /**
   * Wait for the next settled unit of request data, then let the entity
   * updates and region activations it scheduled publish into the tree.
   */
  async nextSettlement(budgetEnd: number): Promise<'idle' | 'progress' | 'timeout'> {
    const step = await this.untilAborted(
      nextDataRuntimeSettlement(this.dataRuntime, budgetEnd - performance.now()),
    );
    await this.untilAborted(new Promise<void>(resolve => setTimeout(resolve, 0)));
    this.signal.throwIfAborted();
    return step;
  }

  get settleTimeout(): number {
    return this.options.timeout ?? DEFAULT_SETTLE_TIMEOUT;
  }

  /** Regions stream only with markers the browser can target. */
  get streamsRegions(): boolean {
    return this.options.mode === 'stream' && this.markers;
  }

  /** The hydration payload: data state plus routed preparation state. */
  payload(): RenderPayload {
    if (this.initialDelivery?.browser==='none') return {version:1};
    const state = this.dataRuntime.serializeState();
    const routed = serializeRoutedPreparationState(this.routeRuntime);
    return {
      version: 1,
      ...(state.sources.length > 0 || state.form !== undefined ? { state } : {}),
      ...(routed === undefined ? {} : { routed }),
    };
  }

  /**
   * A node's HTML. A render that cloned a template carries each created node's number, which a
   * browser adopts (`runtime/src/adoption.ts`).
   */
  serialize(node: { toString(markers: boolean, initialTexts?: boolean): string }, markers = this.markers, initialBindings = this.initialBindings): string {
    const write = () => node.toString(markers, initialBindings);
    return this.creations?.cloned === true && this._creationIds !== null
      ? writeCreations(this._creationIds, write)
      : write();
  }

  /** Wrap serialized application HTML in the hydration root marker pair. */
  wrap(html: string): string {
    return this.markers
      ? `<!--aw:r:${this.rootId}-->${html}<!--/aw-->`
      : html;
  }

  get markers(): boolean {
    return this.initialDelivery===undefined && this.options.markers===true;
  }

  get initialBindings(): boolean {
    return this.initialDelivery?.browser === 'bindings' && this.initialDelivery.html === undefined;
  }

  get carriesPayload(): boolean {
    return this.initialDelivery === undefined || this.initialBindings;
  }

  /** Hand the application runtime to the caller on success. */
  retain(): ApplicationRuntime {
    this.retained = this.tier.callerOwnsRuntime === true;
    if (this.retained) resetScheduler();
    return this.applicationRuntime;
  }

  /**
   * Release request-owned resources exactly once. Every step runs even if an
   * earlier one throws; the first failure is rethrown afterwards.
   */
  dispose(failed = false): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.unlinkSignals.length > 0) {
      for (const unlink of this.unlinkSignals.splice(0)) unlink();
    }
    const errors: unknown[] = [];
    const attempt = (step: () => void): void => {
      try { step(); } catch (error) { errors.push(error); }
    };
    if (failed) {
      attempt(() => runWithApplicationRuntime(this.applicationRuntime, () =>
        unregisterSubtree(this.rootId)));
    }
    attempt(() => this._routeRuntime?.dispose());
    attempt(() => this._dataRuntime?.clear());
    if (failed || !this.retained) attempt(() => this.applicationRuntime.dispose());
    if (errors.length > 0) throw errors[0];
  }

  /**
   * Run a complete render: `body` executes inside the session scope. Failure
   * disposes everything; success disposes request runtimes and, for caller-
   * owned DOM renders, keeps the application runtime alive.
   */
  static execute<T>(
    component: ServerComponent,
    options: RenderOptions,
    tier: SessionTier,
    body: (session: RenderSession) => T,
  ): T {
    const session = new RenderSession(component, options, tier);
    let result: T;
    try {
      result = session.run(() => body(session));
    } catch (error) {
      session.disposeAfterFailure();
      throw error;
    }
    if (!isPromiseLike(result)) {
      session.dispose();
      return result;
    }
    return Promise.resolve(result).then(
      value => {
        session.dispose();
        return value;
      },
      (error: unknown) => {
        session.disposeAfterFailure();
        throw error;
      },
    ) as T;
  }

  private disposeAfterFailure(): void {
    try {
      this.dispose(true);
    } catch {
      // The render failure is the primary error; disposal errors after a
      // failed render must not mask it.
    }
  }

  private link(signal: AbortSignal | undefined): void {
    if (signal === undefined) return;
    if (signal.aborted) {
      this.controller.abort(abortReason(signal));
      return;
    }
    const forward = () => this.controller.abort(abortReason(signal));
    signal.addEventListener('abort', forward, { once: true });
    this.unlinkSignals.push(() => signal.removeEventListener('abort', forward));
  }

  private untilAborted<T>(operation: PromiseLike<T>): Promise<T> {
    const signal = this.signal;
    if (signal.aborted) return Promise.reject(abortReason(signal));
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(abortReason(signal));
      signal.addEventListener('abort', onAbort, { once: true });
      Promise.resolve(operation).then(resolve, reject).finally(() => {
        signal.removeEventListener('abort', onAbort);
      });
    });
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}
