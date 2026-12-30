/** Runtime invocation ownership for compiled setup and memo replay. */
import {
  getActiveApplicationRuntime,
  getEntity,
  known,
  onCommitFinished,
  onRuntimeDisposed,
  runInApplicationRuntime,
  unregisterSubtree,
  type ApplicationRuntime,
  type Entity,
} from './kernel';
import { recoveryHooks } from './recovery-hooks';

interface BuildStore {
  /**
   * The application the frames belong to; null once it is disposed. A reset queued for the next
   * microtask holds the store (`pendingResets`), and a server render disposes its runtime before
   * that microtask runs: the store must not keep the disposed runtime alive until then.
   */
  runtime: ApplicationRuntime | null;
  current: BuildFrame | null;
  epoch: number;
  queued: boolean;
}

interface MutableBuildFrame {
  readonly owner: object;
  readonly scope: object;
  previous: BuildFrame | null;
  epoch: number;
  pass: number;
  invocation: boolean;
  sourceOwned: boolean;
  onAbandon?: () => void;
  setupEntity?: Entity;
  store: BuildStore;
  captured?: boolean;
}

export interface BuildFrame {
  readonly owner: object;
  readonly scope: object;
  readonly previous: BuildFrame | null;
  readonly epoch: number;
  /** Distinguishes consecutive uses of one frame, even within the same synchronous turn. */
  readonly pass: number;
  readonly invocation: boolean;
  /** True when this frame or any enclosing frame is owned by `@auwla/data`'s `ownSourceFrame`. */
  sourceOwned: boolean;
  readonly onAbandon?: () => void;
  /** Only component setup owns an unfinished entity. An update never does. */
  readonly setupEntity?: Entity;
  readonly store: BuildStore;
}

export interface BuildScope {
  enter(onAbandon?: () => void): BuildFrame;
  leave(frame: BuildFrame): void;
  building(): boolean;
  active(): boolean;
  finish<T>(frame: BuildFrame, value: T): T;
}

interface SetupScope extends BuildScope {
  enterSetup(entity: Entity): BuildFrame;
}

function buildStore(): BuildStore {
  const runtime = known.runtime ?? getActiveApplicationRuntime();
  let store = runtime.state.buildScope as BuildStore | undefined;
  if (store === undefined) {
    store = {
      runtime,
      current: null,
      epoch: 0,
      queued: false,
    };
    runtime.state.buildScope = store;
  }
  return store;
}

/** Asked at every read of a name that callbacks share, so it makes no store and no call. */
export function isBuilding(): boolean {
  const store = (known.runtime ?? getActiveApplicationRuntime()).state.buildScope as BuildStore | undefined;
  return store !== undefined && store.current !== null;
}

/** Feature-owned context follows the same frames and exception recovery as setup. */
export function currentBuildFrame(): BuildFrame | null {
  const store = (known.runtime ?? getActiveApplicationRuntime()).state.buildScope as BuildStore | undefined;
  return store === undefined ? null : store.current;
}

/**
 * Run `run` with no build frame, as a module's top level runs. A server render
 * builds a module's request-owned state the first time it is touched, which can
 * be in the middle of a component's setup; that state must not join the
 * component's frame (`module-state.ts`).
 */
export function outsideBuild<T>(run: () => T): T {
  const store = buildStore();
  const current = store.current;
  store.current = null;
  try {
    return run();
  } finally {
    store.current = current;
  }
}

/** Effect-owned locals are native invocation values, not independent memos. */
export function isEffectInvocation(): boolean {
  return buildStore().current?.invocation ?? false;
}

/** Disposing a runtime unregistered everything its frames could abandon: they leave with it. */
onRuntimeDisposed((runtime) => {
  const store = runtime.state.buildScope as BuildStore | undefined;
  if (store === undefined) return;
  store.runtime = null;
  store.current = null;
  store.epoch++;
});

/**
 * Stores whose frames a throwing setup may have left, reset together at the next microtask. One
 * microtask for all of them: a queued microtask keeps the async context it was queued in, which
 * holds the render's runtime, so one per render kept each server render alive until the caller's
 * job ended, and a loop of synchronous renders grew the heap by every one.
 *
 * An array, replaced once taken, and not a `Set`: V8 links the table a `Set` clears to the one
 * after it, so one finished render that outlived a young collection kept every later one alive
 * until the next full collection. Collecting then cost more than rendering.
 */
let pendingResets: BuildStore[] = [];

function queueReset(store: BuildStore): void {
  if (store.queued) return;
  store.queued = true;
  pendingResets.push(store);
  if (pendingResets.length === 1) globalThis.queueMicrotask(resetPending);
}

function resetPending(): void {
  // A reset may enter a scope again (an abandoned setup's cleanup), which queues anew.
  const stores = pendingResets;
  pendingResets = [];
  for (const store of stores) {
    store.queued = false;
    reset(store);
  }
}

function reset(store: BuildStore): void {
  const runtime = store.runtime;
  if (runtime === null) return;
  // A queued reset may run while another application is active. Both teardown
  // and collector recovery still belong to the application that owns the frames.
  runInApplicationRuntime(runtime, () => {
    settleAbandoned(store, null);
    store.current = null;
    store.epoch++;
    recoveryHooks.resetComputations();
  });
}

function settleAbandoned(store: BuildStore, stop: BuildFrame | null): void {
  for (let frame = store.current; frame !== null && frame !== stop; frame = frame.previous) {
    // Recovery can run after a retry has already mounted the same id.
    const entity = frame.setupEntity;
    if (entity !== undefined && getEntity(entity.id) === entity) {
      unregisterSubtree(entity.id);
    }
    frame.onAbandon?.();
  }
}

onCommitFinished((failed) => {
  if (failed) {
    reset(buildStore());
  }
});

/**
 * Restore the dynamic owner at an authored catch/finally boundary. `kept`: whether what this
 * returns can be called after the frames it restores have ended, which then may not be used again.
 * A runtime `try` around one synchronous call can't, and its frames stay reusable.
 */
export function captureBuildScope(kept = true): () => void {
  const store = buildStore();
  const current = store.current;
  if (kept) {
    for (let frame = current as MutableBuildFrame | null; frame !== null && frame.captured !== true; frame = frame.previous as MutableBuildFrame | null) {
      frame.captured = true;
    }
  }
  const epoch = store.epoch;
  const restoreComputation = recoveryHooks.captureComputations(kept);
  const restoreMutations = recoveryHooks.captureMutations();
  return () => {
    // A disposed application has no owner to restore.
    const runtime = store.runtime;
    if (runtime === null) return;
    // Recovery belongs to the captured application even if another one is
    // currently active. Mutation notifications can consult that active context.
    runInApplicationRuntime(runtime, () => {
      // An async continuation must not revive an owner from a finished turn.
      if (store.epoch === epoch) {
        settleAbandoned(store, current);
        store.current = current;
        restoreComputation();
        restoreMutations();
      }
    });
  };
}

/**
 * Run `run()` in a guarded scope. Only when it throws does `onCatch` receive a `restore` callback, which restores the exact
 * build, computation and mutation scopes, as `captureBuildScope(false)` does.
 *
 * Every expression of an app that may read a request runs in one, and hardly any throws. So what a throw goes back to is read
 * here into variables, with no call and nothing made: in an interpreter a guard costs about what its calls do.
 */
export function tryBuildScope<T, R>(
  run: () => T,
  onCatch: (error: unknown, restore: () => void) => R,
  activeFrame?: BuildFrame | null,
): T | R {
  const store = activeFrame != null ? activeFrame.store : buildStore();
  const current = store.current;
  const epoch = store.epoch;
  let running: unknown = null;
  let notifying: unknown = null;
  let singleNotifying: unknown = null;
  let calls = 0;
  let opened = 0;
  const application = store.runtime;
  if (application !== null) {
    const { computation, mutations } = application.state;
    if (computation !== undefined) {
      running = computation.current;
      notifying = computation.notifying;
      singleNotifying = computation.singleNotifying;
    }
    if (mutations !== undefined) {
      calls = mutations.compiled.length;
      opened = mutations.opened;
    }
  }
  try {
    return run();
  } catch (error) {
    return onCatch(error, () => {
      const runtime = store.runtime;
      if (runtime === null) return;
      runInApplicationRuntime(runtime, () => {
        if (store.epoch !== epoch) return;
        settleAbandoned(store, current);
        store.current = current;
        const { computation } = runtime.state;
        if (computation !== undefined) {
          computation.current = running;
          computation.notifying = notifying;
          computation.singleNotifying = singleNotifying;
        }
        recoveryHooks.recoverMutationsSince(opened, calls);
      });
    });
  }
}

/** A class, not closures: a component row creates one per instance. */
class Scope implements SetupScope {
  private readonly store = buildStore();
  // A lexical block shares its surrounding setup's write ownership, but needs
  // a distinct scope identity to tell whether that particular block is active.
  private readonly owner: object;
  private reusable: MutableBuildFrame | null = null;
  private reusableActive = false;

  constructor(private readonly shared: boolean, inheritOwner: boolean, private readonly invocation: boolean) {
    this.owner = inheritOwner ? this.store.current?.owner ?? this : this;
  }

  private activeStore(): BuildStore {
    return this.shared ? buildStore() : this.store;
  }

  enter(onAbandon?: () => void): BuildFrame {
    return this.open(onAbandon);
  }

  enterSetup(entity: Entity): BuildFrame {
    return this.open(undefined, entity);
  }

  private open(onAbandon?: () => void, setupEntity?: Entity): BuildFrame {
    const active = this.activeStore();
    let frame: MutableBuildFrame;
    if (!this.shared && !this.reusableActive) {
      if (this.reusable === null) {
        this.reusable = {
          owner: this.owner,
          scope: this,
          previous: active.current,
          epoch: active.epoch,
          pass: 0,
          onAbandon,
          setupEntity,
          store: active,
          invocation: this.invocation || (active.current?.invocation ?? false),
          sourceOwned: active.current?.sourceOwned ?? false,
        };
      } else {
        frame = this.reusable;
        frame.previous = active.current;
        frame.epoch = active.epoch;
        frame.pass++;
        frame.onAbandon = onAbandon;
        frame.setupEntity = setupEntity;
        frame.store = active;
        frame.invocation = this.invocation || (active.current?.invocation ?? false);
        frame.sourceOwned = active.current?.sourceOwned ?? false;
      }
      frame = this.reusable;
      this.reusableActive = true;
    } else {
      frame = {
        owner: this.owner,
        scope: this,
        previous: active.current,
        epoch: active.epoch,
        pass: 0,
        onAbandon,
        setupEntity,
        store: active,
        invocation: this.invocation || (active.current?.invocation ?? false),
        sourceOwned: active.current?.sourceOwned ?? false,
      };
    }
    active.current = frame;
    // A throwing setup cannot execute its leave. Discard abandoned frames
    // at the next synchronous boundary without wrapping authored code.
    queueReset(active);
    return frame;
  }

  leave(frame: BuildFrame): void {
    const active = frame.store;
    if (frame.epoch !== active.epoch) {
      return;
    }
    active.current = frame.previous;
    if (frame === this.reusable && (frame as MutableBuildFrame).captured !== true) {
      this.reusable.previous = null;
      this.reusable.onAbandon = undefined;
      this.reusable.setupEntity = undefined;
      this.reusableActive = false;
    }
  }

  building(): boolean {
    return (this.shared || getActiveApplicationRuntime() === this.store.runtime) && this.activeStore().current?.owner === this.owner;
  }

  active(): boolean {
    if (!this.shared && getActiveApplicationRuntime() !== this.store.runtime) {
      return false;
    }
    const active = this.activeStore();
    for (let frame = active.current; frame !== null; frame = frame.previous) {
      if (frame.scope === this && frame.epoch === active.epoch) {
        return true;
      }
    }
    return false;
  }

  finish<T>(frame: BuildFrame, value: T): T {
    this.leave(frame);
    return value;
  }
}

/** Each invocation has its own identity, even when an entity id is reused. */
export function createBuildScope(shared = false, inheritOwner = false, invocation = false): SetupScope {
  return new Scope(shared, inheritOwner, invocation);
}
