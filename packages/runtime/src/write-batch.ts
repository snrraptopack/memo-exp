/** Compiler-owned local write commits, independent of scheduler eagerness. */
import {
  committing, enqueueEntityInvalidations, getActiveApplicationRuntime, getEntity, getExtensionStore,
  onEntityRender, runInApplicationRuntime, type ApplicationRuntime, type Entity,
} from './kernel';
import { recoveryHooks } from './recovery-hooks';
import { isBuilding } from './build-scope';
import { publishGlobalsAfterHandler } from './globals';
import type { SharedListener } from './setters';
import { advanceWriteEpoch } from './write-epoch';

const pendingBoundaries = new Set<LocalWriteBatch>();
const pendingRecoveries = new Set<LocalWriteBatch>();
let recoveryQueued = false;
// Shared state can dirty several application batches during one listener.
// Wait for the outermost listener across all batches before publishing them.
let listenerDepth = 0;

/** Preserve the operand while committing the synchronous stretch before await. */
export function flushWritesBeforeAwait<T>(value: T): T {
  // App code suspends: what foreign code changed so far commits with the rest.
  recoveryHooks.checkForeign();
  recoveryHooks.recoverMutations();
  flushPendingWrites();
  return value;
}

/** A parent commit can send props that dirty a child in the same stretch. */
function flushPendingWrites(): void {
  while (pendingBoundaries.size > 0) {
    commitBatches(takeGroup(pendingBoundaries), true);
  }
}

/** Keep interleaved applications in first-mark order rather than regrouping them. */
function takeGroup(pending: Set<LocalWriteBatch>, first?: LocalWriteBatch): LocalWriteBatch[] {
  const group: LocalWriteBatch[] = first === undefined ? [] : [first];
  for (const batch of pending) {
    if (group.length > 0 && batch.runtime !== group[0]!.runtime) {
      break;
    }
    pending.delete(batch);
    group.push(batch);
  }
  return group;
}

function scheduleRecovery(): void {
  if (recoveryQueued) {
    return;
  }
  recoveryQueued = true;
  // This shared callback captures no row. Completed batches leave the set
  // immediately, even when the creating task has not yielded yet.
  globalThis.queueMicrotask(recoverWrites);
}

function recoverWrites(): void {
  recoveryQueued = false;
  // No listener is running at a microtask: a count still raised was left by one that threw.
  listenerDepth = 0;
  // A listener that threw before its end left its check of foreign code's changes undone.
  recoveryHooks.checkForeignIfDue();
  while (pendingRecoveries.size > 0) {
    const first = pendingRecoveries.values().next().value!;
    pendingRecoveries.delete(first);
    first.resumeRecovery();
    // Consume only the first recovery before entering opaque observation. If
    // that phase throws, other rows must remain available to the continuation.
    if (pendingRecoveries.size > 0) {
      scheduleRecovery();
    }
    listenerDepth = 0;
    runInApplicationRuntime(first.runtime, recoveryHooks.recoverMutations);
    const group = takeGroup(pendingRecoveries, first);
    for (const batch of group) {
      batch.resumeRecovery();
    }
    commitBatches(group, true);
  }
}

function commitBatches(batches: readonly LocalWriteBatch[], force: boolean): void {
  const runtime = batches[0]!.runtime;
  runInApplicationRuntime(runtime, () => {
    const ids: string[] = [];
    for (const batch of batches) {
      const entity = batch.takeWrite(force);
      // Delayed work must not target a replacement that reused the same id.
      if (entity !== null && getEntity(entity.id) === entity) {
        ids.push(entity.id);
      }
    }
    // The kernel already orders parents before children and completes
    // independent renders after a failure. Publish the entire group together.
    enqueueEntityInvalidations(ids);
  });
}

function createBatchIndex(): WeakMap<Entity, LocalWriteBatch> {
  return new WeakMap();
}

function batchIndex(): WeakMap<Entity, LocalWriteBatch> {
  return getExtensionStore('aw:write-batches', createBatchIndex);
}

function batchIndexFor(runtime: ApplicationRuntime): WeakMap<Entity, LocalWriteBatch> {
  const extensions = runtime.state.extensions;
  let index = extensions.get('aw:write-batches') as WeakMap<Entity, LocalWriteBatch> | undefined;
  if (index === undefined) {
    index = createBatchIndex();
    extensions.set('aw:write-batches', index);
  }
  return index;
}

onEntityRender((entity) => {
  // A parent may mark a child already included in the current kernel commit.
  // Consume that write when the child renders, not when the whole commit ends:
  // a later sibling may still write it again and need another update.
  batchIndex().get(entity)?.beginUpdate();
});

/**
 * Count a listener that belongs to no batch. The recovery microtask resets the count, so one
 * that throws cannot leave it raised and stop later listeners from committing.
 */
function enterListener(): void {
  scheduleRecovery();
  // App code runs: if it throws before `leaveListener`, the recovery microtask still checks
  // what foreign code changed (`runtime/src/mutation.ts`, `checkTouchable`).
  if (listenerDepth === 0) recoveryHooks.foreignBoundary();
  listenerDepth++;
}

/**
 * The outermost listener's return commits what it wrote. Not inside a component's setup, render
 * or effect: a callback that runs there (`items.forEach((item) => total += item)`) leaves its
 * writes to the commit that component is part of, or to the recovery microtask.
 */
function leaveListener(): void {
  listenerDepth--;
  if (listenerDepth === 0 && !isBuilding()) {
    // The app's code ends here: what foreign code changed commits with the rest.
    recoveryHooks.checkForeign();
    publishGlobalsAfterHandler();
    flushPendingWrites();
  }
}

/**
 * A handler of a component with no write batch of its own (it holds no state). Its writes go to
 * other owners (`phase = 1` writing module state another component shows), which commit when
 * the outermost handler returns, as a handler of a component with state does, rather than a
 * microtask later.
 */
export function batchlessListener<T extends (...args: any[]) => any>(callback: T): T {
  return function (this: unknown, ...args: unknown[]) {
    enterListener();
    const result = Reflect.apply(callback, this, args);
    leaveListener();
    return result;
  } as T;
}

/**
 * The start of a function that writes state and is handed to code the compiler cannot see: a
 * subscription, a timer, a listener added with `addEventListener`
 * (`compiler/src/features/handlers/callbacks.ts`). Its body is instrumented rather than
 * wrapped, so the function keeps its identity, name, length and hoisting.
 *
 * One foreign code may call gives something to `given`: its parameters, or `void 0` for none. That
 * code may change later what it passed, and running outside any other code of the app, the function
 * was called by it, or by the page.
 */
export function enterCallback(...given: unknown[]): void {
  if (listenerDepth === 0 && given.length > 0) recoveryHooks.noteOutsideCaller();
  enterListener();
  for (const value of given) recoveryHooks.touchedByForeign(value);
}

/**
 * The end of such a function: commit what it wrote, as an event handler's return does. `leave` is
 * false where the function already left, so it leaves once however it ends (a `finally` that
 * returns again, an async function past its first `await`).
 */
export function leaveCallback<T>(value: T, leave = true): T {
  if (leave) leaveListener();
  return value;
}

/** A call containing an awaited argument can still throw after resumption. */
export function resumeWritesAfterAwait<T>(value: T): T {
  recoveryHooks.resumeMutations();
  return value;
}

/** Authored writes remain illegal when compiler-owned const memos are refreshed. */
export function rejectConstAssignment(): never {
  throw new TypeError('Assignment to constant variable.');
}

/**
 * Whether an assignment left a binding holding the same primitive. Reassigning the
 * same object still reports: code the compiler cannot see may have edited it, and
 * `rows = rows` is how a program says so.
 */
export function unchangedWrite(before: unknown, after: unknown): boolean {
  return Object.is(before, after) && (before === null || (typeof before !== 'object' && typeof before !== 'function'));
}

export interface WriteBatch {
  /** Remember writes during initial rendering without entering unfinished sites. */
  beginMount(): void;
  /** Activate completed sites and settle invalidations from initial rendering. */
  activate(): void;
  mark(): void;
  flush(): void;
  /** Native listeners flush on return and preserve this, arguments and results. */
  listener<T extends (...args: any[]) => any>(callback: T): T;
  /** The listener each event's rows share (`setters.ts`), read for every row created. */
  rowListeners?: Record<string, SharedListener>;
}

/** State lives on the batch; helper methods are shared rather than per-row closures. */
class LocalWriteBatch implements WriteBatch {
  readonly runtime = getActiveApplicationRuntime();
  // Remember the creating application's index lazily when a boundary queues a write.
  private registered = false;
  private active = false;
  private mounting = false;
  private dirty = false;
  private depth = 0;

  private boundMark?: () => void;

  constructor(private readonly entity: Entity) {}

  // An ordinary prop read can finish without a subscription. Bind only
  // when a subscriber or a writer first needs the stable callback.
  get mark(): () => void {
    return this.boundMark ??= this.markWrite.bind(this);
  }

  set mark(callback: () => void) {
    this.boundMark = callback;
  }

  beginMount(): void {
    this.mounting = true;
  }

  activate(): void {
    this.active = true;
    this.mounting = false;
    if (this.dirty) {
      this.queueBoundary();
      if (listenerDepth === 0) {
        this.flush();
      }
    }
  }

  private markWrite(): void {
    advanceWriteEpoch();
    if (!this.active) {
      // Setup seeds native values. Initial rendering remembers invalidations
      // without entering sites that have not finished mounting yet.
      if (this.mounting) {
        this.dirty = true;
      }
      return;
    }
    this.dirty = true;
    // A parent rendering in a commit sends props that mark a child: the child joins that commit,
    // which drains whatever its renders mark, rather than waiting for a later task (and a frame
    // with a scheduler that waits for one). A mark from the entity's own render keeps the
    // pending path, as before.
    const commit = committing(this.runtime);
    if (commit !== undefined && commit.rendering !== null && commit.rendering !== this.entity.id && this.depth === 0) {
      commitBatches([this], true);
      return;
    }
    this.queueBoundary();
  }

  private queueBoundary(): void {
    // The render hook only needs to find a batch that could have a pending
    // write. A batch consumed synchronously in commitBatches is already clean.
    if (!this.registered) {
      batchIndexFor(this.runtime).set(this.entity, this);
      this.registered = true;
    }
    pendingBoundaries.add(this);
    this.queueRecovery();
  }

  flush(): void {
    commitBatches([this], false);
  }

  listener<T extends (...args: any[]) => any>(callback: T): T {
    const batch = this;
    return function (this: unknown, ...args: unknown[]) {
      batch.queueRecovery();
      // A boundary of the app's code, as `enterListener` and `leaveListener` mark one.
      if (listenerDepth === 0) recoveryHooks.foreignBoundary();
      batch.depth++;
      listenerDepth++;
      const result = Reflect.apply(callback, this, args);
      batch.depth--;
      listenerDepth--;
      if (listenerDepth === 0) {
        recoveryHooks.checkForeign();
        publishGlobalsAfterHandler();
        flushPendingWrites();
      }
      batch.releaseRecovery();
      return result;
    } as T;
  }

  beginUpdate(): void {
    this.dirty = false;
    pendingBoundaries.delete(this);
    this.releaseRecovery();
  }

  resumeRecovery(): void {
    this.depth = 0;
  }

  takeWrite(force: boolean): Entity | null {
    if (!this.active || !this.dirty || (!force && this.depth !== 0)) {
      this.releaseRecovery();
      return null;
    }
    this.beginUpdate();
    return this.entity;
  }

  private queueRecovery(): void {
    pendingRecoveries.add(this);
    scheduleRecovery();
  }

  private releaseRecovery(): void {
    if (this.depth === 0 && (!this.active || !this.dirty)) {
      pendingRecoveries.delete(this);
    }
  }
}

export function createWriteBatch(entity: Entity): WriteBatch {
  return new LocalWriteBatch(entity);
}
