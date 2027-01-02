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
  runSyncInApplicationRuntime,
  unregisterSubtree,
  rootFactoryStore,
  resetScheduler,
  type ApplicationRuntime,
  type DocumentLike,
  type Creations,
  endTextPage,
  mountTextRoot,
  openTextPage,
  numberedDocument,
  prepareRequestModuleStates,
  serverCreations,
  TextNumbers,
  serverPageHead,
  valueComponent,
  type ServerHeadTag,
  type TextView,
} from '@auwla/runtime/server';
import type { RouteRuntime } from '@auwla/router';
import {
  createRequestRouteRuntime,
  hasRequestRoutes,
  hasRoutedPreparations,
  prepareInitialRoutedRuntime,
  RoutedPreparationRedirectError,
  routeModulesOf,
  runWithLazyRouteRuntime,
  serializeRoutedPreparationState,
  type LazyRouteRuntime,
} from '@auwla/router/internal';
import type {
  DataRuntime,
  SerializedDataState,
} from '@auwla/data';
import {
  Cancellation,
  createRequestScopedDataRuntime,
  createServerDataRuntime,
  dataRuntimeWaits,
  followDataRuntimeSources,
  nextDataRuntimeSettlement,
  restoreServerForm,
  runSyncWithLazyDataRuntime,
  runWithLazyDataRuntime,
  type LazyDataRuntime,
} from '@auwla/data/internal';
import type { ViewDocument } from '@auwla/runtime';
import type { RenderOptions, RenderPayload } from './index';
import { serverRootId, type ServerComponent } from './root-id';
import { writeCreations } from './creation-numbers';
import { TEXT_PRINTER } from './text-plan';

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
const NO_DATA: SerializedDataState = Object.freeze({ formatVersion: 1, sources: [] });
const EMPTY_HEAD: readonly ServerHeadTag[] = Object.freeze([]);
const SHELL: RenderSettlement = Object.freeze({ status: 'shell' });
const NOOP_SCHEDULER = (): void => {};
/** Rendering that keeps writing what it reads ends after this many (`MAX_ENTITY_RENDERS_PER_COMMIT`). */
const MAX_TEXT_PASSES = 13;
const CREATION_NUMBERS = /<!--[[.][^>]*-->/g;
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
  /** Makes its signal when something asks for one: most renders are over before anything could stop them. */
  private readonly cancellation = new Cancellation();
  private readonly unlinkSignals: Array<() => void> = [];
  private retained = false;
  private disposed = false;

  get creationIds(): WeakMap<object, string> {
    return (this._creationIds ??= new WeakMap());
  }

  private readonly routeLazy: LazyRouteRuntime = {
    get: () => {
      // An application's base names its table too (`RenderOptions.basePath`).
      return this._routeRuntime ??= createRequestRouteRuntime(this.options.url ?? '/', this.options.basePath);
    },
  };

  private readonly dataLazy: LazyDataRuntime = {
    get: () => {
      if (this._dataRuntime === null) {
        this.applicationRuntime.state.hasRequestData = true;
        // Relative targets stay relative: the request's own fetch (serve()'s
        // in-memory dispatch, or the caller's) resolves them against the request.
        // Without `baseURL: null` a process-wide `location`, from a DOM shim or
        // Deno's `--location`, would silently send them to another origin.
        this._dataRuntime = createRequestScopedDataRuntime(() => createServerDataRuntime({
          baseURL: null,
          ...(this.options.fetch === undefined ? {} : { fetch: this.options.fetch }),
        }));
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

  constructor(
    private readonly component: ServerComponent,
    readonly options: RenderOptions,
    private readonly tier: SessionTier,
  ) {
    this.rootId = serverRootId(component);
    // HTML a browser adopts numbers what the program creates (`runtime/src/adoption.ts`).
    const numbered = options.markers === true && options.initialKey === undefined ? serverCreations(this.creationIds) : undefined;
    // A page written as text writes them shorter, and those of a view inside it as ever.
    const creations = numbered !== undefined && this.asksForText ? new TextNumbers(numbered.note) : numbered;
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
            if (this.disposed || this.cancellation.aborted) return;
            try { flush(); } catch (error) { this.abort(error); }
          });
        };
    const requestSignal = options.routedContext?.request.signal;
    this.link(requestSignal);
    if (options.signal !== requestSignal) this.link(options.signal);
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
    return this.cancellation.signal;
  }

  abort(reason?: unknown): void {
    if (this.cancellation.aborted) return;
    this.cancellation.abort(
      reason ?? new DOMException('Server render aborted', 'AbortError'),
    );
    // Releases in-flight request data at once rather than at the asynchronous
    // disposal that follows the rejected render.
    this._dataRuntime?.clear();
  }

  private throwIfAborted(): void {
    if (this.cancellation.aborted) this.signal.throwIfAborted();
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
    this.throwIfAborted();
    // Module state whose setup waits is built for this render before anything reads it
    // (`runtime/src/module-state.ts`): a component cannot stop to wait for it.
    const moduleStates = prepareRequestModuleStates();
    if (moduleStates !== undefined) {
      await moduleStates;
      this.throwIfAborted();
    }
    if (this._routeRuntime === null && this.options.basePath === undefined && !hasRequestRoutes()) {
      return;
    }
    if (hasRoutedPreparations(this.routeRuntime.route.matches)) {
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
    }
    // `route-status={404}` on the deepest matched route that has one, such as a not-found page.
    // A `$routed` error's own status, above, is more precise and wins.
    const { matches } = this.routeRuntime.route;
    for (let index = matches.length - 1; index >= 0; index--) {
      const status = (matches[index]!.metadata as { readonly status?: unknown } | undefined)?.status;
      if (typeof status === 'number') {
        this.status = status;
        return;
      }
    }
  }

  /**
   * The keys of the route components the matched routes show that a browser loads with their
   * route (each `componentKey` in the table, the compiler's `features/routes/split.ts`). The page links
   * their styles, which the browser's chunk would otherwise load after the page shows
   * (`route-styles.ts`).
   */
  routeComponents(): readonly string[] {
    if (this._routeRuntime === null && this.options.basePath === undefined && !hasRequestRoutes()) {
      return [];
    }
    const keys: string[] = [];
    for (const match of this.routeRuntime.route.matches) {
      for (const { componentKey } of routeModulesOf(match)) {
        if (componentKey !== undefined && !keys.includes(componentKey)) keys.push(componentKey);
      }
    }
    return keys;
  }

  /**
   * The tags this render's `<head>` blocks show (`runtime/src/head.ts`), for the page's head
   * (`page-head.ts`). Read after the first render: what a block reads later, such as data that
   * settles while the page streams, reaches the browser's head once it arrives.
   */
  pageHead(): readonly ServerHeadTag[] {
    if (!this.applicationRuntime.state.extensions.has('aw:head')) return EMPTY_HEAD;
    return runSyncInApplicationRuntime(this.applicationRuntime, serverPageHead);
  }

  mount(): Node {
    this.throwIfAborted();
    if (this.initialDelivery?.html !== undefined) {
      const writer = this.tier.document.htmlWriter;
      if (writer === undefined) throw new Error('auwla: initial delivery requires the string renderer');
      const html = this.initialDelivery.html;
      return writer.create(() => html);
    }
    // A component handed to the server as a value (`app.ssr(App)` compiled by the compiler) is a
    // callable adapter returning a render value; the root is the component behind it.
    const component = valueComponent(this.component) as ServerComponent;
    return this.mountText(component) ?? component(this.rootId, null);
  }

  /** The root while the page is written as text (`runtime/src/text-view.ts`). */
  private textRoot: TextView | null = null;

  /**
   * Mounts a page that is sent once it is complete as text, when the program has it: nothing can
   * change such a page after it is written, so nothing is kept to change it (`wiki/compiler/server-html.md`).
   */
  private mountText(component: ServerComponent): Node | null {
    const { text } = this.options;
    if (text === undefined || text === false || !this.asksForText) return null;
    // Initial bindings name the page's empty texts, which only a view prints.
    if (this.initialDelivery !== undefined && this.initialDelivery.browser !== 'none') return null;
    const root = text === true ? { component, props: undefined } : { component: text.component, props: text.props() };
    const page = openTextPage(this.applicationRuntime, TEXT_PRINTER, this.markers, this.creations as TextNumbers | undefined);
    this.textRoot = runSyncWithLazyDataRuntime(this.dataLazy, () =>
      runSyncInApplicationRuntime(this.applicationRuntime, () =>
        this.numbering(() => mountTextRoot(page, root.component, this.rootId, root.props)),
      ),
    );
    if (this.textRoot !== null) this.writeText();
    // A text view answers what the session and a region ask of a server's node.
    return this.textRoot as unknown as Node | null;
  }

  /** Whether the page is to be written as text, when its program can be. */
  private get asksForText(): boolean {
    const { text } = this.options;
    return text !== undefined && text !== false && !rendersNodes(this.tier.document);
  }

  private numbering<T>(write: () => T): T {
    return this._creationIds === null ? write() : writeCreations(this._creationIds, write);
  }

  /** Writes the page again until no part of it is older than what it read. False when that never ends. */
  private writeText(): boolean {
    return runSyncWithLazyDataRuntime(this.dataLazy, () =>
      runSyncInApplicationRuntime(this.applicationRuntime, () => this.numbering(() => {
        for (let pass = 0; pass < MAX_TEXT_PASSES; pass++) {
          this.textRoot!.advance();
          if (this.textRoot!.settled) return true;
        }
        return false;
      })),
    );
  }

  /**
   * Each time data came, writes again what waited for it. What is written then can ask for more, at
   * once rather than after the other requests, and is waited for within the same budget. What is
   * written when the budget ends shows all that came.
   */
  private async settleText(): Promise<boolean> {
    const again = (): void => {
      const page = this.applicationRuntime.state.text!;
      page.round++;
      if (this.writeText()) return;
      throw new Error(
        `[auwla] the page rendered ${MAX_TEXT_PASSES} times without settling — a render cycle involves '${page.writer ?? this.rootId}', `
          + 'which was written last. Something it renders writes state that its own rendering reads again.',
      );
    };
    if (this._dataRuntime === null) {
      again();
      // Few pages get here with a request: one only an update asked for.
      if (this._dataRuntime === null) return true;
    }
    const progress = followDataRuntimeSources(this._dataRuntime, this.settleTimeout);
    try {
      for (;;) {
        const step = await this.cancellation.race(() => progress.next());
        this.throwIfAborted();
        if (step === 'timeout') return false;
        again();
        if (!dataRuntimeWaits(this._dataRuntime)) return true;
      }
    } finally {
      progress.end();
    }
  }

  /**
   * Request-only delivery always settles; other roots honor the mode. A
   * renderer that cannot stream regions settles a `stream` render fully.
   */
  async settle(): Promise<RenderSettlement> {
    if (this.options.mode !== 'resolve' && this.options.mode !== 'stream' &&
      !(this.initialDelivery && this.initialDelivery.html===undefined)) return (this.settlement = SHELL);
    const started = performance.now();
    // What the first render scheduled runs before this looks, as `settle` lets it itself.
    if (this._dataRuntime === null) await Promise.resolve().then(() => {});
    // A page that asked for no data has nothing to wait for.
    const settled = this.textRoot !== null ? await this.settleText()
      : this._dataRuntime === null || await this.cancellation.race(() => this._dataRuntime!.settle(this.settleTimeout));
    this.throwIfAborted();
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
    this.throwIfAborted();
    const step = await this.cancellation.race(
      () => nextDataRuntimeSettlement(this.dataRuntime, budgetEnd - performance.now()),
    );
    await this.cancellation.race(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
    this.throwIfAborted();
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
    const state = this._dataRuntime?.serializeState() ?? NO_DATA;
    const routed = this._routeRuntime === null ? undefined : serializeRoutedPreparationState(this._routeRuntime);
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
    if (this.textRoot !== null) {
      const html = this.numbering(write);
      // Numbers are read only where a template was cloned, as below.
      return this.creations === undefined || this.creations.cloned === true ? html : html.replace(CREATION_NUMBERS, '');
    }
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
    if (this.applicationRuntime.state.text !== undefined) {
      attempt(() => runSyncInApplicationRuntime(this.applicationRuntime, () => endTextPage(this.textRoot)));
    }
    attempt(() => this._routeRuntime?.dispose());
    // Before its data, whose readers would otherwise hear that it is gone.
    if (failed || !this.retained) attempt(() => this.applicationRuntime.dispose());
    attempt(() => this._dataRuntime?.clear());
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
      this.abort(abortReason(signal));
      return;
    }
    const forward = () => this.abort(abortReason(signal));
    signal.addEventListener('abort', forward, { once: true });
    this.unlinkSignals.push(() => signal.removeEventListener('abort', forward));
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}
