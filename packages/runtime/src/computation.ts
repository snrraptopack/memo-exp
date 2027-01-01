/** Dependencies reached through compiled callbacks during an opaque computation. */
import { getActiveApplicationRuntime, known, onCommitFinished, onEntityDispose, peekExtensionStore, type ApplicationRuntime, type Entity } from './kernel';
import { advanceWriteEpoch } from './write-epoch';
import { recoveryHooks } from './recovery-hooks';
import type { WriteBatch } from './write-batch';

export type Version = () => number;
export interface Dependency {
  readonly read: Version;
  seen: number;
  /** A keyed dependency: only whether `value() === equals` matters (`trackEquals`). */
  readonly keyed?: { readonly value: () => unknown; readonly equals: unknown; readonly version: Version };
  /** Only which object it is matters, not what is edited inside it (`heldRead`). */
  readonly held?: true;
}

/**
 * Computations that read a key only through `value === k`, by `k`. Changing the
 * value from `a` to `b` can flip the comparison only where `k` is `a` or `b`. So
 * a publish notifies those keyed by the new value plus those that matched
 * before (`matched`), not every reader: selecting one of 10k rows wakes two.
 */
export interface KeyedIndex {
  readonly value: () => unknown;
  readonly byValue: Map<unknown, Set<Computation>>;
  readonly matched: Set<Computation>;
}

export interface KeyedTrackHook {
  has(key: object): boolean;
  collect(key: object, notifications: Set<Computation>): void;
  subscribe(computation: Computation, key: object, dependency: Dependency): { readonly index: KeyedIndex; readonly equals: unknown };
  unsubscribe(computation: Computation, entries: readonly { readonly index: KeyedIndex; readonly equals: unknown }[]): void;
}

let keyedHook: KeyedTrackHook | null = null;

export function installKeyedTrackHook(hook: KeyedTrackHook): void {
  keyedHook = hook;
}

/** A running computation. Maps and sets are created on first use: most sites track nothing. */
export interface Frame {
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

export interface ComputationStore {
  current: Frame | null;
  spareSite?: Computation | undefined;
  notifying: Set<Computation> | null;
  singleNotifying: Computation | null;
  queuedRecovery: boolean;
  /** One weak handle on the application's collectors, for all of them (`ownershipReference`). */
  ownership?: WeakRef<OwnedComputations>;
}

function storeOf(runtime: ApplicationRuntime): ComputationStore {
  let current = runtime.state.computation as ComputationStore | undefined;
  if (current === undefined) {
    current = {
      current: null,
      notifying: null,
      singleNotifying: null,
      queuedRecovery: false,
    };
    runtime.state.computation = current;
  }
  return current;
}

function store(): ComputationStore {
  const runtime = known.runtime ?? getActiveApplicationRuntime();
  return (runtime.state.computation as ComputationStore | undefined) ?? storeOf(runtime);
}

/** For the parts that have a file of their own: `keyed-track.ts`, `text-reads.ts`. */
export { store as computationStore };

const subscribers = new WeakMap<object, Set<Computation>>();
/** Keys read by a computation that subscribes to nothing, and compares what it read when it is asked again. */
const readQuietly = new WeakSet<object>();
/** Keys that are subscribed to by `heldRead` alone. Null until the first. */
let onlyHeld: WeakSet<object> | null = null;

/** Which state some computation depends on (`mutation-roots.ts`, `SharedState.followed`). */
export const followedKeys = {
  /** Told of each key that a computation settles with. Null until a library made something, since only then it matters. */
  follow: null as ((key: object) => void) | null,
  has: (key: object): boolean => {
    return subscribers.has(key) && onlyHeld?.has(key) !== true || readQuietly.has(key) || keyedHook?.has(key) === true;
  },
};

type OwnedComputations = Map<string, Set<Computation>>;

function ownershipReference(runtime = known.runtime ?? getActiveApplicationRuntime()): WeakRef<OwnedComputations> {
  const state = storeOf(runtime);
  if (state.ownership === undefined) {
    const { extensions } = runtime.state;
    let owners = extensions.get('aw:owned-computations') as OwnedComputations | undefined;
    if (owners === undefined) {
      owners = new Map<string, Set<Computation>>();
      extensions.set('aw:owned-computations', owners);
    }
    // Share one weak handle per application. Keeping an empty collector alive
    // must not retain every other collector through the application's registry.
    state.ownership = new WeakRef(owners);
  }
  return state.ownership;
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
  const hasKeyed = keyedHook !== null && keyedHook.has(key);
  if ((subs === undefined || subs.size === 0) && !hasKeyed) return;
  const state = store();
  const outer = state.notifying === null && state.singleNotifying === null;
  if (outer) {
    scheduleRecovery(state);
  }
  if (!hasKeyed && subs !== undefined && subs.size === 1) {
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
    keyedHook?.collect(key, notifications);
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
  const state = (known.runtime ?? getActiveApplicationRuntime()).state.computation;
  return state !== undefined && state.current !== null;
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

/**
 * The running computation read these states, and does not depend on them: a function it called made them for that call,
 * and the call is over (`SharedWrites.settled`).
 */
export function forgetReads(keys: readonly object[]): void {
  const dependencies = store().current?.dependencies;
  if (dependencies == null) return;
  for (const key of keys) dependencies.delete(key);
}

export function trackRead<T>(version: Version, value: T, key: object = version): T {
  const state = (known.runtime ?? getActiveApplicationRuntime()).state.computation as ComputationStore | undefined;
  if (state === undefined || state.current === null) return value;
  const { current } = state;
  const dependencies = current.dependencies ??= new Map();
  const existing = dependencies.get(key);
  // Rows of one list read the same binding thousands of times in one frame.
  // The latest read sets what the computation saw, as a new record would.
  if (existing !== undefined && existing.read === version && existing.keyed === undefined) {
    existing.seen = version();
  } else {
    dependencies.set(key, { read: version, seen: version() });
  }
  if (current.edited !== null) noteReadAfterEdit(current, key);
  return value;
}

/**
 * `read()`, of which only the object itself is an input, not an edit inside it: a library's object that another of its
 * objects is made with (`new Mesh(paint)`). The mesh holds the paint, so the edit is there already, and made again the
 * mesh would lose its own. Where the running computation also reads the same state in full, that counts.
 */
export function heldRead<T>(read: () => T): T {
  const { current } = store();
  if (current === null) return read();
  const outer = current.dependencies;
  current.dependencies = null;
  try {
    return read();
  } finally {
    const found = current.dependencies as Map<object, Dependency> | null;
    current.dependencies = outer;
    if (found !== null) {
      const dependencies = current.dependencies ??= new Map();
      // An object is compared here as a version is.
      const which = () => untracked(read) as unknown as number;
      for (const key of found.keys()) if (!dependencies.has(key)) dependencies.set(key, { read: which, seen: which(), held: true });
    }
  }
}

/**
 * Add `dependency` on `key` to `frame`. One frame holds one dependency per key:
 * a plain read replaces it, a keyed read adds nothing to an existing plain one,
 * and keyed reads of two different values merge into a plain dependency on the
 * key's version, which wakes on any change.
 */
export function depend(frame: Frame, key: object, dependency: Dependency): void {
  noteReadAfterEdit(frame, key);
  const dependencies = frame.dependencies ??= new Map();
  const existing = dependencies.get(key);
  if (existing === undefined || existing.held !== undefined || dependency.keyed === undefined) {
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
  private built: readonly object[] | null = null;

  constructor(
    private notifier: (() => void) | undefined,
    entity: Entity | undefined,
    private readonly keepsOwnWrites = false,
  ) {
    // Capture the creating application's registry, but do not register an
    // empty collector. Prop-guarded row sites often discover no hidden reads.
    if (entity !== undefined) {
      this.owners = store().ownership ?? ownershipReference();
      this.entityId = entity.id;
    }
  }

  get notify(): (() => void) | undefined {
    return this.notifier;
  }

  /**
   * The state that this computation makes, by its keys. What it reads of that on the way is no input: the compiled code
   * compares the versions of its own values itself, and knows which step changed which (`build-group.ts`).
   */
  builds(keys: readonly object[]): this {
    this.built = keys;
    return this;
  }

  /**
   * Of what `read` reads, which this run has read too, only the object that it gives is an input (`heldRead`). For an
   * effect, which knows at its end alone what it made of it (`effect.ts`).
   */
  hold(read: () => unknown): void {
    const { dependencies } = this;
    this.dependencies = null;
    heldRead(read);
    const held = this.dependencies as Map<object, Dependency> | null;
    this.dependencies = dependencies;
    if (dependencies !== null && held !== null) for (const [key, dependency] of held) if (dependencies.has(key)) dependencies.set(key, dependency);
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

  /** An uninterrupted, empty read leaves its borrowed frame for the next site. Most sites end here, so `emptyFrame` and `leave` are written out. */
  giveBack(state: ComputationStore): boolean {
    if (!this.running || state.current !== this) return false;
    if (this.captured || this.dependencies !== null || this.writes !== null || this.edited !== null) return false;
    state.current = this.previous;
    this.previous = null;
    this.running = false;
    state.spareSite = this;
    return true;
  }

  follow(frame: Computation): void {
    if (frame.dependencies === null) return;
    const own = this.dependencies ??= new Map();
    for (const [key, dependency] of frame.dependencies) if (own.get(key)?.held !== undefined || !own.has(key)) own.set(key, dependency);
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
    if (this.notifier === undefined) {
      if (this.giveBack(store())) return null;
      this.owners = ownershipReference((batch as { readonly runtime?: ApplicationRuntime }).runtime);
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
      this.owners = ownershipReference((batch as { readonly runtime?: ApplicationRuntime }).runtime);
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
    // `enter`, written out: a component begins several of these for each instance.
    const state = store();
    this.previous = state.current;
    this.running = true;
    state.current = this;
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
      if (this.built !== null) for (const key of this.built) dependencies.delete(key);
      for (const dependency of dependencies.values()) dependency.seen = dependency.read();
      const { follow } = followedKeys;
      if (follow !== null) for (const [key, dependency] of dependencies) if (dependency.held === undefined) follow(key);
    }
    if (this.notifier === undefined) {
      if (dependencies !== null) for (const [key, dependency] of dependencies) if (dependency.held === undefined) readQuietly.add(key);
      return;
    }
    // Most of a component's computations read no state of their own, and have nothing to give up either.
    if (this.subscriptions !== null || this.keyedSubscriptions !== null) this.unsubscribe();
    if (dependencies === null || dependencies.size === 0) return;
    if (!this.ownSubscriptions()) return;
    const subscriptions: object[] = [];
    for (const [key, dependency] of dependencies) {
      if (dependency.keyed !== undefined && keyedHook !== null) {
        (this.keyedSubscriptions ??= []).push(keyedHook.subscribe(this, key, dependency));
        continue;
      }
      let listeners = subscribers.get(key);
      if (listeners === undefined) {
        subscribers.set(key, listeners = new Set());
        if (dependency.held !== undefined) (onlyHeld ??= new WeakSet()).add(key);
      } else if (onlyHeld !== null && dependency.held === undefined) {
        onlyHeld.delete(key);
      }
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
      // The rows of a list all read the same states, and one record of each is enough for the list (`trackRead`).
      if (existing !== undefined && existing.read === dependency.read && existing.keyed === undefined
        && existing.held === undefined && dependency.keyed === undefined && dependency.held === undefined) {
        existing.seen = dependency.read();
        noteReadAfterEdit(current, key);
        continue;
      }
      if (dependency.held !== undefined && existing !== undefined) continue;
      if (dependency.keyed !== undefined && existing !== undefined && existing.keyed === undefined && existing.held === undefined) continue;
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
      keyedHook?.unsubscribe(this, this.keyedSubscriptions);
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

export function borrowComputation(state: ComputationStore): Computation {
  return Computation.borrow(state);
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
