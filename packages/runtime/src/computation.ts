/** Dependencies reached through compiled callbacks during an opaque computation. */
import { getActiveApplicationRuntime, getExtensionStore, onCommitFinished, onEntityDispose, peekExtensionStore, type ApplicationRuntime, type Entity, type KernelState } from './kernel';
import { advanceWriteEpoch } from './write-epoch';
import { recoveryHooks, SLOW_CAPTURE } from './recovery-hooks';
import type { WriteBatch } from './write-batch';

type Version = () => number;
interface Dependency {
  readonly read: Version;
  seen: number;
  /** A keyed dependency: only whether `value() === equals` matters (`trackEquals`). */
  readonly keyed?: { readonly value: () => unknown; readonly equals: unknown; readonly version: Version };
}

/**
 * Computations that read a key only through `value === k`, by `k`. Changing the
 * value from `a` to `b` can flip the comparison only where `k` is `a` or `b`. So
 * a publish notifies those keyed by the new value plus those that matched
 * before (`matched`), not every reader: selecting one of 10k rows wakes two.
 */
interface KeyedIndex {
  readonly value: () => unknown;
  readonly byValue: Map<unknown, Set<Computation>>;
  readonly matched: Set<Computation>;
}
const keyedIndexes = new WeakMap<object, KeyedIndex>();

/** A running computation. Maps and sets are created on first use: most sites track nothing. */
interface Frame {
  /** A saved scope can refer to this frame again after the current read. */
  captured?: boolean;
  dependencies: Map<object, Dependency> | null;
  /** Bindings this run assigned as its own output (`noteOwnOutput`). */
  writes: Set<object> | null;
  /** State this run edited that another owner holds (`publishVersions`). */
  edited: Set<object> | null;
  /** Of `edited`, the keys this run had read before it first edited them: the edit was guarded. */
  readBeforeEdit: Set<object> | null;
  /** Of `edited`, the keys this run read again after editing them. */
  readAfterEdit: Set<object> | null;
  previous: Frame | null;
}

/** Notes, for the running computation, a read of `key` after it edited it (`Computation.end`). */
function noteReadAfterEdit(frame: Frame, key: object): void {
  if (frame.edited?.has(key) === true) (frame.readAfterEdit ??= new Set()).add(key);
}

interface ComputationStore {
  current: Frame | null;
  spareSite?: Computation | undefined;
  notifying: Set<Computation> | null;
  singleNotifying: Computation | null;
  queuedRecovery: boolean;
}

function store(): ComputationStore {
  const kernelState = getActiveApplicationRuntime().state;
  let current = kernelState.computation as ComputationStore | undefined;
  if (current === undefined) {
    current = {
      current: null,
      notifying: null,
      singleNotifying: null,
      queuedRecovery: false,
    };
    kernelState.computation = current;
  }
  return current;
}

const subscribers = new WeakMap<object, Set<Computation>>();

type OwnedComputations = Map<string, Set<Computation>>;

function owned(): OwnedComputations {
  return getExtensionStore('aw:owned-computations', () => new Map<string, Set<Computation>>());
}

function ownershipReference(): WeakRef<OwnedComputations> {
  // Share one weak handle per application. Keeping an empty collector alive
  // must not retain every other collector through the application's registry.
  return getExtensionStore('aw:computation-ownership-reference', () => new WeakRef(owned()));
}

function ownershipReferenceFor(runtime: ApplicationRuntime | undefined): WeakRef<OwnedComputations> {
  if (runtime === undefined) return ownershipReference();
  const extensions = runtime.state.extensions;
  const existing = extensions.get('aw:computation-ownership-reference') as WeakRef<OwnedComputations> | undefined;
  if (existing !== undefined) return existing;
  let owners = extensions.get('aw:owned-computations') as OwnedComputations | undefined;
  if (owners === undefined) {
    owners = new Map<string, Set<Computation>>();
    extensions.set('aw:owned-computations', owners);
  }
  const ref = new WeakRef(owners);
  extensions.set('aw:computation-ownership-reference', ref);
  return ref;
}

/** Create the callback outside a notification wave's lexical environment. */
function scheduleRecovery(state: ComputationStore): void {
  if (state.queuedRecovery) {
    return;
  }
  state.queuedRecovery = true;
  globalThis.queueMicrotask(() => {
    state.queuedRecovery = false;
    state.notifying = null;
    state.singleNotifying = null;
  });
}

onEntityDispose((id) => {
  const owners = peekExtensionStore<OwnedComputations>('aw:owned-computations');
  if (owners === undefined || owners.size === 0) return;
  const computations = owners.get(id);
  if (computations === undefined) return;
  for (const computation of computations) computation.dispose();
  owners.delete(id);
});

/** Whether shared state was written without a report since the index of who holds what last looked (`mutation.ts`). */
export const unreported = { writes: false };

/**
 * The running computation assigned `written` while building it, which publishes nothing. It is
 * still an output: `s = s || {}` must not depend on `s`, or a later edit of `s` would replay it.
 */
export function noteOwnOutput(written: object): void {
  unreported.writes = true;
  const current = store().current;
  if (current !== null) (current.writes ??= new Set()).add(written);
}

/**
 * The running computation edited `written`, state that another owner holds (a module's Map, as
 * `if (!seen.includes(name)) seen.push(name)` in a helper does). Unlike an output it is still an
 * input when the computation reads it again afterwards (`Computation.end`).
 */
function noteOwnEdit(written: object): void {
  const current = store().current;
  if (current === null) return;
  // Read before its first edit in this run: `seen.includes(name)` guarding `seen.push(name)`.
  if (current.edited?.has(written) !== true && current.dependencies?.has(written) === true) {
    (current.readBeforeEdit ??= new Set()).add(written);
  }
  (current.edited ??= new Set()).add(written);
}

/**
 * Single-key publish fast path: avoids allocating `Set`s and key arrays for the
 * common case of one shared binding with 0 or 1 subscriber and no keyed index.
 */
export function publishVersion(key: object, written?: object): void {
  advanceWriteEpoch();
  if (written !== undefined) noteOwnEdit(written);
  const subs = subscribers.get(key);
  const keyed = keyedIndexes.get(key);
  if ((subs === undefined || subs.size === 0) && keyed === undefined) return;
  const state = store();
  const outer = state.notifying === null && state.singleNotifying === null;
  if (outer) {
    scheduleRecovery(state);
  }
  if (keyed === undefined && subs !== undefined && subs.size === 1) {
    const computation = subs.values().next().value!;
    if (state.singleNotifying === computation || state.notifying?.has(computation) === true) {
      return;
    }
    if (outer) {
      state.singleNotifying = computation;
      computation.notify!();
      state.singleNotifying = null;
      state.notifying = null;
    } else {
      const notified = state.notifying ?? (state.notifying = new Set([state.singleNotifying!]));
      notified.add(computation);
      computation.notify!();
    }
    return;
  }
  publishVersionsInternal([key], state, outer);
}

export function publishVersions(keys: readonly object[], written?: object): void {
  if (keys.length === 1) {
    publishVersion(keys[0]!, written);
    return;
  }
  advanceWriteEpoch();
  if (written !== undefined) noteOwnEdit(written);
  const state = store();
  const outer = state.notifying === null && state.singleNotifying === null;
  if (outer) {
    // A throwing subscriber skips the synchronous reset below. Recover once
    // per application task, without capturing this wave's subscriber set.
    scheduleRecovery(state);
  }
  publishVersionsInternal(keys, state, outer);
}

function publishVersionsInternal(keys: readonly object[], state: ComputationStore, outer: boolean): void {
  // A shared memo can publish another version while its subscriber runs. Keep
  // one notification set for the whole wave so cycles cannot notify forever.
  const notified = state.notifying ?? (state.singleNotifying !== null ? new Set([state.singleNotifying]) : new Set<Computation>());
  state.notifying = notified;

  const notifications = new Set<Computation>();
  for (const key of keys) {
    const subs = subscribers.get(key);
    if (subs !== undefined) {
      for (const computation of subs) {
        notifications.add(computation);
      }
    }
    const keyed = keyedIndexes.get(key);
    if (keyed !== undefined) {
      for (const computation of keyed.matched) notifications.add(computation);
      const matchedByValue = keyed.byValue.get(keyed.value());
      if (matchedByValue !== undefined) {
        for (const computation of matchedByValue) notifications.add(computation);
      }
    }
  }
  for (const computation of notifications) {
    if (notified.has(computation)) {
      continue;
    }
    notified.add(computation);
    const notify = computation.notify!;
    notify();
  }
  if (outer) {
    state.notifying = null;
    state.singleNotifying = null;
  }
}

/**
 * Whether a computation is running, so a read would be recorded. A library that follows its own
 * state for compiled code (`router/src/route-reads.ts`) sets nothing up for reads nobody follows.
 */
export function tracking(): boolean {
  return store().current !== null;
}

/**
 * `read()`, recording nothing in the running computation. The compiler reads the state an edit
 * changes this way (`lifecycle` in `lifecycle.push(x)`): finding the object to edit is not a read
 * of what it holds, and an effect that only writes some state must not depend on it and re-run
 * itself (`wiki/compiler/handlers.md`, "Edits are not reads").
 */
export function untracked<T>(read: () => T): T {
  const state = store();
  const current = state.current;
  if (current === null) return read();
  state.current = null;
  try {
    return read();
  } finally {
    state.current = current;
  }
}

export function trackRead<T>(version: Version, value: T, key: object = version): T {
  const current = store().current;
  if (current === null) return value;
  const dependencies = current.dependencies ??= new Map();
  const existing = dependencies.get(key);
  // Rows of one list read the same binding thousands of times in one frame.
  // The latest read sets what the computation saw, as a new record would.
  if (existing !== undefined && existing.read === version && existing.keyed === undefined) {
    existing.seen = version();
  } else {
    dependencies.set(key, { read: version, seen: version() });
  }
  noteReadAfterEdit(current, key);
  return value;
}

/**
 * Module namespaces reached by `import()`, and how to observe each. A native namespace reports
 * no reads and can sit in any variable, so a property read of a value the compiler cannot
 * identify asks here first (`wiki/compiler/linking.md`, "A namespace from import()").
 */
const namespaces = new WeakMap<object, () => void>();

export function observeNamespace(namespace: object, observe: () => void): void {
  namespaces.set(namespace, observe);
}

/** Returns `value`. A `WeakMap` gives nothing for a key that is not an object. */
export function readNamespace<T>(value: T): T {
  namespaces.get(value as object)?.();
  return value;
}

/**
 * `value === other`, where `value` was just read from `peek` (the binding behind
 * `key`). The running computation depends only on the result, so it is notified
 * only when the value becomes or stops being `other` (`KeyedIndex`). A second
 * comparison with another `other`, or a plain read, of the same key in one
 * computation falls back to a plain dependency on `version`.
 */
export function trackEquals(value: unknown, other: unknown, peek: () => unknown, version: Version, key: object): boolean {
  const result = value === other;
  const current = store().current;
  if (current === null) return result;
  // A plain dependency on the key already covers this comparison (`depend`),
  // so thousands of rows comparing one key allocate nothing after the merge.
  const existing = current.dependencies?.get(key);
  if (existing !== undefined && existing.keyed === undefined) return result;
  depend(current, key, {
    read: () => (peek() === other ? 1 : 0), seen: result ? 1 : 0, keyed: { value: peek, equals: other, version },
  });
  return result;
}

/**
 * Add `dependency` on `key` to `frame`. One frame holds one dependency per key:
 * a plain read replaces it, a keyed read adds nothing to an existing plain one,
 * and keyed reads of two different values merge into a plain dependency on the
 * key's version, which wakes on any change.
 */
function depend(frame: Frame, key: object, dependency: Dependency): void {
  noteReadAfterEdit(frame, key);
  const dependencies = frame.dependencies ??= new Map();
  const existing = dependencies.get(key);
  if (existing === undefined || dependency.keyed === undefined) {
    dependencies.set(key, dependency);
  } else if (existing.keyed !== undefined && !Object.is(existing.keyed.equals, dependency.keyed.equals)) {
    const version = existing.keyed.version;
    dependencies.set(key, { read: version, seen: version() });
  }
}

/**
 * Whether a value the running computation read has changed since it last settled. Only a
 * computation begun without a reset (`begin(false)`) still holds its reads while it runs
 * (`whenQuiet` in `row-list.ts`).
 */
export function runningReadsChanged(): boolean {
  const dependencies = store().current?.dependencies;
  if (dependencies == null) return false;
  for (const dependency of dependencies.values()) {
    if (dependency.read() !== dependency.seen) return true;
  }
  return false;
}

export function resetComputationScope(): void {
  const state = store();
  state.current = null;
  state.notifying = null;
  state.singleNotifying = null;
}

export function captureComputationScope(kept = true): () => void {
  const state = store();
  const frame = state.current;
  if (frame !== null && kept) frame.captured = true;
  const notifying = state.notifying;
  const singleNotifying = state.singleNotifying;
  return () => {
    state.current = frame;
    state.notifying = notifying;
    state.singleNotifying = singleNotifying;
  };
}

onCommitFinished((failed) => {
  if (failed) {
    resetComputationScope();
  }
});

recoveryHooks.resetComputations = resetComputationScope;
recoveryHooks.captureComputations = captureComputationScope;
recoveryHooks.peekComputation = (kernelState?: KernelState): unknown => {
  const state = (kernelState !== undefined
    ? kernelState.computation
    : getActiveApplicationRuntime().state.computation) as ComputationStore | undefined;
  if (state === undefined) return null;
  if (state.notifying !== null || state.singleNotifying !== null) return SLOW_CAPTURE;
  return state.current;
};
recoveryHooks.restoreComputation = (saved: unknown): void => {
  const state = getActiveApplicationRuntime().state.computation as ComputationStore | undefined;
  if (state === undefined) return;
  state.current = saved as Frame | null;
  state.notifying = null;
  state.singleNotifying = null;
};

/**
 * One site's or memo's tracked reads. A class, not closures, and maps created
 * on first use: a component row creates several, most of which track nothing.
 * A computation runs as its own frame; it is never begun again while running.
 */
class Computation implements Frame {
  declare captured?: boolean;
  dependencies: Map<object, Dependency> | null = null;
  writes: Set<object> | null = null;
  edited: Set<object> | null = null;
  readBeforeEdit: Set<object> | null = null;
  readAfterEdit: Set<object> | null = null;
  previous: Frame | null = null;
  /** Edited state this computation follows, because it read it again after editing it. */
  private followedEdits: Set<object> | null = null;
  /** Edited state a later run edited again: running it once more would repeat the edit. */
  private repeatedEdits: Set<object> | null = null;
  private running = false;
  private subscriptions: object[] | null = null;
  private keyedSubscriptions: { readonly index: KeyedIndex; readonly equals: unknown }[] | null = null;
  private owner: Set<Computation> | undefined;
  private owners: WeakRef<OwnedComputations> | undefined;
  private entityId: string | undefined;

  constructor(
    private notifier: (() => void) | undefined,
    entity: Entity | undefined,
    private readonly keepsOwnWrites = false,
  ) {
    // Capture the creating application's registry, but do not register an
    // empty collector. Prop-guarded row sites often discover no hidden reads.
    this.owners = entity === undefined ? undefined : ownershipReference();
    this.entityId = entity?.id;
  }

  get notify(): (() => void) | undefined {
    return this.notifier;
  }

  static beginSite(frame: Computation | null): Computation {
    if (frame === null || frame.notifier === undefined) {
      // A borrowed frame still on the site at re-entry belongs to a failed
      // read. Leave it alone, just as we leave an enclosing site's frame.
      frame = Computation.borrow(store());
    } else {
      frame.begin();
    }
    return frame;
  }

  static borrow(state: ComputationStore): Computation {
    const frame = state.spareSite ?? new Computation(undefined, undefined);
    state.spareSite = undefined;
    frame.enter(state);
    return frame;
  }

  /** An uninterrupted, empty read leaves its borrowed frame for the next site. */
  giveBack(state: ComputationStore): boolean {
    if (!this.running || state.current !== this || !this.emptyFrame()) return false;
    this.leave(state);
    state.spareSite = this;
    return true;
  }

  follow(frame: Computation): void {
    if (frame.dependencies === null) return;
    const own = this.dependencies ??= new Map();
    for (const [key, dependency] of frame.dependencies) if (!own.has(key)) own.set(key, dependency);
  }

  private emptyFrame(): boolean {
    return !this.captured && this.dependencies === null && this.writes === null && this.edited === null;
  }

  private onDispose: (() => void) | undefined;

  /** Only an uninterrupted, empty read may give its frame back. */
  recycleIfEmpty(forceLeave: boolean): boolean {
    if (forceLeave) {
      const state = store();
      if (this.running && state.current === this) this.leave(state);
      if (this.notifier === undefined && this.emptyFrame()) state.spareSite = this;
      return true;
    }
    return this.notifier === undefined && this.giveBack(store());
  }

  /** Promote before settlement, which can itself call application code or throw. */
  endSite(batch: WriteBatch, id: string): Computation | null {
    if (this.recycleIfEmpty(false)) return null;
    if (this.notifier === undefined) {
      this.owners = ownershipReferenceFor((batch as { readonly runtime?: ApplicationRuntime }).runtime);
      this.entityId = id;
      this.notifier = batch.mark;
    }
    this.end();
    return this;
  }

  /** Promote a frame with a custom entity binding (`leaf-computation.ts`). */
  endBound(
    batch: WriteBatch,
    bind: () => { readonly id: string; readonly notify: () => void; readonly dispose?: () => void },
  ): Computation {
    if (this.notifier === undefined) {
      const bound = bind();
      this.owners = ownershipReferenceFor((batch as { readonly runtime?: ApplicationRuntime }).runtime);
      this.entityId = bound.id;
      this.notifier = bound.notify;
      this.onDispose = bound.dispose;
    }
    this.end();
    return this;
  }

  begin(reset = true): void {
    if (reset) {
      this.dependencies = null;
      this.writes = null;
      this.edited = null;
      this.readBeforeEdit = null;
      this.readAfterEdit = null;
    }
    this.enter(store());
  }

  private enter(state: ComputationStore): void {
    this.previous = state.current;
    this.running = true;
    state.current = this;
  }

  /**
   * What this run edited of state another owner holds. A derivation follows it only when the edit
   * was guarded by a read of it and the value was read from it again afterwards, as `if
   * (!seen.includes(name)) seen.push(name); return seen.length` does: running it again repeats
   * no edit, and its value comes from that state. Otherwise it does not follow it, so an
   * initializer such as `seen.push(name); return seen.length` runs once, as JavaScript runs it,
   * and `s = s || {}` never replays.
   *
   * A later run that edits it again anyway (a guard that does not guard) stops following it, and
   * no run that edits it follows it after that: running it once more would repeat the edit, and
   * two such statements would wake each other forever. A run that only reads it follows it as any
   * reader does. Its own edit never wakes it: its dependencies record the value it leaves (`end`).
   */
  private settleEdits(dependencies: Map<object, Dependency>, edited: ReadonlySet<object>): void {
    for (const key of edited) {
      if (this.followedEdits?.has(key) === true) {
        // Followed after an earlier run, and edited again now.
        this.followedEdits.delete(key);
        (this.repeatedEdits ??= new Set()).add(key);
      }
      const follows = this.readBeforeEdit?.has(key) === true && this.readAfterEdit?.has(key) === true
        && this.repeatedEdits?.has(key) !== true;
      if (follows) {
        (this.followedEdits ??= new Set()).add(key);
      } else {
        dependencies.delete(key);
      }
    }
  }

  private leave(state: ComputationStore): void {
    state.current = this.previous;
    this.previous = null;
    this.running = false;
  }

  end(settle = true): void {
    if (this.running) {
      this.leave(store());
    }
    if (!settle) return;
    const dependencies = this.dependencies;
    if (dependencies !== null) {
      // A computation's own outputs must not become inputs that replay it.
      // Other reads of the same owner remain dependencies through their keys.
      // An effect keeps them (`createComputation`): only the write it just made is settled below.
      if (this.writes !== null && !this.keepsOwnWrites) {
        for (const key of this.writes) dependencies.delete(key);
      }
      if (this.edited !== null && !this.keepsOwnWrites) this.settleEdits(dependencies, this.edited);
      for (const dependency of dependencies.values()) dependency.seen = dependency.read();
    }
    if (this.notify === undefined) return;
    this.unsubscribe();
    if (dependencies === null || dependencies.size === 0) return;
    if (!this.ownSubscriptions()) return;
    const subscriptions: object[] = [];
    for (const [key, dependency] of dependencies) {
      if (dependency.keyed !== undefined) {
        this.subscribeKeyed(key, dependency);
        continue;
      }
      let listeners = subscribers.get(key);
      if (listeners === undefined) subscribers.set(key, listeners = new Set());
      listeners.add(this);
      subscriptions.push(key);
    }
    this.subscriptions = subscriptions;
  }

  private ownSubscriptions(): boolean {
    if (this.entityId === undefined || this.owner !== undefined) {
      return true;
    }
    const owners = this.owners?.deref();
    if (owners === undefined) {
      return false;
    }
    // Register before subscribing, so abandoning setup before the compiler's
    // cleanup callback exists still removes every installed subscription.
    let list = owners.get(this.entityId);
    if (list === undefined) {
      list = new Set();
      owners.set(this.entityId, list);
    }
    list.add(this);
    this.owner = list;
    return true;
  }

  private subscribeKeyed(key: object, dependency: Dependency): void {
    const { value, equals } = dependency.keyed!;
    let index = keyedIndexes.get(key);
    if (index === undefined) keyedIndexes.set(key, index = { value, byValue: new Map(), matched: new Set() });
    let readers = index.byValue.get(equals);
    if (readers === undefined) index.byValue.set(equals, readers = new Set());
    readers.add(this);
    if (dependency.seen === 1) index.matched.add(this);
    (this.keyedSubscriptions ??= []).push({ index, equals });
  }

  /** A row can lend its finished collector to the next item only if no
   * tracked read, write history or saved scope belongs to it. */
  reusableForRow(): boolean {
    return !this.running && this.notifier === undefined && this.emptyFrame();
  }

  changed(): boolean {
    if (this.dependencies === null) return false;
    for (const dependency of this.dependencies.values()) {
      if (dependency.read() !== dependency.seen) return true;
    }
    return false;
  }

  dependsOn(key: object): boolean {
    return this.dependencies?.has(key) ?? false;
  }

  /**
   * Report this computation's dependencies to the one running around it. A
   * nested computation that skipped its work this time still makes the outer
   * one depend on what that work read.
   */
  share(): void {
    const current = store().current;
    if (current === null || this.dependencies === null) return;
    // Keyed reads stay keyed; the same key compared with another value in a
    // sibling (another row) merges into a plain dependency (`depend`). A plain
    // dependency already there covers a keyed one: nothing to add.
    for (const [key, dependency] of this.dependencies) {
      const existing = current.dependencies?.get(key);
      if (dependency.keyed !== undefined && existing !== undefined && existing.keyed === undefined) continue;
      depend(current, key, { ...dependency, seen: dependency.read() });
    }
  }

  dispose(): void {
    this.unsubscribe();
    this.owner?.delete(this);
    const cleanup = this.onDispose;
    if (cleanup !== undefined) {
      this.onDispose = undefined;
      cleanup();
    }
  }

  private unsubscribe(): void {
    if (this.subscriptions !== null) {
      for (const key of this.subscriptions) subscribers.get(key)?.delete(this);
      this.subscriptions = null;
    }
    if (this.keyedSubscriptions !== null) {
      for (const { index, equals } of this.keyedSubscriptions) {
        const readers = index.byValue.get(equals);
        readers?.delete(this);
        if (readers?.size === 0) index.byValue.delete(equals);
        index.matched.delete(this);
      }
      this.keyedSubscriptions = null;
    }
  }
}

/**
 * `keepsOwnWrites`: an effect keeps depending on what it reads even when it also writes it. Its own
 * write cannot run it again (its dependencies record the values it leaves, and it ignores
 * notifications while it runs), but a later write by anything else must: `seen(log.length); if
 * (log.length === 1) log.push('auto')` still sees the next push. A derivation drops what it writes
 * (`end`), so `s = s || {}` never replays when `s` changes.
 */
export function createComputation(notify?: () => void, entity?: Entity, keepsOwnWrites = false) {
  return new Computation(notify, entity, keepsOwnWrites);
}

/** Ordinary DOM sites reset their reads every run. Keep the identity needed
 * for future subscriptions, but borrow the tracking frame until a read
 * actually needs storage across runs. Nested reads cannot borrow a live frame. */
class SiteComputation {
  private frame: Computation | null = null;

  constructor(private readonly batch: WriteBatch, private readonly id: string) {}

  begin(): void {
    this.frame = Computation.beginSite(this.frame);
  }

  end(): void {
    this.frame = this.frame!.endSite(this.batch, this.id);
  }

  changed(): boolean {
    return this.frame?.changed() ?? false;
  }

  dispose(): void {
    this.frame?.dispose();
  }
}

export function createSiteComputation(batch: WriteBatch, entity: Entity) {
  return new SiteComputation(batch, entity.id);
}

export type { Computation };

/** What the running computation is, held by a page written as text: its views ask for it at each site. */
export type TextReads = ComputationStore;

export function textReads(): TextReads {
  return store();
}

/**
 * A guarded site of such a page (`TextView.same`), which asks whether what it read changed
 * (`changed`) and is never notified. `known`: the frame of its last run, which holds what it edited
 * then; without one it borrows a frame, and keeps it only when something was read.
 */
export function beginTextRead(state: TextReads, known: Computation | null): Computation {
  if (known !== null) {
    known.begin();
    return known;
  }
  return Computation.borrow(state);
}

export function endTextRead(state: TextReads, frame: Computation, known: boolean): Computation | null {
  if (!known && frame.giveBack(state)) return null;
  frame.end();
  return frame;
}

/** The running computation takes a value evaluated before it began: what `frame` read is its own from here on. */
export function followReads(state: TextReads, frame: Computation): void {
  (state.current as Computation | null)?.follow(frame);
}

/** Leaves the running computation until `resumeReads`: what is read meanwhile is not its own. */
export function pauseReads(state: TextReads): unknown {
  const { current } = state;
  state.current = null;
  return current;
}

export function resumeReads(state: TextReads, current: unknown): void {
  state.current = current as Frame | null;
}

/** Internal site-frame hooks used by `leaf-computation.ts`. */
export function beginSiteFrame(frame: Computation | null): Computation {
  return Computation.beginSite(frame);
}

export function recycleEmptyFrame(frame: Computation, forceLeave: boolean): boolean {
  return frame.recycleIfEmpty(forceLeave);
}

export function finishSiteFrame(
  frame: Computation,
  batch: WriteBatch,
  bind: () => { readonly id: string; readonly notify: () => void; readonly dispose?: () => void },
): Computation {
  return frame.endBound(batch, bind);
}
