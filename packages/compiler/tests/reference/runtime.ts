/**
 * Runtime of the reference renderer (wiki/compiler/testing.md). Test-only.
 *
 * This is not how the framework renders. It is the simplest renderer that is
 * still correct, so compiled output can be checked against it:
 *
 * - every render calls every component again. The component body is setup code:
 *   `transform.ts` makes everything except derivations run on the first render only;
 * - DOM nodes are kept between renders, matched by authored site, position, key and tag, so refs,
 *   typed text and focus survive. Each render updates their props and order;
 * - after the DOM is updated, refs are installed and effects run. If that changed
 *   anything, the app renders again, until nothing changes.
 *
 * Values that must outlive one render live in slots of the component instance.
 */
import { $waiting, $when, enterSourceOwner, Group, noteReplacement, Source, Waiting } from './sources';
import { childPosition, elementPosition, isElement, Preparation } from './preparation';
import { types } from 'node:util';
import { buildRoutePath, createRouteMatcher, getActiveRouteRuntime, matchRoutePattern, route } from '@auwla/router';
import { prepareInitialRoute, readRoutedPreparation, registerRoutedPreparation } from '@auwla/router/internal';
import { classValue, setStyleValue } from '../../../runtime/src/dom-values';
export {
  $branch, $chain, $fetch, $forms, $passed, $path, $read, $switch, $track, $value, $waiting, $when, $sourceState, Group,
} from './sources';

// ---------------------------------------------------------------------------
// JSX

export interface Element {
  tag: string | typeof Fragment | typeof Group | Component;
  props: Record<string, unknown>;
  children: unknown[];
  site: unknown;
  /** The route around a call of a component that renders routes (`$routeCall`, `routes.ts`). */
  routeContext?: string;
}

export type Component = (props: Record<string, unknown>) => unknown;

export const Fragment = Symbol('Fragment');

/** The key a spread that is still loading leaves in its element's props (`$spread`). */
const SPREAD_WAITING = Symbol('spread waiting');

/**
 * `{...value}` in JSX, after `transform.ts` made `value` wait for the sources it reads. A spread
 * cannot hand its element a `Waiting` as one prop value, since the object's fields are the props,
 * so a spread still loading leaves it under a key of its own. `$h` then makes the whole element
 * wait, as compiled code does with a source read inside a spread.
 */
export function $spread(value: unknown): unknown {
  return value instanceof Waiting ? { [SPREAD_WAITING]: value } : value;
}

/** The JSX factory of transformed modules. A spread still loading makes the element wait. */
export function $h(tag: Element['tag'], props: Record<string, unknown> | null, ...children: unknown[]): Element | Waiting {
  const { $referenceSite: site, ...values } = props ?? {};
  const waiting = (values as Record<PropertyKey, unknown>)[SPREAD_WAITING];
  if (waiting instanceof Waiting) return waiting;
  return { tag, props: values, children, site };
}

// ---------------------------------------------------------------------------
// Refs

/**
 * `ref={x}` is transformed into `ref={$assignRef(() => x, (node) => { x = node; })}`,
 * so the runtime can fill the variable and clear it again.
 */
export class AssignRef {
  constructor(
    readonly get: () => unknown,
    readonly set: (node: unknown) => void,
  ) {}
}

export function $assignRef(get: () => unknown, set: (node: unknown) => void): AssignRef {
  return new AssignRef(get, set);
}

/** Install one `ref` value on a node. Returns its teardown. */
function installRef(value: unknown, node: Node): (() => void) | undefined {
  if (value === null || value === undefined || value === false) return undefined;

  if (Array.isArray(value)) {
    // Set up left to right, tear down right to left.
    const teardowns = value.map((entry) => installRef(entry, node));
    return () => {
      for (const teardown of teardowns.reverse()) teardown?.();
    };
  }

  if (value instanceof AssignRef) {
    // A variable that holds a forwarded ref (a component's `ref` prop) forwards it.
    const current = value.get();
    if (current instanceof AssignRef || typeof current === 'function') return installRef(current, node);
    value.set(node);
    return () => {
      // Cleared only if it still holds this node.
      if (value.get() === node) value.set(undefined);
    };
  }

  if (typeof value === 'function') {
    const teardown = value(node);
    return typeof teardown === 'function' ? (teardown as () => void) : undefined;
  }

  return undefined;
}

// ---------------------------------------------------------------------------
// Component instances and their slots

interface ReadValue {
  peek(): unknown;
}

/** What one field of a literal read when it last ran, and those values then. */
interface LiteralFieldRecord {
  readInputs: () => unknown[];
  reads: Set<ReadValue>;
  inputs: unknown;
}

/**
 * Whether a call that is given `value`, or a method called on it, could change it. A string or a number has nothing to
 * change, so it does not wait for a statement that only passes it on.
 */
function isChangeable(value: unknown): boolean {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

function readValues(reads: Iterable<ReadValue>): unknown[] {
  return [...reads].map((read) => read.peek());
}

/** Reads and writes observed during one actual synchronous computation. */
interface Computation {
  reads: Set<ReadValue>;
  writes: Set<MemoSlot>;
  pending?: Waiting;
  /**
   * For a body statement: each read's value when the statement first read it, so a value the
   * statement itself changed is known to be its output, not its input (`Instance.statement`).
   */
  values?: Map<ReadValue, unknown>;
}

let computation: Computation | undefined;

/** Record a read in the running computation, with its first value when that is wanted. */
function traceRead(read: ReadValue): void {
  if (computation === undefined) return;
  computation.reads.add(read);
  if (computation.values !== undefined && !computation.values.has(read)) {
    computation.values.set(read, deepCopy(read.peek()));
  }
}
const externalReads = new Map<string, ReadValue>();
const privateVersions = new WeakMap<object, number>();

/**
 * A weak collection's entries cannot be listed, so a copy cannot show an edit. The
 * reference counts its real edits instead. The compiled runtime cannot wrap native
 * methods, and assumes a call reaching one edited it (`observeMutation`).
 */
const weakEdits = new WeakMap<object, number>();
const setWeakEdits = WeakMap.prototype.set;
const getWeak = WeakMap.prototype.get;
const hasInMap = WeakMap.prototype.has;
const hasInSet = WeakSet.prototype.has;

function countWeakEdit(target: object): void {
  setWeakEdits.call(weakEdits, target, (getWeak.call(weakEdits, target) ?? 0) + 1);
}

const deleteFromMap = WeakMap.prototype.delete;
WeakMap.prototype.delete = function (this: WeakMap<object, unknown>, key: object): boolean {
  const removed = deleteFromMap.call(this, key);
  if (removed) countWeakEdit(this);
  return removed;
};
WeakMap.prototype.set = function <V>(this: WeakMap<object, V>, key: object, value: V) {
  const changed = !hasInMap.call(this, key) || !Object.is(getWeak.call(this, key), value);
  setWeakEdits.call(this, key, value);
  if (changed && this !== weakEdits) countWeakEdit(this);
  return this;
};
const addToSet = WeakSet.prototype.add;
WeakSet.prototype.add = function (this: WeakSet<object>, value: object) {
  const added = !hasInSet.call(this, value);
  addToSet.call(this, value);
  if (added) countWeakEdit(this);
  return this;
};
const deleteFromSet = WeakSet.prototype.delete;
WeakSet.prototype.delete = function (this: WeakSet<object>, value: object): boolean {
  const removed = deleteFromSet.call(this, value);
  if (removed) countWeakEdit(this);
  return removed;
};

let importingModules = false;
let namespaceSnapshots: Array<() => void> = [];

/** Native private stores cannot be inspected by a descriptor snapshot. */
export function $privateTarget(read: () => unknown, write: (value: unknown) => void, object: object) {
  return {
    get v() { return read(); },
    set v(value: unknown) {
      write(value);
      privateVersions.set(object, (privateVersions.get(object) ?? 0) + 1);
    },
  };
}

/** Module bindings remain native variables; record only reads that actually execute. */
export function $captureRead(key: string, read: () => unknown): unknown {
  let dependency = externalReads.get(key);
  if (dependency === undefined) {
    dependency = { peek: read };
    externalReads.set(key, dependency);
  }
  traceRead(dependency);
  return read();
}

/**
 * What a callback lists ahead of running, none of it if a name there is still in its dead zone.
 * The authored code reads the same name when it runs, and throws at the place JavaScript does.
 */
function outsideDeadZone<T>(read: () => T[]): T[] {
  try {
    return read();
  } catch (error) {
    if (error instanceof ReferenceError) return [];
    throw error;
  }
}

/**
 * A module derivation's compute function, which remembers what its last run read. A component
 * memo gets this from its computation, but a module's first run happens while the file loads,
 * before `$moduleMemo` exists to hold it.
 */
export function $traced<T>(compute: () => T): (() => T) & Inputs {
  let reads: ReadonlySet<ReadValue> = new Set();
  /** The objects its last run changed itself. */
  let changed: ReadonlySet<unknown> = new Set();

  const traced = () => {
    const outer = computation;
    const trace: Computation = { reads: new Set(), writes: new Set(), values: new Map() };
    computation = trace;
    const value = compute();
    computation = outer;
    reads = trace.reads;
    changed = new Set([...trace.values!].flatMap(([read, before]) => {
      const after = read.peek();
      // `instanceof` last: a revoked proxy throws at it, and a copy of one does not.
      return isObject(after) && !deepEqual(before, deepCopy(after)) && !(after instanceof Waiting) ? [after] : [];
    }));
    return value;
  };

  const inputs = (elements: unknown[], held: unknown[] = []) => {
    return [...elements, ...readValues(reads)].map((value) => changed.has(value) || held.includes(value) ? whichObject(value) : value);
  };
  return Object.assign(traced, { inputs });
}

interface Inputs {
  /**
   * `elements`, which the file shows the code to read, and what its last run did read. Two kinds are there only by which
   * object they are, as in a component (`transform.ts`, `stepReads`): what the run changed itself, and what is in `held`.
   */
  inputs(elements: unknown[], held?: unknown[]): unknown[];
}

const objectNumbers = new WeakMap<object, number>();
let nextObject = 0;

/** A number for each object, the same whatever is edited in it. Anything else, and a value still loading, is itself. */
function whichObject(value: unknown): unknown {
  if (!isObject(value) || value instanceof Waiting) return value;
  if (!hasInMap.call(objectNumbers, value)) setWeakEdits.call(objectNumbers, value, nextObject++);
  return `object ${getWeak.call(objectNumbers, value)}`;
}

function isObject(value: unknown): value is object {
  return value !== null && (typeof value === 'object' || typeof value === 'function');
}

/** `$snapshot(x)`, lowered (`transform.ts`, `prepareSnapshots`): `x` read once, recording no read. */
export function $untracked<T>(read: () => T): T {
  const outer = computation;
  computation = undefined;
  const value = read();
  computation = outer;
  return value;
}

/** A binding in a helper or factory, read by a function it created (`closures.ts`): one cell per invocation. */
export function $closureCell(read: () => unknown): ReadValue {
  return { peek: read };
}

/** Record the cell in the running computation. A hoisted `var` cell can still be undefined. */
export function $closureRead(cell: ReadValue | undefined, read: () => unknown): unknown {
  if (cell !== undefined) traceRead(cell);
  return read();
}

class MemoSlot {
  private value: unknown;
  writtenLater = false;

  readonly created: number;
  constructor(readonly owner: Instance) { this.created = owner.render; }

  get v(): unknown {
    traceRead(this);
    return this.value;
  }

  set v(value: unknown) {
    // A shared body statement may still rebuild another value. Its write must
    // not take this binding back from a handler that already took control.
    if (rendering === this.owner && this.writtenLater) return;
    noteReplacement(this.value, value);
    if (rendering !== this.owner) noteSameObject(this.value, value);
    this.value = value;
    computation?.writes.add(this);
    if (rendering === this.owner) return;

    // Compare owners, not just "is some component rendering?". A child can
    // invoke a callback that writes its parent's binding.
    this.writtenLater = true;
    this.pending = undefined;
  }

  seed(value: unknown): void {
    this.value = value;
  }

  /** Reading saved dependencies must not record new authored reads. */
  peek(): unknown {
    return this.value;
  }

  /** True on the render where the value was computed again. */
  fresh = false;
  /** What the initializer waits for, while it has not run (`memo`). */
  initializer: Waiting | undefined;
  /** Deep copy of the inputs it was computed from. */
  inputs: unknown;
  /** Sources discovered when a helper returned a waiting computation. */
  sources: readonly Source[] = [];
  /** What its initializer's helpers and callbacks wait for, set each render. */
  private ownPending: Waiting | undefined;

  /**
   * It waits (`$ready`) while its own computation's callbacks wait, or while a
   * statement that builds or may change it is blocked on a source
   * (`Instance.blockedFor`). A handler that took it over ends both.
   */
  get pending(): Waiting | undefined {
    if (this.writtenLater) return undefined;
    return $waiting([this.ownPending, this.owner.blockedFor(this)]);
  }

  set pending(value: Waiting | undefined) {
    this.ownPending = value;
  }
  /** A callback used by the initializer may discover readiness only when called. */
  callbackSources: readonly Source[] = [];
  reads = new Set<ReadValue>();
  /** Refresh a shared builder's inputs after all of its outputs have settled. */
  readInputs: (() => unknown[]) | undefined;
}

class PropSlot extends MemoSlot {
  constructor(owner: Instance, public fromParent: unknown) {
    super(owner);
    this.seed(fromParent);
  }
}

/**
 * A slot's value as an input of rendering, derivations and effects: waiting
 * while statements that build it wait for a source. Handlers read `slot.v`, the
 * value JavaScript has now.
 */
export function $ready(slot: { v: unknown; pending: Waiting | undefined }): unknown {
  return slot.pending ?? slot.v;
}

interface EffectSlot {
  inputs: unknown;
  cleanup: EffectCleanup;
  readInputs: () => unknown[];
  callback: () => unknown;
  hasRun: boolean;
  reads: Set<ReadValue>;
  /** Its last run gave a cleanup. */
  lasts?: boolean;
}

let effectInvocation = false;

function runEffectInvocation<T>(callback: () => T): T {
  const previous = effectInvocation;
  effectInvocation = true;
  try { return callback(); }
  finally { effectInvocation = previous; }
}

/** A resolved cleanup belongs to the execution that returned its promise. */
class EffectCleanup {
  private generation = 0;
  private teardown: (() => void) | undefined;

  begin(): (teardown: () => void) => void {
    this.dispose();
    const generation = this.generation;
    return (teardown) => {
      if (generation !== this.generation) runEffectInvocation(teardown);
      else this.teardown = teardown;
    };
  }

  dispose(): void {
    this.generation++;
    const teardown = this.teardown;
    this.teardown = undefined;
    if (teardown !== undefined) runEffectInvocation(teardown);
  }
}

export class Instance {
  readonly sources = new Set<Source>();
  /** True during the instance's first render. */
  first = true;
  /** How many times the instance has rendered. A memo that reads it is computed on every render. */
  render = 0;
  private readonly slots = new Map<number, MemoSlot>();
  private readonly literals = new Map<number, { object: object; fields: Map<string, LiteralFieldRecord> }>();
  private readonly effects = new Map<string, EffectSlot>();
  /** Effects called during the current render; the others are destroyed. */
  private readonly calledEffects = new Set<string>();
  private readonly effectOccurrences = new Map<number | string, number>();
  private readonly cleanups: Array<() => void> = [];
  /** `"statement:position"` pairs from `observe`: that statement changed that value. */
  private readonly confirmations = new Set<string>();
  private readonly statementsRun = new Set<number>();
  /** `observe` indexes that have run at least once. */
  private readonly observed = new Set<number>();
  /** Memo indexes whose initializer has completed at least once. */
  private readonly initializersRun = new Set<number>();
  private readonly computations = new Map<number, Computation>();
  private readonly functions = new Map<number, Function>();

  /** Setup creates a nested declaration once, just as it creates local state. */
  retainFunction<T extends Function>(index: number, value: T): T {
    const previous = this.functions.get(index);
    if (previous !== undefined) {
      return previous as T;
    }
    this.functions.set(index, value);
    return value;
  }

  /** A prop the component reassigns: the override holds until the parent passes a different value. */
  prop(index: number, fromParent: unknown): PropSlot {
    let slot = this.slots.get(index) as PropSlot | undefined;
    if (slot === undefined) {
      slot = new PropSlot(this, fromParent);
      this.slots.set(index, slot);
    } else if (!Object.is(slot.fromParent, fromParent)) {
      slot.seed(fromParent);
      slot.writtenLater = false;
      slot.fromParent = fromParent;
    }
    return slot;
  }

  /**
   * A plain object literal computed again keeps its object, with the edits made to it,
   * and computes only the fields whose own reads changed (`wiki/decisions.md`,
   * 2026-11-05). What a field read is its visible reads plus those traced as it ran, so
   * a read through a helper counts. A field that read nothing never runs again.
   */
  literalFields(index: number, entries: readonly (readonly [string, () => unknown[], () => unknown])[]): object {
    const outer = computation;
    const inputsOf = (field: LiteralFieldRecord): unknown => deepCopy([...field.readInputs(), ...readValues(field.reads)]);
    const run = (field: LiteralFieldRecord, compute: () => unknown): unknown => {
      const trace: Computation = { reads: new Set(), writes: new Set() };
      computation = trace;
      const value = compute();
      computation = outer;
      field.reads = trace.reads;
      field.inputs = inputsOf(field);
      for (const write of trace.writes) outer?.writes.add(write);
      return value;
    };

    let record = this.literals.get(index);
    const current = this.slots.get(index)?.peek();
    if (record === undefined || current !== record.object) {
      const object: Record<string, unknown> = {};
      const fields = new Map<string, LiteralFieldRecord>();
      for (const [key, readInputs, compute] of entries) {
        const field: LiteralFieldRecord = { readInputs, reads: new Set(), inputs: undefined };
        object[key] = run(field, compute);
        fields.set(key, field);
      }
      record = { object, fields };
      this.literals.set(index, record);
    } else {
      for (const [key, readInputs, compute] of entries) {
        const field = record.fields.get(key)!;
        // A new closure each render holds this render's parameters.
        field.readInputs = readInputs;
        if (!deepEqual(field.inputs, inputsOf(field))) {
          (record.object as Record<string, unknown>)[key] = run(field, compute);
        }
      }
    }
    // What the memo waits on includes the fields that did not need to run.
    for (const field of record.fields.values()) {
      for (const read of field.reads) outer?.reads.add(read);
    }
    return record.object;
  }

  /**
   * A derived value: computed again only when one of its inputs changes.
   * `mayBuild` lists values declared before it that its initializer may change.
   */
  memo(
    index: number, readInputs: () => unknown[], compute: () => unknown,
    mayBuild: () => MemoSlot[] = () => [],
  ): MemoSlot {
    let slot = this.slots.get(index) as MemoSlot | undefined;
    if (slot?.writtenLater) {
      slot.fresh = false;
      slot.pending = undefined;
      // Taken over: its initializer never runs again, so nothing waits for it.
      this.blocked.delete(`memo:${index}`);
      return slot;
    }
    const dependencies = this.dependenciesOf(slot);
    const values = [...readInputs(), ...readValues(dependencies)];
    const inputs = deepCopy([...values, ...(slot?.sources ?? [])]);

    if (slot === undefined) {
      slot = new MemoSlot(this);
      this.slots.set(index, slot);
    }
    slot.readInputs = readInputs;
    // An initializer that returned `Waiting` has not run: retry it every
    // render, since an input can become ready without changing value (a
    // handler wrote the same value its waiting builder started from). A body
    // statement may have overwritten the slot since, so track the initializer.
    const waiting = slot.initializer !== undefined;
    if (slot.inputs === undefined || waiting || !deepEqual(slot.inputs, inputs)) {
      // The initializer may change values declared before it
      // (`let total = items.reduce(…)`): watch them, as `observe` does for a
      // body statement.
      const targets = mayBuild();
      const before = targets.map((target) => deepCopy(target.peek()));
      const outer = computation;
      const trace: Computation = { reads: new Set(), writes: new Set() };
      computation = trace;
      const value = this.evaluateAs(`memo:${index}`, compute);
      computation = outer;
      if (!(value instanceof Waiting)) {
        this.initializersRun.add(index);
        targets.forEach((target, position) => {
          if (!deepEqual(before[position], deepCopy(target.peek()))) {
            this.confirmations.add(`memo:${index}:${position}`);
          }
        });
      }
      noteReplacement(slot.peek(), value);
      slot.seed(value);
      slot.initializer = value instanceof Waiting ? value : undefined;
      slot.fresh = true;
      slot.reads = trace.reads;
      slot.callbackSources = trace.pending?.sources ?? [];
      if (value instanceof Waiting) slot.sources = value.sources;
      slot.inputs = deepCopy([...readInputs(), ...readValues(this.dependenciesOf(slot)), ...slot.sources]);
    } else {
      slot.fresh = false;
    }
    const waitingInputs: unknown[] = [...slot.callbackSources];
    for (const trace of this.computations.values()) {
      if (trace.pending === undefined || !trace.writes.has(slot)) continue;
      waitingInputs.push(...trace.pending.sources);
    }
    slot.pending = $waiting(waitingInputs);

    // While the initializer waits, so does each value it may change, until it
    // has run once; after that, only a value it was seen to change.
    const key = `memo:${index}`;
    const current = slot.initializer;
    if (current !== undefined) {
      this.blocked.set(key, {
        pending: current,
        targets: mayBuild().map((target, position) => [target, () => {
          return isChangeable(target.peek())
            && (!this.initializersRun.has(index) || this.confirmations.has(`${key}:${position}`));
        }] as const),
      });
    } else {
      this.blocked.delete(key);
    }
    return slot;
  }

  /**
   * Statements (and initializers) found waiting for a source, with the values
   * they build or may change. An entry lasts until the statement runs, across
   * renders, as the compiled output's builder steps do.
   */
  private readonly blocked = new Map<string, {
    pending: Waiting;
    targets: readonly (readonly [MemoSlot, () => boolean])[];
  }>();

  /**
   * The statement or initializer now evaluating. Its own earlier record is not
   * a reason for it to wait: it is about to find out whether it can run.
   */
  private evaluating: string | undefined;

  /** Evaluate `run` as statement or initializer `key` (see `evaluating`). */
  private evaluateAs<T>(key: string, run: () => T): T {
    const outer = this.evaluating;
    this.evaluating = key;
    // Test-only code, as `runEffectInvocation`: a throwing initializer must
    // not leave its key ignored for the rest of the render.
    try { return run(); }
    finally { this.evaluating = outer; }
  }

  /** What `slot` waits for because a statement that may build it is blocked. */
  blockedFor(slot: MemoSlot): Waiting | undefined {
    const sources = new Set<Source>();
    for (const [key, { pending, targets }] of this.blocked) {
      if (key === this.evaluating) continue;
      if (!targets.some(([target, applies]) => target === slot && applies())) continue;
      // Only what still has no payload, or failed; no new claims or requests.
      for (const source of pending.sources) {
        if (!source.hasValue || source.error !== null) sources.add(source);
      }
    }
    return sources.size === 0 ? undefined : new Waiting([...sources]);
  }

  private dependenciesOf(slot: MemoSlot | undefined): Set<ReadValue> {
    const dependencies = new Set(slot?.reads);
    if (slot === undefined) return dependencies;

    for (const trace of this.computations.values()) {
      if (!trace.writes.has(slot)) continue;
      for (const read of trace.reads) {
        // `total += item.price` reads the accumulator as part of building it;
        // that read must not make the derivation depend on its own output.
        if (!(read instanceof MemoSlot) || !trace.writes.has(read)) dependencies.add(read);
      }
    }
    // An initializer can read another output of a shared builder. Once that
    // statement has run, neither output is an external dependency of the group.
    // Keep later overrides: they are inputs now, rather than rebuilt outputs.
    for (const trace of this.computations.values()) {
      if (!trace.writes.has(slot)) continue;
      for (const target of trace.writes) {
        if (!target.writtenLater) dependencies.delete(target);
      }
    }
    // Evaluating the initializer read these as well (`originsOf`).
    this.onlyOrigins = new Set();
    this.onlyObjects = new Set();
    outsideDeadZone(() => slot.readInputs?.() ?? []);
    for (const held of this.onlyOrigins) dependencies.delete(held);
    if (this.onlyObjects.size > 0) {
      for (const read of dependencies) if (this.onlyObjects.has(read.peek())) dependencies.delete(read);
    }
    this.onlyOrigins = undefined;
    this.onlyObjects = undefined;
    return dependencies;
  }

  /** Collects the module's objects that are inputs only by which object they are, while `dependenciesOf` asks. */
  private onlyObjects: Set<unknown> | undefined;

  /** A module's object made by a library, as an input: only which object it is. */
  objectOf(value: unknown): unknown {
    if (isObject(value)) this.onlyObjects?.add(value);
    return whichObject(value);
  }

  /** Guard an actual body invocation, never the act of registering a callback. */
  callback(readInputs: () => unknown[], run: () => unknown, targets: () => MemoSlot[]): unknown {
    if (rendering !== this) return run();
    const pending = $waiting(outsideDeadZone(readInputs));
    if (pending !== undefined && computation !== undefined) {
      computation.pending = pending;
    }

    for (const target of outsideDeadZone(targets)) {
      if (target.writtenLater) continue;
      target.pending = pending;
      if (pending !== undefined) computation?.writes.add(target);
    }
    if (pending !== undefined) return pending;
    return run();
  }

  /** `$effect(callback)`: runs after the commit when it is new or its inputs changed. */
  effect(index: number | string, readInputs: () => unknown[], callback: () => unknown): void {
    const occurrence = this.effectOccurrences.get(index) ?? 0;
    this.effectOccurrences.set(index, occurrence + 1);
    const key = `${index}:${occurrence}`;
    this.calledEffects.add(key);
    const slot = this.effects.get(key);

    if (slot === undefined) {
      this.effects.set(key, {
        inputs: undefined,
        cleanup: new EffectCleanup(),
        readInputs,
        callback,
        hasRun: false,
        reads: new Set(),
      });
    } else {
      slot.readInputs = readInputs;
      slot.callback = callback;
    }
  }

  /** `$cleanup(fn)`: runs once, when the instance is unmounted. */
  cleanup(fn: () => void): void {
    this.cleanups.push(fn);
  }

  /**
   * Run body statement `index`, which calls something that may change the values
   * `readValues` returns. Each value that did change is confirmed: from then on the
   * statement builds it (`confirmed(index, position)`).
   */
  observe(index: number, readValues: () => unknown[], run: () => void): void {
    const before = readValues().map((value) => deepCopy(value));
    run();
    this.observed.add(index);
    readValues().forEach((value, position) => {
      if (!deepEqual(before[position], deepCopy(value))) this.confirmations.add(`${index}:${position}`);
    });
  }

  /** Whether statement `index` was seen to change the value at `position`. */
  confirmed(index: number | string, position: number): boolean {
    return this.confirmations.has(`${index}:${position}`);
  }

  /** Whether statement `index` builds the value at `position`, which a later write has not taken over. */
  builds(index: number | string, position: number, slot: number): boolean {
    return this.confirmed(index, position) && (this.slots.get(slot) as MemoSlot | undefined)?.writtenLater !== true;
  }

  private originsAsked: Set<number> | undefined;
  /** Collects the slots that are inputs only by their origins, while `dependenciesOf` asks. */
  private onlyOrigins: Set<ReadValue> | undefined;

  /** What the value of a memo is made from, for a step that needs it again only if it is made again. */
  originsOf(index: number): unknown[] {
    const outermost = this.originsAsked === undefined;
    const asked = this.originsAsked ??= new Set();
    if (asked.has(index)) return [];
    asked.add(index);
    const slot = this.slots.get(index) as MemoSlot | undefined;
    if (outermost && slot !== undefined) this.onlyOrigins?.add(slot);
    try {
      return slot?.readInputs?.() ?? [];
    } finally {
      if (outermost) this.originsAsked = undefined;
    }
  }

  /**
   * Whether statement `index` may change the value at `position`: it was seen to,
   * or it has not run yet (it waits for a source), so nobody knows. Until then the
   * value waits for what the statement reads.
   */
  mayChange(index: number, position: number): boolean {
    return !this.observed.has(index) || this.confirmed(index, position);
  }

  /**
   * Whether statement `index` completed and is not blocked now. A statement
   * that a later render found waiting has not completed that run, so it is
   * retried once its inputs are ready, as the compiled builder steps are.
   */
  ran(index: number): boolean {
    return this.statementsRun.has(index) && !this.blocked.has(`statement:${index}`);
  }

  /**
   * What each body statement read when it last ran: its own inputs and the reads traced through
   * helpers it called, copied after it ran, so its own writes do not count (`changed`).
   */
  private readonly statementReads = new Map<number, {
    readInputs: () => unknown[];
    /** The positions of `readInputs` it did not change itself. */
    kept: readonly number[];
    reads: readonly ReadValue[];
    snapshot: unknown;
  }>();

  /**
   * What statement `index` read in the run that just finished, leaving out what it changed itself:
   * a value it wrote is its output, not its input, so its own writes never run it again, nor do
   * two statements that both write one list (`record(…)`) run each other forever. The compiled
   * code gets the same from its computation, which drops its own writes (`runtime`, `end`).
   */
  private recordReads(
    index: number, readInputs: () => unknown[], before: readonly unknown[], trace: Computation, held: readonly MemoSlot[],
  ): void {
    const inputs = readInputs();
    const after = deepCopy(inputs) as unknown[];
    const kept = after.flatMap((value, position) => {
      return deepEqual(before[position], value) && !held.some((slot) => slot.peek() === inputs[position]) ? [position] : [];
    });
    const reads = [...trace.reads].filter((read) => {
      if (trace.writes.has(read as MemoSlot) || held.includes(read as MemoSlot)) return false;
      return !trace.values!.has(read) || deepEqual(trace.values!.get(read), deepCopy(read.peek()));
    });
    this.statementReads.set(index, { readInputs, kept, reads, snapshot: this.statementInputs(readInputs, kept, reads) });
  }

  private statementInputs(readInputs: () => unknown[], kept: readonly number[], reads: readonly ReadValue[]): unknown {
    const inputs = readInputs();
    return deepCopy([...kept.map((position) => inputs[position]), ...readValues(reads)]);
  }

  /**
   * Whether what statement `index` read changed since it last ran (`wiki/decisions.md`,
   * 2026-11-15): a body statement that builds no value runs again then, side effects included,
   * as a statement inside a returning block does (`returning`). Reads in a callback it only
   * created (`setInterval(() => seconds--)`) are not its reads, so it does not run again for them.
   */
  changed(index: number): boolean {
    const last = this.statementReads.get(index);
    if (last === undefined) return false;
    return !deepEqual(last.snapshot, this.statementInputs(last.readInputs, last.kept, last.reads));
  }

  /** Immediate callbacks can build a value even when no static call summary exists. */
  due(index: number): boolean {
    const writes = this.computations.get(index)?.writes;
    if (writes === undefined) return false;
    return [...writes].some((slot) => slot.fresh && !slot.writtenLater);
  }

  /**
   * A body statement runs once its sources are ready. Skip it after later code
   * has taken over every value it builds. If another target still derives, keep
   * replaying the statement; each slot setter protects its own later override.
   */
  statement(
    index: number, readInputs: () => unknown[], run: () => void, builds: MemoSlot[] = [],
    mayBuild: readonly (readonly [MemoSlot, number, number])[] = [], held: readonly MemoSlot[] = [],
  ): void {
    const key = `statement:${index}`;
    const targets = [...builds, ...(this.computations.get(index)?.writes ?? [])];
    if (targets.length > 0 && targets.every((slot) => slot.writtenLater)) {
      this.blocked.delete(key);
      this.statementsRun.add(index);
      return;
    }
    const wait = (pending: Waiting): void => {
      // What it builds, and what it may change until seen not to, wait with it
      // (decisions, 2026-10-19). Its own guard chose the branches that run, so
      // a test it can evaluate does not make anything wait.
      this.blocked.set(key, {
        pending,
        targets: [
          ...targets.map((slot) => [slot, () => true] as const),
          ...mayBuild.map(([slot, observe, position]) => {
            return [slot, () => isChangeable(slot.peek()) && this.mayChange(observe, position)] as const;
          }),
        ],
      });
    };
    const pending = this.evaluateAs(key, () => $waiting(readInputs()));
    if (pending !== undefined) {
      wait(pending);
      return;
    }
    this.blocked.delete(key);
    const outer = computation;
    const trace: Computation = { reads: new Set(), writes: new Set(), values: new Map() };
    const inputsBefore = deepCopy(readInputs()) as unknown[];
    computation = trace;
    // It may reach a source that its inputs could not name, or build a value from a helper that did.
    const ran = $when(() => [], run);
    computation = outer;
    const unnamed = ran instanceof Waiting ? ran
      : [...trace.writes].map((slot) => slot.peek()).find((value) => value instanceof Waiting);
    if (unnamed instanceof Waiting) {
      targets.push(...[...trace.writes].filter((slot) => !targets.includes(slot)));
      wait(unnamed);
      return;
    }
    this.computations.set(index, trace);
    this.recordReads(index, readInputs, inputsBefore, trace, held);
    if (trace.writes.size > 1) {
      for (const target of trace.writes) {
        if (target.readInputs === undefined || target.writtenLater) continue;
        target.inputs = deepCopy([
          ...target.readInputs(), ...readValues(this.dependenciesOf(target)), ...target.sources,
        ]);
      }
    }
    this.statementsRun.add(index);
  }

  /** Statement `index` inside a returning block: the render it was last reached in, and what it read after it ran. */
  private readonly returningRuns = new Map<number, { render: number; inputs: unknown }>();

  /**
   * A plain statement inside a block that returns (`wiki/decisions.md`,
   * 2026-10-24): it runs when reached and what it reads changed since it last
   * ran, or when it was not reached on the previous render. The inputs are
   * recorded after it runs, so its own writes do not make it run again.
   */
  returning(index: number, readInputs: () => unknown[], run: () => void): void {
    const previous = this.returningRuns.get(index);
    const stays = previous !== undefined
      && previous.render === this.render - 1
      && deepEqual(previous.inputs, deepCopy(readInputs()));
    if (!stays) run();
    this.returningRuns.set(index, { render: this.render, inputs: deepCopy(readInputs()) });
  }

  /** Called before each render of the instance. */
  beginRender(): void {
    this.render++;
    this.calledEffects.clear();
    this.effectOccurrences.clear();
  }

  /** Initial setup runs in native order; a settling render must not execute it twice. */
  finishSetup(): void {
    for (const slot of this.slots.values()) {
      if (slot.created !== this.render || slot.readInputs === undefined || slot.writtenLater) {
        continue;
      }
      // Later body statements may change an input after an initializer captured
      // its value. Seed the baseline after setup so settling does not replay it.
      slot.inputs = deepCopy([
        ...slot.readInputs(),
        ...readValues(this.dependenciesOf(slot)),
        ...slot.sources,
      ]);
    }
  }

  /** Run the effects that are due. Returns whether any ran. */
  runEffects(): boolean {
    let ran = false;
    for (const [index, slot] of this.effects) {
      if (!this.calledEffects.has(index)) {
        // Not called this render (its `if` is false now): destroyed.
        slot.cleanup.dispose();
        this.effects.delete(index);
        ran = true;
        continue;
      }
      // Inputs are read after refs mount, at the same time as the callback.
      const values = this.effectValues(slot);
      if ($waiting(values)) continue;
      const inputs = deepCopy(values);
      if (slot.hasRun && deepEqual(slot.inputs, inputs)) continue;
      slot.hasRun = true;
      const acceptCleanup = slot.cleanup.begin();
      const outer = computation;
      const trace: Computation = { reads: new Set(), writes: new Set() };
      computation = trace;
      const result = runEffectInvocation(slot.callback);
      computation = outer;
      slot.reads = new Set([...trace.reads].filter((read) => {
        return !(read instanceof MemoSlot) || !trace.writes.has(read);
      }));
      settleTeardown(result, acceptCleanup);
      slot.lasts = typeof result === 'function';
      // The effect already saw its own synchronous writes. They update the UI,
      // but do not immediately re-trigger this effect.
      slot.inputs = deepCopy(this.effectValues(slot));
      ran = true;
    }
    return ran;
  }

  /** The library's objects that an effect hands on, while its inputs are read. Undefined for one that gave no cleanup. */
  private handedOn: Set<unknown> | undefined;

  /** What an effect goes by. */
  private effectValues(slot: EffectSlot): unknown[] {
    this.handedOn = slot.lasts === true ? new Set() : undefined;
    const inputs = slot.readInputs();
    const reads = readValues(slot.reads).map((value) => this.handedOn?.has(value) === true ? whichObject(value) : value);
    this.handedOn = undefined;
    return [...inputs, ...reads];
  }

  /**
   * A library's object, or a list of them, that an effect only hands on. Once the effect set up something that lasts, that
   * holds the object, and an edit inside it is there already.
   */
  handed(value: unknown): unknown {
    if (this.handedOn === undefined || !isObject(value) || value instanceof Waiting) return value;
    this.handedOn.add(value);
    const proto: unknown = Object.getPrototypeOf(value);
    // One text: another list each time would count as another value.
    const entries = Array.isArray(value) || proto === Object.prototype ? Object.values(value) : [];
    return [value, ...entries].map((entry) => String(whichObject(entry))).join();
  }

  /** Source-dependent effects belong to the active subtree, but cannot run off-screen. */
  waitingEffects(): Waiting | undefined {
    return $waiting([...this.effects].flatMap(([index, slot]) =>
      this.calledEffects.has(index) ? slot.readInputs() : []));
  }

  unmount(): void {
    for (const slot of this.effects.values()) slot.cleanup.dispose();
    this.effects.clear();
    for (const cleanup of this.cleanups.reverse()) cleanup();
    this.cleanups.length = 0;
    for (const source of this.sources) source.release(this.sources);
    this.sources.clear();
  }
}

/** An effect's teardown is the function it returns, or the function its promise resolves to. */
function settleTeardown(result: unknown, store: (teardown: () => void) => void): void {
  if (typeof result === 'function') {
    store(result as () => void);
  } else if (result instanceof Promise) {
    void result.then((value) => {
      if (typeof value === 'function') store(value as () => void);
    });
  }
}

let rendering: Instance | null = null;

// ---------------------------------------------------------------------------
// Routes (`routes.ts`). Which instance matches is the router's question, asked of its public
// matcher; which instance an element is, and what it shows, is the reference's own.

/** The route context of the component instance being rendered. */
let routeContext: string | undefined;

interface RouteTable {
  readonly parents: Map<string, string | undefined>;
  readonly patterns: Map<string, string>;
  readonly matcher: ReturnType<typeof createRouteMatcher>;
}
let routeTable: RouteTable | null = null;

interface RouteEntry {
  readonly id: string;
  readonly pattern: string;
  readonly fullPattern: string;
  readonly parent: string | undefined;
  readonly depth: number;
  /** The `$routed` preparations this route runs before it commits. */
  readonly preparations: readonly string[];
}

/** A `$routed` callback, run by the router before its route commits. */
export function $registerRouted(id: string, prepare: (context: never) => unknown): void {
  registerRoutedPreparation({ id, server: false, prepare: prepare as never });
}

/** A route's prepared value, which a navigation that prepares it again changes. */
export function $routedValue(id: string): unknown {
  computation?.reads.add(routeDependency);
  return readRoutedPreparation(id);
}

/** Prepare the first route, as a browser does before it mounts. */
export function $prepareRoutes(): Promise<void> {
  return prepareInitialRoute();
}

/**
 * Every route instance of the program, as `routes.ts` expanded them. The router is also told
 * what matches, through its public runtime, so `route.params` and `route.matches` read in a
 * component mean the same as in compiled code.
 */
export function $installRoutes(entries: readonly RouteEntry[]): void {
  // Shallower first: for equal patterns, the deeper route is the one a path shows.
  const ordered = [...entries].sort((left, right) => left.depth - right.depth);
  const table: RouteTable = {
    parents: new Map(ordered.map((entry) => [entry.id, entry.parent])),
    patterns: new Map(ordered.map((entry) => [entry.id, entry.fullPattern])),
    matcher: createRouteMatcher(ordered.map((entry) => ({ id: entry.id, pattern: entry.fullPattern }))),
  };
  routeTable = table;
  const own = new Map(ordered.map((entry) => [entry.id, entry.pattern]));
  const preparations = new Map(ordered.map((entry) => [entry.id, entry.preparations]));

  getActiveRouteRuntime().replaceResolver((location) => {
    const leaf = table.matcher.match(location.pathname);
    if (leaf === null) return [];
    const chain: string[] = [];
    for (let id: string | undefined = leaf.id; id !== undefined; id = table.parents.get(id)) chain.unshift(id);
    return chain.map((id) => {
      const matched = matchRoutePattern(table.patterns.get(id)!, location.pathname, { end: id === leaf.id })!;
      const names = own.get(id)!.split('/').filter((segment) => segment === '*' || segment.startsWith(':'))
        .map((segment) => segment === '*' ? '*' : segment.slice(1));
      const params = Object.fromEntries(names.flatMap((name) => matched.params[name] === undefined ? [] : [[name, matched.params[name]]]));
      const prepares = preparations.get(id)!;
      return { id, pattern: own.get(id)!, pathname: matched.consumed, params, ...(prepares.length === 0 ? {} : { metadata: { preparations: prepares } }) };
    });
  });
}

export function $routeContext(): string | undefined {
  return routeContext;
}

export function $routeJoin(context: string | undefined, id: string): string {
  return context === undefined ? id : `${context}>>${id}`;
}

/** Mark a call of a component that renders routes with the route around it. */
export function $routeCall(context: string | undefined, element: Element): Element {
  element.routeContext = context;
  return element;
}

/** What instance `id` shows as at the current location (the path it matched), or null. */
export function $routeIdentity(id: string): string | null {
  if (routeTable === null) return null;
  const pathname = window.location.pathname;
  const leaf = routeTable.matcher.match(pathname);
  if (leaf === null) return null;

  let onChain = false;
  for (let current: string | undefined = leaf.id; current !== undefined; current = routeTable.parents.get(current)) {
    if (current === id) onChain = true;
  }
  if (!onChain) return null;
  const matched = matchRoutePattern(routeTable.patterns.get(id)!, pathname, { end: id === leaf.id });
  return `${id} ${matched?.consumed}`;
}

/**
 * The router's `route`, read as an input of whatever is computing: the router reports these
 * reads to compiled code (`router/src/route-reads.ts`), so a value derived from the route is
 * derived again after a navigation. Here the whole route is one input, compared by its location
 * and matches.
 */
const routeDependency: ReadValue = {
  peek: () => {
    const current = getActiveRouteRuntime().route;
    return `${current.href} ${JSON.stringify(current.matches.map((match) => [match.id, match.pathname]))}`;
  },
};

export function $followedRoute(): typeof route {
  computation?.reads.add(routeDependency);
  return route;
}

export function $routeHref(path: string, params?: never, query?: never, hash?: string): string {
  return buildRoutePath(path, params, query, hash);
}

/** A `route-to` link's `aria-current`: `'page'` while its path is the page shown, ignoring query and hash. */
export function $routeCurrent(href: string): 'page' | undefined {
  computation?.reads.add(routeDependency);
  const here = new URL(window.location.href);
  return new URL(href, here).pathname === here.pathname ? 'page' : undefined;
}

/** Helpers register with the instance that invokes them, independently of their module. */
export function $ownedEffect(site: string, inputs: () => unknown[], callback: () => unknown): void {
  if (rendering !== null) rendering.effect(site, inputs, callback);
  else $moduleEffect(inputs, callback);
}

/** `$cleanup(fn)` in a helper: it belongs to the component running the helper, if any. */
export function $ownedCleanup(callback: () => void): void {
  rendering?.cleanup(callback);
}

/** Called first in every transformed component: the instance being rendered. */
export function $enter(): Instance {
  if (rendering === null) throw new Error('reference: a component was called outside a render');
  return rendering;
}

/** A discarded call runs setup once, with isolated slots and immediate cleanup. */
export function $setup(call: () => unknown): void {
  const instance = new Instance();
  const outer = rendering;
  rendering = instance;
  const leaveSourceOwner = enterSourceOwner(instance.sources);

  instance.beginRender();
  call();
  instance.finishSetup();

  leaveSourceOwner();
  rendering = outer;
  instance.unmount();
}

// ---------------------------------------------------------------------------
// Module effects: `$effect` at the top level of a module.

interface ModuleEffect {
  readInputs: () => unknown[];
  callback: () => unknown;
  /** Undefined until the first run. */
  inputs: unknown;
  hasRun: boolean;
  cleanup: EffectCleanup;
}

interface ModuleMemo {
  readonly invocation: boolean;
  readInputs: () => unknown[];
  update: () => unknown;
  /** The value it last computed. */
  value: unknown;
  inputs: unknown;
  sources: readonly Source[];
  writtenLater: boolean;
}

class ModuleEffects {
  private readonly effects: ModuleEffect[] = [];
  private readonly memos: ModuleMemo[] = [];

  addMemo(readInputs: () => unknown[], update: () => unknown, value: unknown): ModuleMemo {
    const sources = value instanceof Waiting ? value.sources : [];
    const inputs = deepCopy([...readInputs(), ...sources]);
    const memo = { readInputs, update, value, sources, inputs, writtenLater: false, invocation: effectInvocation };
    this.memos.push(memo);
    return memo;
  }

  refreshMemos(): void {
    for (const memo of this.memos) {
      if (memo.writtenLater || memo.invocation) continue;
      const values = memo.readInputs();
      const inputs = deepCopy([...values, ...memo.sources]);
      if (deepEqual(memo.inputs, inputs)) continue;
      const value = memo.update();
      noteReplacement(memo.value, value);
      memo.value = value;
      if (value instanceof Waiting) memo.sources = value.sources;
      // Read again: this run may have read different things than the last one.
      memo.inputs = deepCopy([...memo.readInputs(), ...memo.sources]);
    }
  }

  /** Take over what a file loaded after mount registered, since no later `renderApp` will. */
  adopt(other: ModuleEffects): void {
    this.effects.push(...other.effects.splice(0));
    this.memos.push(...other.memos.splice(0));
  }

  add(readInputs: () => unknown[], callback: () => unknown): void {
    this.effects.push({ readInputs, callback, inputs: undefined, hasRun: false, cleanup: new EffectCleanup() });
  }

  /** Run module effects that are new or whose inputs changed. Returns whether any ran. */
  run(): boolean {
    let ran = false;
    for (const effect of this.effects) {
      const values = effect.readInputs();
      if ($waiting(values)) continue;
      const inputs = deepCopy(values);
      if (effect.hasRun && deepEqual(effect.inputs, inputs)) continue;

      effect.hasRun = true;
      effect.inputs = inputs;
      const acceptCleanup = effect.cleanup.begin();
      settleTeardown(runEffectInvocation(effect.callback), acceptCleanup);
      effect.inputs = deepCopy(effect.readInputs());
      ran = true;
    }
    return ran;
  }

  unmount(): void {
    for (const effect of this.effects) effect.cleanup.dispose();
    this.effects.length = 0;
    this.memos.length = 0;
  }
}

/** Module effects registered since the last `renderApp`: the app being set up owns them. */
let unclaimedModuleEffects = new ModuleEffects();
let runningModuleEffects: ModuleEffects | undefined;

/** Own module work even if importing or mounting this case fails. */
export function beginReferenceScope(): () => void {
  computation = undefined;
  runningModuleEffects = undefined;
  rendering = null;
  routeContext = undefined;
  routeTable = null;
  externalReads.clear();
  const previousImporting = importingModules;
  const previousSnapshots = namespaceSnapshots;
  importingModules = true;
  namespaceSnapshots = [];
  const previous = unclaimedModuleEffects;
  const current = new ModuleEffects();
  unclaimedModuleEffects = current;
  return () => {
    current.unmount();
    unclaimedModuleEffects = previous;
    importingModules = previousImporting;
    namespaceSnapshots = previousSnapshots;
  };
}

export function $moduleEffect(readInputs: () => unknown[], callback: () => unknown): void {
  unclaimedModuleEffects.add(readInputs, callback);
}

export function $moduleMemo(
  readInputs: () => unknown[],
  update: () => unknown,
  initial: unknown,
  read?: () => unknown,
  write?: (value: unknown) => void,
): { v: unknown } {
  const memo = (runningModuleEffects ?? unclaimedModuleEffects).addMemo(readInputs, update, initial);
  return {
    get v() {
      return read?.();
    },
    set v(value: unknown) {
      memo.writtenLater = true;
      noteReplacement(read?.(), value);
      noteSameObject(read?.(), value);
      write?.(value);
    },
  };
}

type TracedStep = (() => unknown) & Inputs;

/**
 * Module statements that build a value (`ModuleMemos.planBuilders`). Each step runs where it was
 * written. While one waits for a source, so does what it builds, and when anything they read
 * changes they all run again from the initial value, unless a later write took the value over.
 */
export function $moduleBuilder(reset: () => void, wait: (waiting: Waiting) => void) {
  const steps: TracedStep[] = [];
  const holds = new Map<TracedStep, () => unknown[]>();
  let firstWaiting: Waiting | undefined;
  let memo: ModuleMemo | undefined;

  const run = (step: TracedStep): Waiting | undefined => {
    const value = step();
    if (!(value instanceof Waiting)) return undefined;
    wait(value);
    return value;
  };

  return {
    /** `held` gives the library's objects that the step puts into others of them. */
    step(compute: TracedStep, held?: () => unknown[]): void {
      steps.push(compute);
      if (held !== undefined) holds.set(compute, held);
      firstWaiting = run(compute) ?? firstWaiting;
    },
    finish(readInputs: () => unknown[]): void {
      memo = (runningModuleEffects ?? unclaimedModuleEffects).addMemo(
        () => [...readInputs(), ...steps.flatMap((step) => step.inputs([], holds.get(step)?.()))],
        () => {
          reset();
          let waiting: Waiting | undefined;
          for (const step of steps) waiting = run(step) ?? waiting;
          return waiting;
        },
        firstWaiting,
      );
    },
    target(read: () => unknown, write: (value: unknown) => void): { v: unknown } {
      return {
        get v() {
          return read();
        },
        set v(value: unknown) {
          if (memo !== undefined) memo.writtenLater = true;
          noteReplacement(read(), value);
          noteSameObject(read(), value);
          write(value);
        },
      };
    },
  };
}

/**
 * `rows = rows`. Code the compiler cannot see may have edited the object, so assigning it again
 * reports (`wiki/decisions.md`, 2026-11-05). Counted, since a copy of the same contents is equal.
 */
function noteSameObject(previous: unknown, next: unknown): void {
  if (previous === next && previous !== null && (typeof previous === 'object' || typeof previous === 'function')) {
    privateVersions.set(previous, (privateVersions.get(previous) ?? 0) + 1);
  }
}

/** A module variable's assignment: the same report as a slot's (`MemoSlot.v`). */
export function $reassigned<T>(read: () => unknown, next: T): T {
  noteSameObject(outsideDeadZone(() => [read()])[0], next);
  return next;
}

// ---------------------------------------------------------------------------
// Deep copies: "an input changed" means its value changed, however deep.

/** Stands for any function: two functions compare equal. What they capture is read elsewhere. */
const FUNCTION = Symbol('function');

function hasOwnData(fn: Function): boolean {
  return Reflect.ownKeys(fn).some((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(fn, key)!;
    return descriptor.enumerable && 'value' in descriptor;
  });
}

/** A proxy's traps can throw, on a question only this copy is asking. It shows no data to compare. */
function deepCopy(value: unknown, copies = new Map<object, unknown>()): unknown {
  try {
    return copyOf(value, copies);
  } catch {
    return { unreadable: value };
  }
}

function copyOf(value: unknown, copies: Map<object, unknown>): unknown {
  const copy = (entry: unknown) => deepCopy(entry, copies);
  // The outermost value is the fresh array of a reader's inputs, new on every read.
  const outermost = copies.size === 0;
  const remember = <T extends object>(result: T): T => {
    if (!outermost) originals.set(result, value as object);
    const reassigned = privateVersions.get(value as object);
    if (reassigned !== undefined) (result as { privateVersion?: number }).privateVersion = reassigned;
    return result;
  };

  if (value instanceof Source) {
    // A reader of the payload: a refresh starting changes only the status, which
    // status readers see through `$sourceState`.
    return { source: value.id, hasValue: value.hasValue, failed: value.status === 'error', data: copy(value.data) };
  }
  if (value instanceof Waiting) return { waiting: value.sources.map(copy) };

  // A function with data on it (a class with static fields) is copied like an object.
  if (typeof value === 'function' && !hasOwnData(value) && !privateVersions.has(value)) return FUNCTION;
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value;
  if (value instanceof Node || value instanceof AssignRef) return value;
  if (copies.has(value)) return copies.get(value);

  if (types.isModuleNamespaceObject(value)) {
    const fields: unknown[] = [];
    const snapshot = { namespace: value, fields };
    copies.set(value, snapshot);
    const capture = () => {
      for (const key of Reflect.ownKeys(value)) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
        fields.push([key, copy(descriptor.value)]);
      }
    };

    // A namespace descriptor evaluates its live export. A cyclic importer can
    // call an initialized function while other exports are in their temporal
    // dead zone. Freeze these inputs after static imports finish, before any
    // mounting or handlers, without replaying the authored setup.
    if (importingModules) {
      namespaceSnapshots.push(capture);
    } else {
      capture();
    }
    return snapshot;
  }

  if (value instanceof Date) return remember({ date: value.getTime() });
  if (value instanceof WeakMap || value instanceof WeakSet) return remember({ weakEdits: weakEdits.get(value) ?? 0 });

  if (value instanceof Map) {
    const entries: unknown[] = [];
    copies.set(value, entries);
    for (const [key, entry] of value) entries.push([copy(key), copy(entry)]);
    return remember({ map: entries });
  }

  if (value instanceof Set) {
    const entries: unknown[] = [];
    copies.set(value, entries);
    for (const entry of value) entries.push(copy(entry));
    return remember({ set: entries });
  }

  if (Array.isArray(value)) {
    const items: unknown[] = [];
    copies.set(value, items);
    for (const item of value) items.push(copy(item));
    return remember(items);
  }

  // Inspect data descriptors, never getter results. Reads belong to authored
  // code; taking a dependency snapshot must not execute an unused accessor.
  // Static fields are data on the constructor function; symbols and hidden
  // backing fields are data too, even though Object.entries omits them.
  const fields: unknown[] = [];
  const snapshot = { callable: typeof value === 'function', privateVersion: privateVersions.get(value), fields };
  copies.set(value, snapshot);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in descriptor)) continue;
    if (typeof value === 'function' && !descriptor.enumerable) continue;
    const field = descriptor.value;
    fields.push([key, copy(field)]);
  }
  return remember(snapshot);
}

/**
 * The object each copy was taken from. Two copies of different objects are not
 * equal, whatever they hold: `rows = rows.slice()` is a new value, and a reader
 * re-runs for it (`wiki/decisions.md`, 2026-11-05). Comparing contents would ask the
 * compiled runtime to keep a deep copy of everything an effect reads.
 */
const originals = new WeakMap<object, object>();

function deepEqual(left: unknown, right: unknown, visited = new Set<unknown>()): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) return false;
  if (types.isModuleNamespaceObject(left) || types.isModuleNamespaceObject(right)) return false;
  if (originals.get(left) !== originals.get(right)) return false;
  if (left instanceof Node || right instanceof Node) return false;
  if (visited.has(left)) return true;
  visited.add(left);

  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;

  return leftKeys.every((key) => deepEqual(
    (left as Record<string, unknown>)[key],
    (right as Record<string, unknown>)[key],
    visited,
  ));
}

// ---------------------------------------------------------------------------
// Rendering: DOM nodes kept by position

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
/** Written as DOM properties, as a user's input would set them. */
const PROPERTIES = new Set(['value', 'checked', 'selected', 'muted', 'innerHTML']);
/** What a user changes the `value` of, or what gives it to one. On any other element it is a plain attribute (HTML standard, attribute index). */
const HOLDS_VALUE = new Set(['input', 'textarea', 'select', 'option', 'output']);
/** HTML's boolean attributes, from the HTML standard's attribute index: present means true. */
const PRESENCE_ATTRIBUTES = new Set([
  'allowfullscreen', 'async', 'autofocus', 'autoplay', 'checked', 'controls', 'default', 'defer',
  'disabled', 'download', 'formnovalidate', 'hidden', 'inert', 'ismap', 'itemscope', 'loop', 'multiple', 'muted',
  'nomodule', 'novalidate', 'open', 'playsinline', 'readonly', 'required', 'reversed', 'selected',
]);

/** HTML's attributes that take a word for yes and one for no. Left out, they mean neither. */
const WORDED_ATTRIBUTES: Record<string, { yes: string; no: string } | undefined> = {
  autocorrect: { yes: 'on', no: 'off' },
  contenteditable: { yes: 'true', no: 'false' },
  draggable: { yes: 'true', no: 'false' },
  spellcheck: { yes: 'true', no: 'false' },
  translate: { yes: 'yes', no: 'no' },
  writingsuggestions: { yes: 'true', no: 'false' },
};

/** A host element the renderer created, and what it last set on it. */
interface HostRecord {
  kind: 'element';
  node: globalThis.Element;
  attributes: Map<string, string>;
  properties: Map<string, unknown>;
  handlers: Map<string, EventListener>;
  teardownRef: (() => void) | undefined;
  /** The last authored children; imperative DOM work survives an unchanged view. */
  children: Node[];
}

interface TextRecord {
  kind: 'text';
  node: Text;
}

type NodeRecord = HostRecord | TextRecord;

interface Policies {
  pending?: Component;
  error?: Component;
}

interface SuspendedBoundary {
  published: boolean;
  /** The failed attempt, shown with the error policy. */
  failed?: Waiting;
  /** Instances prepared by the failed attempt; retry discards them. */
  instances?: string[];
}

class Renderer {
  private nodes = new Map<string, NodeRecord>();
  private readonly instances = new Map<string, Instance>();
  private readonly componentTypes = new WeakMap<Component, number>();
  private nextComponentType = 0;
  private readonly moduleEffects: ModuleEffects;

  /** Filled during a render. */
  private renderedNodes = new Map<string, NodeRecord>();
  private renderedInstances = new Set<string>();
  private refsToInstall: Array<{ record: HostRecord; value: unknown }> = [];
  private readonly lastReady = new Map<string, unknown>();
  private renderedSites = new Set<string>();
  private readonly boundaries = new Map<string, SuspendedBoundary>();
  private renderedBoundaries = new Set<string>();
  private preparedInstances = new Set<string>();
  private preparedOutputs = new Map<string, unknown>();
  /** Setup/cleanup may write values rendered earlier, even while fallback DOM is unchanged. */
  private lifecycleChanged = false;

  constructor(
    private readonly root: Component,
    private readonly container: HTMLElement,
  ) {
    this.moduleEffects = unclaimedModuleEffects;
    unclaimedModuleEffects = new ModuleEffects();
  }

  /** Render, install refs and run effects, again and again until nothing changes. */
  update(): void {
    const outer = runningModuleEffects;
    runningModuleEffects = this.moduleEffects;
    for (let round = 0; round < 10; round++) {
      this.moduleEffects.adopt(unclaimedModuleEffects);
      this.moduleEffects.refreshMemos();
      const before = this.container.innerHTML;
      const lifecycleChanged = this.renderOnce();
      const effectsRan = this.runEffects();
      if (!lifecycleChanged && !effectsRan && this.container.innerHTML === before) {
        runningModuleEffects = outer;
        return;
      }
    }
    runningModuleEffects = outer;
    throw new Error('reference: render did not settle after 10 passes');
  }

  unmount(): void {
    for (const record of this.nodes.values()) {
      if (record.kind === 'element') record.teardownRef?.();
    }
    for (const instance of this.instances.values()) instance.unmount();
    this.moduleEffects.unmount();
    this.nodes.clear();
    this.instances.clear();
    this.lastReady.clear();
    this.boundaries.clear();
    this.container.replaceChildren();
  }

  private renderOnce(): boolean {
    this.renderedNodes = new Map();
    this.renderedInstances = new Set();
    this.refsToInstall = [];
    this.renderedSites = new Set();
    this.renderedBoundaries = new Set();
    this.preparedInstances = new Set();
    this.preparedOutputs = new Map();
    this.lifecycleChanged = false;

    const children = this.renderNode($h(this.root, null), 'root', false);
    syncChildren(this.container, children);

    // Nodes and instances that were not rendered are gone.
    for (const [position, record] of this.nodes) {
      if (!this.renderedNodes.has(position) && record.kind === 'element' && record.teardownRef) {
        record.teardownRef();
        this.lifecycleChanged = true;
      }
    }
    for (const [id, instance] of this.instances) {
      if (this.renderedInstances.has(id) || this.preparedInstances.has(id)) continue;
      instance.unmount();
      this.instances.delete(id);
      this.lifecycleChanged = true;
    }
    this.nodes = this.renderedNodes;
    for (const position of this.lastReady.keys()) {
      if (!this.renderedSites.has(position)) this.lastReady.delete(position);
    }
    for (const position of this.boundaries.keys()) {
      if (!this.renderedBoundaries.has(position)) this.boundaries.delete(position);
    }

    // Refs are installed once the DOM exists.
    for (const { record, value } of this.refsToInstall) record.teardownRef = installRef(value, record.node);
    return this.refsToInstall.length > 0 || this.lifecycleChanged;
  }

  private runEffects(): boolean {
    let ran = false;
    for (const id of this.renderedInstances) ran = this.instances.get(id)!.runEffects() || ran;
    return this.moduleEffects.run() || ran;
  }

  // --- One render ------------------------------------------------------------

  private readonly askedAgain = new WeakSet<object>();

  /** The DOM nodes for one JSX value, at a position in the tree. */
  private renderNode(node: unknown, position: string, inSvg: boolean, policies: Policies = {}): Node[] {
    this.renderedSites.add(position);
    if (node instanceof Waiting) return this.renderWaiting(node, position, inSvg, policies);
    if (!isElement(node) || !$waiting(Object.values(node.props))) this.lastReady.set(position, node);
    if (node === null || node === undefined || typeof node === 'boolean') return [];

    if (Array.isArray(node)) return this.renderChildren(node, position, inSvg, policies);

    if (!isElement(node)) return [this.renderText(String(node), position)];

    position = elementPosition(node, position);
    if (node.props.suspend === true) return this.renderSuspended(node, position, inSvg, policies);
    return this.renderElement(node, position, inSvg, policies);
  }

  private renderElement(node: Element, position: string, inSvg: boolean, policies: Policies): Node[] {
    if (node.tag === Group) {
      return this.renderChildren(node.children, position, inSvg, this.groupPolicies(node, policies));
    }

    if (node.tag === Fragment) return this.renderChildren(node.children, position, inSvg, policies);

    if (typeof node.tag === 'function') return this.renderComponent(node, node.tag, position, inSvg, policies);

    const blocked = $waiting(Object.values(node.props));
    if (blocked) return this.renderWaiting(blocked, position, inSvg, policies);
    return [this.renderHostElement(node, node.tag, position, inSvg, policies)];
  }

  /**
   * `suspend` (`docs/06-group.md`): until the region first publishes, its active
   * subtree is prepared without DOM. It publishes all at once when nothing in it
   * waits, shows the error policy if something failed, and the pending policy
   * otherwise. After publishing it renders like any element.
   */
  private renderSuspended(node: Element, position: string, inSvg: boolean, policies: Policies): Node[] {
    this.renderedBoundaries.add(position);
    let boundary = this.boundaries.get(position);
    if (!boundary) {
      boundary = { published: false };
      this.boundaries.set(position, boundary);
    }
    const inherited = node.tag === Group ? this.groupPolicies(node, policies) : policies;
    if (boundary.published) return this.renderElement(node, position, inSvg, policies);

    // Prepared again on every render, with the instances of earlier attempts. A
    // child whose inputs did not change reuses its sources, so an unrelated render
    // sends no request and a failure stays. A child that now reads something else
    // (new props, a changed captured value) makes a new request: a new attempt.
    const preparation = new Preparation((element, component, path) => {
      const { id, output, instance } = this.evaluateComponent(element, component, path);
      return { id, output, waiting: instance.waitingEffects() };
    });
    preparation.element(node, position);
    for (const id of preparation.instances) this.preparedInstances.add(id);

    const waiting = preparation.waiting;
    if (waiting !== undefined && waiting.sources.some((source) => source.error)) {
      boundary.failed = waiting;
      boundary.instances = [...preparation.instances];
      return this.renderBoundaryFailure(boundary, position, inSvg, inherited);
    }
    boundary.failed = undefined;
    if (waiting !== undefined) return this.renderWaiting(waiting, position, inSvg, inherited, false);

    boundary.published = true;
    for (const [id, output] of preparation.outputs) this.preparedOutputs.set(id, output);
    return this.renderElement(node, position, inSvg, policies);
  }

  private renderBoundaryFailure(
    boundary: SuspendedBoundary,
    position: string,
    inSvg: boolean,
    policies: Policies,
  ): Node[] {
    const waiting = boundary.failed!;
    // Retry starts over: the failed attempt's instances (and the sources only they
    // own) are discarded, so child work is created again; failed sources owned
    // outside the region are refreshed.
    const retry = () => {
      for (const id of boundary.instances ?? []) {
        this.instances.get(id)?.unmount();
        this.instances.delete(id);
      }
      boundary.instances = undefined;
      boundary.failed = undefined;
      const failed = waiting.sources.filter((source) => source.error && !source.isDisposed);
      return Promise.all(failed.map((source) => source.refresh()));
    };
    return this.renderWaiting(waiting, position, inSvg, policies, false, retry);
  }

  private groupPolicies(node: Element, policies: Policies): Policies {
    return {
      pending: 'pending' in node.props ? node.props.pending as Component | undefined : policies.pending,
      error: 'error' in node.props ? node.props.error as Component | undefined : policies.error,
    };
  }

  /**
   * A site whose value is waiting shows, in order: the error policy if a source
   * failed and there is one (without it the site goes on waiting, and asks again); the last value it showed, when every source it waits for replaces a
   * loaded one (an input change is a refresh); the pending policy. A source that
   * never loaded is an initial load, even at a site that showed something else
   * before. `retain` is false inside a `suspend` region, which shows no partial
   * content before it publishes.
   */
  private renderWaiting(
    waiting: Waiting,
    position: string,
    inSvg: boolean,
    policies: Policies,
    retain = true,
    retryOverride?: () => unknown,
  ): Node[] {
    const failed = waiting.sources.filter((source) => source.error !== null);
    const retry = retryOverride ?? (() => Promise.all(failed.map((source) => source.refresh())));
    if (failed.length > 0 && !policies.error) this.askAgainLater(failed, retry);
    if (failed.length > 0 && policies.error) {
      const cause = failed[0]!.error!;
      const error = {
        kind: 'request',
        requestKind: cause.kind,
        message: cause.message,
        status: cause.status,
        cause,
      };
      return this.renderNode($h(policies.error, { error, retry }), `${position}/error`, inSvg);
    }
    if (retain && waiting.replacing && this.lastReady.has(position)) {
      return this.renderNode(this.lastReady.get(position), position, inSvg, policies);
    }
    return policies.pending
      ? this.renderNode($h(policies.pending, null), `${position}/pending`, inSvg)
      : [];
  }

  /** Once for each failure, a second later, where asking again can help. */
  private askAgainLater(failed: Waiting['sources'], retry: () => unknown): void {
    const first = failed[0]!;
    const cause = first.error!;
    if (this.askedAgain.has(cause)) return;
    this.askedAgain.add(cause);
    if (cause.kind !== 'network' && (cause.status ?? 500) < 500) return;
    setTimeout(() => {
      if (first.error === cause && !first.isDisposed) Promise.resolve(retry()).catch(() => {});
    }, 1000);
  }

  private renderChildren(children: unknown[], position: string, inSvg: boolean, policies: Policies): Node[] {
    const occurrences = new Map<string, number>();
    return children.flatMap((child, index) => {
      return this.renderNode(child, childPosition(child, index, position, occurrences), inSvg, policies);
    });
  }

  private renderText(text: string, position: string): Node {
    const id = `${position}:text`;
    const previous = this.nodes.get(id);
    const record: TextRecord = previous?.kind === 'text' ? previous : { kind: 'text', node: document.createTextNode(text) };
    if (record.node.data !== text) record.node.data = text;
    this.renderedNodes.set(id, record);
    return record.node;
  }

  private renderComponent(node: Element, component: Component, position: string, inSvg: boolean, policies: Policies): Node[] {
    const id = this.componentId(node, component, position);
    const output = this.preparedOutputs.has(id)
      ? this.preparedOutputs.get(id)
      : this.evaluateComponent(node, component, position).output;
    this.renderedInstances.add(id);
    return this.renderNode(output, `${id}>`, inSvg, policies);
  }

  /** Call the component with its instance's slots. Used by rendering and by `suspend` preparation. */
  private evaluateComponent(
    node: Element,
    component: Component,
    position: string,
  ): { id: string; output: unknown; instance: Instance } {
    const id = this.componentId(node, component, position);
    let instance = this.instances.get(id);
    if (instance === undefined) {
      instance = new Instance();
      this.instances.set(id, instance);
      this.lifecycleChanged = true;
    }

    const props: Record<string, unknown> = { ...node.props };
    delete props.key;
    delete props.suspend;
    if (node.children.length === 1) props.children = node.children[0];
    if (node.children.length > 1) props.children = node.children;

    const outer = rendering;
    const outerRoute = routeContext;
    rendering = instance;
    routeContext = node.routeContext;
    const leaveSourceOwner = enterSourceOwner(instance.sources);
    instance.beginRender();
    const output = component(props);
    instance.finishSetup();
    leaveSourceOwner();
    rendering = outer;
    routeContext = outerRoute;
    instance.first = false;

    return { id, output, instance };
  }

  private componentId(node: Element, component: Component, position: string): string {
    // Policy calls are synthesized by the renderer. Their closures are refreshed
    // with the parent's render; their established presentation slot stays put.
    if (node.site === undefined) return `${position}:${component.name}`;
    let type = this.componentTypes.get(component);
    if (type === undefined) {
      type = this.nextComponentType++;
      this.componentTypes.set(component, type);
    }
    return `${position}:${component.name}@${type}`;
  }

  private renderHostElement(node: Element, tag: string, position: string, inSvg: boolean, policies: Policies): Node {
    const svg = inSvg || tag === 'svg';
    const id = `${position}:<${tag}>`;
    const previous = this.nodes.get(id);

    let record: HostRecord;
    if (previous?.kind === 'element') {
      record = previous;
    } else {
      const element = svg ? document.createElementNS(SVG_NAMESPACE, tag) : document.createElement(tag);
      record = {
        kind: 'element',
        node: element,
        attributes: new Map(),
        properties: new Map(),
        handlers: new Map(),
        teardownRef: undefined,
        children: [],
      };
      if ('ref' in node.props) this.refsToInstall.push({ record, value: node.props.ref });
    }

    updateProps(record, node.props);
    const children = this.renderChildren(node.children, position, svg && tag !== 'foreignObject', policies);
    const childrenChanged = children.length !== record.children.length
      || children.some((child, index) => child !== record.children[index]);
    if (childrenChanged) {
      syncChildren(record.node, children);
      record.children = children;
    }

    this.renderedNodes.set(id, record);
    return record.node;
  }
}

/** Make `parent`'s children exactly `children`, in order, moving nodes that already exist. */
function syncChildren(parent: Node, children: Node[]): void {
  children.forEach((child, index) => {
    const current = parent.childNodes[index];
    if (current !== child) parent.insertBefore(child, current ?? null);
  });
  while (parent.childNodes.length > children.length) parent.lastChild!.remove();
}

function updateProps(record: HostRecord, props: Record<string, unknown>): void {
  const element = record.node;
  const attributes = new Map<string, string>();
  const handlers = new Map<string, EventListener>();
  const properties: [string, unknown][] = [];

  for (const [name, value] of Object.entries(props)) {
    if (name === 'key' || name === 'ref' || name === 'children' || name === 'suspend') continue;
    // A named slot's content (`slot:header`, `slots.ts`), like `children`, is never an attribute.
    if (name.startsWith('slot:')) continue;

    if (name.startsWith('on')) {
      if (typeof value === 'function') {
        const event = name.slice(2).toLowerCase();
        handlers.set(event === 'doubleclick' ? 'dblclick' : event, value as EventListener);
      }
      continue;
    }

    const isStandard = !element.localName.includes('-');
    if (PROPERTIES.has(name) && (name !== 'value' || !isStandard || HOLDS_VALUE.has(element.localName))) {
      properties.push([name, value]);
      continue;
    }

    if (name === 'style') {
      // Held apart from the attributes below, because it changes properties one at a time.
      setStyleValue(element, value);
      continue;
    }

    const attribute = name === 'className' ? 'class' : name === 'htmlFor' ? 'for' : name;
    // HTML attribute names ignore case, so `data-a` and `DATA-A` are one, and the later one wins.
    const key = element.namespaceURI === SVG_NAMESPACE ? attribute : attribute.toLowerCase();
    // Some have a word for no, so `aria-hidden={false}` says "false" rather than nothing.
    const words = key.toLowerCase().startsWith('aria-') ? { yes: 'true', no: 'false' } : WORDED_ATTRIBUTES[key.toLowerCase()];
    if (value === null || value === undefined || (value === false && words === undefined)) {
      attributes.delete(key);
      continue;
    }
    // `true` is presence only on an HTML boolean attribute (`<input disabled>`); anywhere else,
    // SVG included, it is the text "true", as React writes `data-x` and `aria-x`.
    const presenceOnly = element.namespaceURI !== SVG_NAMESPACE && PRESENCE_ATTRIBUTES.has(key);
    const yes = words?.yes ?? (presenceOnly ? '' : 'true');
    const text = value === true ? yes : value === false ? words!.no : String(value);
    attributes.set(key, attribute === 'class' ? classValue(value) : text);
  }

  for (const name of record.attributes.keys()) {
    if (!attributes.has(name)) element.removeAttribute(name);
  }
  for (const [name, value] of attributes) {
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  }
  record.attributes = attributes;

  // After the attributes: what `value` holds depends on an input's `type`, as a template's static
  // attributes are there before any site runs.
  for (const [name, value] of properties) {
    // Written when the prop changes, so typed text stays until the state says otherwise.
    if (!record.properties.has(name) || !Object.is(record.properties.get(name), value)) {
      (element as unknown as Record<string, unknown>)[name] = value;
      record.properties.set(name, value);
    }
  }

  // One listener per event name, calling whichever handler the latest render gave.
  for (const name of handlers.keys()) {
    if (!record.handlers.has(name)) {
      element.addEventListener(name, (event) => record.handlers.get(name)?.(event));
    }
  }
  record.handlers = handlers;
}

// ---------------------------------------------------------------------------
// The app

export interface ReferenceApp {
  container: HTMLElement;
  /** Render again from the current state, until nothing changes. */
  render(): void;
  unmount(): void;
}

export function renderApp(root: Component, container: HTMLElement): ReferenceApp {
  importingModules = false;
  const pending = namespaceSnapshots;
  namespaceSnapshots = [];
  for (const capture of pending) {
    capture();
  }

  const renderer = new Renderer(root, container);
  renderer.update();
  return { container, render: () => renderer.update(), unmount: () => renderer.unmount() };
}
