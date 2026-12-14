/** Runtime invocation ownership for compiled setup and memo replay. */
import {
  getActiveApplicationRuntime,
  getEntity,
  getExtensionStore,
  onCommitFinished,
  runInApplicationRuntime,
  unregisterSubtree,
  type ApplicationRuntime,
  type Entity,
} from './kernel';
import { recoveryHooks } from './recovery-hooks';

interface BuildStore {
  readonly runtime: ApplicationRuntime;
  current: BuildFrame | null;
  epoch: number;
  queued: boolean;
}

export interface BuildFrame {
  readonly owner: object;
  readonly scope: object;
  readonly previous: BuildFrame | null;
  readonly epoch: number;
  readonly invocation: boolean;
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
  return getExtensionStore('aw:build-scope', () => ({
    runtime: getActiveApplicationRuntime(),
    current: null,
    epoch: 0,
    queued: false,
  }));
}

export function isBuilding(): boolean {
  return buildStore().current !== null;
}

/** Feature-owned context follows the same frames and exception recovery as setup. */
export function currentBuildFrame(): BuildFrame | null {
  return buildStore().current;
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

function reset(store: BuildStore): void {
  // A queued reset may run while another application is active. Both teardown
  // and collector recovery still belong to the application that owns the frames.
  runInApplicationRuntime(store.runtime, () => {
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

/** Restore the dynamic owner at an authored catch/finally boundary. */
export function captureBuildScope(): () => void {
  const store = buildStore();
  const current = store.current;
  const epoch = store.epoch;
  const restoreComputation = recoveryHooks.captureComputations();
  const restoreMutations = recoveryHooks.captureMutations();
  return () => {
    // Recovery belongs to the captured application even if another one is
    // currently active. Mutation notifications can consult that active context.
    runInApplicationRuntime(store.runtime, () => {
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

/** A class, not closures: a component row creates one per instance. */
class Scope implements SetupScope {
  private readonly store = buildStore();
  // A lexical block shares its surrounding setup's write ownership, but needs
  // a distinct scope identity to tell whether that particular block is active.
  private readonly owner: object;

  constructor(private readonly shared: boolean, inheritOwner: boolean, private readonly invocation: boolean) {
    this.owner = inheritOwner ? this.store.current?.owner ?? {} : {};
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
    const frame: BuildFrame = {
      owner: this.owner, scope: this, previous: active.current, epoch: active.epoch, onAbandon, setupEntity, store: active,
      invocation: this.invocation || (active.current?.invocation ?? false),
    };
    active.current = frame;
    if (!active.queued) {
      active.queued = true;
      // A throwing setup cannot execute its leave. Discard abandoned frames
      // at the next synchronous boundary without wrapping authored code.
      globalThis.queueMicrotask(() => {
        active.queued = false;
        reset(active);
      });
    }
    return frame;
  }

  leave(frame: BuildFrame): void {
    const active = frame.store;
    if (frame.epoch !== active.epoch) {
      return;
    }
    active.current = frame.previous;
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
