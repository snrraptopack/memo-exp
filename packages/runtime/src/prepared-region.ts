/** Compiler-owned atomic range: staged discovery, adoption and owned retry. */
import { getActiveApplicationRuntime, getActiveEnvironment, runWithApplicationRuntime } from './kernel';
import { createRenderPreparation, type RenderPreparation } from './preparation';
import type { CondEntry } from './cond';
import { HydrationMismatchError } from './hydration-error';
import { noteRenderReadiness } from './render-readiness';
import { toPresentationError } from './presentation-error';

/** @internal Factories return compiler-owned entries, never authored JSX. */
export function createPreparedRegion(
  parent: Node,
  id: string,
  create: () => CondEntry,
  pending?: () => CondEntry,
  error?: (cause: unknown, retry: () => Promise<void>) => CondEntry,
) {
  const runtime = getActiveApplicationRuntime();
  const inRuntime = <T>(run: () => T): T => runWithApplicationRuntime(runtime, run);
  const environment = getActiveEnvironment();
  const open = environment.document.createComment(`aw:g:${id}`);
  const end = environment.document.createComment('/aw');
  parent.appendChild(open);
  parent.appendChild(end);
  const clear = () => {
    if (open.parentNode === null || open.parentNode !== end.parentNode) return;
    while (open.nextSibling !== null && open.nextSibling !== end) open.parentNode.removeChild(open.nextSibling);
  };
  // The outer uncommitted generation owns first-mount readiness and lifecycle.
  const enclosing = runtime.state.preparation as RenderPreparation | undefined;
  if (enclosing !== undefined) {
    let entry: CondEntry;
    try {
      entry = create();
      for (const node of entry.nodes) end.parentNode!.insertBefore(node, end);
    } catch (cause) {
      clear(); open.parentNode?.removeChild(open); end.parentNode?.removeChild(end);
      throw cause;
    }
    let disposed = false;
    return {
      get status() { return disposed ? 'disposed' as const : 'active' as const; },
      get error(): unknown { return undefined; },
      restart() {},
      update() {
        if (!disposed) enclosing.run(() => entry.update());
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        inRuntime(() => {
          try { entry.dispose?.(); }
          finally { clear(); open.parentNode?.removeChild(open); end.parentNode?.removeChild(end); }
        });
      },
    };
  }
  let preparation: RenderPreparation;
  let detached: DocumentFragment;
  let content: CondEntry | undefined;
  let published = false;
  let fallback: CondEntry | undefined;
  let state: 'pending' | 'active' | 'error' | 'disposed' = 'pending';
  const hasFailed = () => state === 'error';
  let failure: unknown;
  let unsubscribe = () => {};
  let releaseFailureWatchers = () => {};
  let releaseFailures = () => {};
  let generation = 0;
  let retrying: Promise<void> | undefined;
  let resolveReady = () => {};
  let rejectReady = (_cause: unknown) => {};
  let readiness: Promise<void>;
  const release = (releases: Array<() => void>) => {
    const failures: unknown[] = [];
    for (const run of releases) {
      try { run(); } catch (cause) { failures.push(cause); }
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) throw new AggregateError(failures, '[auwla] atomic range cleanup failed');
  };
  const releaseContent = () => {
    const previous = content;
    content = undefined;
    // Capture failed borrowed adapters before entry cleanup releases read claims.
    release([() => preparation.dispose(), () => previous?.dispose?.(), () => {
      while (detached.firstChild !== null) detached.removeChild(detached.firstChild);
    }]);
  };
  const releaseFallback = () => {
    const previous = fallback;
    fallback = undefined;
    previous?.dispose?.();
  };
  /**
   * A draft that failed on a request stays prepared, with its instances and their sources
   * (`sources.md`, "Failure belongs to the attempted inputs"). It goes on updating off-screen: a
   * request whose inputs did not change keeps its failure and sends nothing, and one that changes
   * or is refreshed ends the failure (`recover`). A crash disposed the preparation, so that draft
   * is released, and so is a kept draft that crashes later.
   */
  const keepsDraft = () => state === 'error' && content !== undefined;
  /**
   * A kept draft that is not shown lives in `detached`. `check` inserts a ready draft before its
   * activation runs, so a request can fail while it is in the page: its nodes go back off-screen,
   * not away with `clear` (review, 2026-12-04: recovery then found it `published` and never
   * inserted it again).
   */
  const withdraw = () => {
    if (!published) return;
    published = false;
    if (open.parentNode === null || open.parentNode !== end.parentNode) return;
    while (open.nextSibling !== null && open.nextSibling !== end) detached.appendChild(open.nextSibling);
  };
  /** The error policy, for `failure`. A failed error renderer escapes rather than selecting itself recursively. */
  const showFailure = () => {
    releaseFallback();
    clear();
    if (error === undefined) throw failure;
    const token = generation;
    fallback = error(toPresentationError(failure), () => token === generation ? retry() : Promise.resolve());
    for (const node of fallback.nodes) end.parentNode!.insertBefore(node, end);
  };
  const fail = (cause: unknown) => inRuntime(() => {
    if (state === 'disposed') return;
    if (state === 'error' && (!keepsDraft() || preparation.status === 'pending')) return;
    const keep = preparation.status === 'pending';
    state = 'error';
    failure = cause;
    unsubscribe();
    if (keep) {
      withdraw();
      unsubscribe = preparation.subscribe(recover);
    } else {
      try { releaseContent(); }
      catch (cleanup) { failure = new AggregateError([cause, cleanup], '[auwla] atomic render and rollback failed'); }
    }
    rejectReady(failure);
    // A kept draft still observes what it consumed; a released one is watched for a refresh.
    const watchers = keep ? [] : preparation.failedDependencies.flatMap(resource => {
      if (resource.snapshot().status !== 'error' || resource.isLive?.() === false) {
        return [];
      }

      let subscribing = true;
      const stop = resource.subscribe(() => {
        if (subscribing || state !== 'error') {
          return;
        }

        inRuntime(() => {
          if (resource.snapshot().status !== 'error') {
            restart();
          }
        });
      });

      subscribing = false;

      return [stop];
    });

    releaseFailureWatchers = () => {
      for (const stop of watchers) {
        stop();
      }
    };
    // Cursor/mismatch failures belong to mount recovery, never to Group UI.
    if (cause instanceof HydrationMismatchError) throw failure;
    showFailure();
  });
  const check = () => {
    if (state !== 'pending') return;
    if (preparation.status === 'disposed') { dispose(); return; }
    if (preparation.readiness === 'error') { fail(preparation.errors[0]); return; }
    if (preparation.readiness !== 'ready') return;
    releaseFallback();
    if (!published) { clear(); end.parentNode!.insertBefore(detached, end); published=true; }
    state = 'active';
    unsubscribe();
    const token = generation;
    // The surrounding compiler factory may still be initializing its closures.
    queueMicrotask(() => inRuntime(() => {
      if (token !== generation || state !== 'active') return;
      // Hydration handoff or a same-turn source write may dirty discovery
      // between readiness and deferred activation. Wait for its next proof;
      // never clear/reinsert a range that was already published or adopted.
      if (preparation.readiness !== 'ready') {
        state='pending';unsubscribe=preparation.subscribe(check);check();return;
      }
      try { preparation.activate(); resolveReady(); }
      catch (cause) {
        if (preparation.status === 'active') { rejectReady(cause); throw cause; }
        fail(cause);
      }
    }));
  };
  /** Wait for the draft again: a new publication navigation can await. */
  const awaitPublication = () => {
    state = 'pending';
    failure = undefined;
    generation++;
    readiness = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    // Navigation can await it; an ordinary mounted boundary need not.
    void readiness.catch(() => {});
    noteRenderReadiness(readiness);
  };
  const showPending = () => {
    if (state === 'pending' && pending !== undefined) {
      fallback = pending();
      for (const node of fallback.nodes) end.parentNode!.insertBefore(node, end);
    }
  };
  /**
   * What the kept draft's requests did (`keepsDraft`). With none failed it waits or publishes. While
   * some still fail, the error shown is one of theirs: the one shown may have recovered while another
   * still fails (review, 2026-12-04), or failed again with a new error.
   */
  function recover(): void {
    if (!keepsDraft()) return;
    if (preparation.status === 'disposed') { dispose(); return; }
    const errors = preparation.errors;
    if (errors.length !== 0) {
      if (!errors.includes(failure)) {
        failure = errors[0];
        if (error !== undefined) showFailure();
      }
      return;
    }
    releaseFallback();
    clear();
    awaitPublication();
    unsubscribe();
    unsubscribe = preparation.subscribe(check);
    check();
    showPending();
  }
  /** Prepare the kept draft with its new inputs, off-screen. */
  function updateDraft(): void {
    try { preparation.run(() => content?.update()); recover(); }
    catch (cause) { fail(cause); }
  }
  function start() {
    releaseFailureWatchers();
    releaseFailureWatchers = () => {};
    releaseFailures();
    published=false;
    awaitPublication();
    detached = getActiveEnvironment().document.createDocumentFragment();
    preparation = createRenderPreparation(fail);
    const current = preparation;
    releaseFailures = () => current.releaseFailures();
    unsubscribe = preparation.subscribe(check);
    try {
      content = preparation.run(create);
      for (const node of content.nodes) detached.appendChild(node);
      check();
      showPending();
    } catch (cause) {
      if (!hasFailed()) fail(cause);
      else throw cause;
    }
  }
  function retry(): Promise<void> {
    if (state === 'disposed') return Promise.resolve();
    if (retrying !== undefined) return retrying;
    if (state !== 'error') return readiness;
    const token = generation;
    // Owned holders retire; surviving borrowed operations need explicit retry.
    retrying = Promise.resolve().then(() => inRuntime(() => {
      if (state === 'disposed' || token !== generation) return;
      releaseFailureWatchers();
      // Retry starts over: the kept draft's instances go, with the sources only they own.
      if (keepsDraft()) {
        unsubscribe();
        releaseContent();
      }
      void preparation.retryFailed().catch(() => {});
      releaseFallback();
      clear();
      start();
      return readiness;
    })).finally(() => { retrying = undefined; });
    void retrying.catch(() => {});
    return retrying;
  }
  function dispose() {
    if (state === 'disposed') return;
    state = 'disposed';
    generation++;
    unsubscribe();
    releaseFailureWatchers();
    rejectReady(new DOMException('Atomic region was disposed', 'AbortError'));
    inRuntime(() => {
      try { release([releaseFallback, releaseContent, releaseFailures]); }
      finally { clear(); open.parentNode?.removeChild(open); end.parentNode?.removeChild(end); }
    });
  }
  function restart(): void {
    if (state !== 'error') {
      return;
    }

    // Only a request that changed is a new attempt: the kept draft is prepared again in place.
    if (keepsDraft()) {
      updateDraft();
      return;
    }

    releaseFailureWatchers();
    releaseFallback();
    clear();
    start();
  }
  try { start(); }
  catch (cause) {
    try { dispose(); }
    catch (cleanup) { throw new AggregateError([cause, cleanup], '[auwla] atomic creation and rollback failed'); }
    throw cause;
  }
  return {
    get status() { return state; },
    get error() { return failure; },
    get settled() { return readiness; },
    retry,
    /**
     * New authored inputs. A draft that failed on a request is prepared again with them, so only a
     * changed request is sent; a crashed draft is replaced, without retrying old requests.
     */
    restart,
    update() {
      if (keepsDraft()) {
        updateDraft();
        return;
      }
      if (state !== 'pending' && state !== 'active') return;
      try { preparation.run(() => content?.update()); check(); }
      catch (cause) { fail(cause); }
    },
    dispose,
  };
}
