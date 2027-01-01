/** Compiler-owned atomic range: staged discovery, adoption and owned retry. */
import { getActiveApplicationRuntime, getActiveEnvironment, runWithApplicationRuntime } from './kernel';
import { createRenderPreparation, type RenderPreparation } from './preparation';
import type { CondEntry } from './cond';
import { HydrationMismatchError } from './hydration-error';
import { rootNodes } from './jsx-dom';
import { placeNodes } from './place-nodes';
import { noteRenderReadiness } from './render-readiness';
import { toPresentationError } from './presentation-error';
import { installedServerViews } from './view-bridge';

/**
 * Where a prepared region's nodes go. In a browser, between its two comments, with a draft staged
 * in a fragment off the page (`domRange`). On a server nothing reads those nodes, so the range is a
 * record the server's view prints between the same two comments, numbered as the browser's
 * creations are (`viewPrepared`, `packages/server/src/view.ts`). The region's decisions are written
 * once, below, for both.
 *
 * A tuple the region takes apart into locals, so a browser's bundle carries no member names for it.
 */
export type PreparedRange = readonly [
  /** What the region returns as its nodes: its holder's, or the record. */
  nodes: () => Node[],
  /** Shows `nodes` at the end of the range. */
  show: (nodes: readonly Node[]) => void,
  /** Takes what the range shows off the page. */
  clear: () => void,
  /** Takes the range away, its comments with it. */
  remove: () => void,
  /** A new off-screen group for a draft. */
  stage: () => void,
  /** Puts a draft's nodes in the off-screen group. */
  hold: (nodes: readonly Node[]) => void,
  /** Shows the off-screen group in place of what the range showed. */
  publish: () => void,
  /** Takes what the range shows back off-screen. */
  withdraw: () => void,
  /** Lets go of what the off-screen group holds. */
  release: () => void,
];

/** A browser's range: two comments in `parent`, or in a fragment of their own. */
function domRange(parent: Node | undefined, id: string): PreparedRange {
  const document = getActiveEnvironment().document;
  const holder = parent ?? document.createDocumentFragment();
  const open = document.createComment(`aw:g:${id}`);
  const end = document.createComment('/aw');
  let detached: DocumentFragment;
  holder.appendChild(open);
  holder.appendChild(end);
  /** Takes the nodes between the comments out: into `into`, or away. */
  const takeOut = (into?: Node) => {
    if (open.parentNode === null || open.parentNode !== end.parentNode) return;
    for (let node; (node = open.nextSibling) !== null && node !== end;) {
      if (into === undefined) open.parentNode.removeChild(node);
      else into.appendChild(node);
    }
  };
  const show = (nodes: readonly Node[]) => placeNodes(end.parentNode!, nodes, end);
  return [
    () => rootNodes(holder),
    show,
    takeOut,
    () => { takeOut(); open.remove(); end.remove(); },
    () => { detached = getActiveEnvironment().document.createDocumentFragment(); },
    (nodes) => placeNodes(detached, nodes, null),
    () => { takeOut(); show([detached]); },
    () => takeOut(detached),
    () => detached.replaceChildren(),
  ];
}

/**
 * @internal Factories return compiler-owned entries, never authored JSX. Its comments go in
 * `parent`, or, without one, in a holder of the region's own, whose nodes `nodes()` gives.
 */
export function createPreparedRegion(
  parent: Node | undefined,
  id: string,
  create: () => CondEntry,
  pending?: () => CondEntry,
  error?: (cause: unknown, retry: () => Promise<void>) => CondEntry,
  /** Told of a failed request that no `error` shows: the pending arm stays, and this may ask again. Without it the failure is thrown. */
  unshown?: (cause: unknown, retry: () => Promise<void>) => void,
) {
  const runtime = getActiveApplicationRuntime();
  const inRuntime = <T>(run: () => T): T => runWithApplicationRuntime(runtime, run);
  // A server's document gives a record; a browser's, or a server's rendering no views, the comments.
  const [nodes, show, clear, remove, stage, hold, publish, withdrawRange, releaseStaged] =
    installedServerViews()?.prepared(id, parent === undefined) ?? domRange(parent, id);
  // The outer uncommitted generation owns first-mount readiness and lifecycle.
  const enclosing = runtime.state.preparation as RenderPreparation | undefined;
  if (enclosing !== undefined) {
    let entry: CondEntry;
    try {
      entry = create();
      show(entry.nodes);
    } catch (cause) {
      remove();
      throw cause;
    }
    let disposed = false;
    return {
      nodes,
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
          finally { remove(); }
        });
      },
    };
  }
  let preparation: RenderPreparation;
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
    release([() => preparation.dispose(), () => previous?.dispose?.(), releaseStaged]);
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
   * A kept draft that is not shown lives off-screen (`stage`). `check` inserts a ready draft
   * before its activation runs, so a request can fail while it is in the page: its nodes go back
   * off-screen, not away with `clear` (review, 2026-12-04: recovery then found it `published` and
   * never inserted it again).
   */
  const withdraw = () => {
    if (!published) return;
    published = false;
    withdrawRange();
  };
  /** The error policy, for `failure`. A failed error renderer escapes rather than selecting itself recursively. */
  const showFailure = () => {
    const token = generation;
    const again = () => token === generation ? retry() : Promise.resolve();
    if (error === undefined) {
      if (keepsDraft() && unshown !== undefined) {
        // The author wrote nothing for a request that failed, so it still says that it waits. Taking that away left an
        // empty page, without so much as its way back, on a phone out of reach of the server (2026-12-31).
        if (fallback === undefined) showPending();
        unshown(failure, again);
        return;
      }
      releaseFallback();
      clear();
      throw failure;
    }
    releaseFallback();
    clear();
    fallback = error(toPresentationError(failure), again);
    show(fallback.nodes);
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
    if (!published) { publish(); published=true; }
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
    if (pending !== undefined) {
      fallback = pending();
      show(fallback.nodes);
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
    if (state === 'pending') showPending();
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
    stage();
    preparation = createRenderPreparation(fail);
    const current = preparation;
    releaseFailures = () => current.releaseFailures();
    unsubscribe = preparation.subscribe(check);
    try {
      content = preparation.run(create);
      hold(content.nodes);
      check();
      if (state === 'pending') showPending();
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
      finally { remove(); }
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
    nodes,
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
