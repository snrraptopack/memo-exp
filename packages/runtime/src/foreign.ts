/**
 * Objects foreign code can touch: code the compiler does not compile, such as a package, code run
 * from text or a third-party script (`compiler/src/features/handlers/foreign-values.ts`).
 *
 * A file of its own, which installs itself in `mutation.ts` when it loads (`installForeign`). Compiled code names something
 * of this file wherever a value crosses to or from such code, so an app in which none does leaves it out.
 *
 * Foreign code may keep what reaches it and change it whenever it runs again, through any later
 * call or any getter of something it made, under whatever names the program uses then. So the
 * runtime keeps every object that crosses between the program and foreign code, in either
 * direction (`makeTouchable`): what a foreign call is handed and returns, what a promise it
 * returned resolves to, what it passes to a callback, what the program stores into an object it
 * can touch, and what a package import or a global no host defines holds (`watchForeign`). With
 * each, everything it reaches then, and later: a kept child stays touchable after its container
 * lets it go.
 *
 * Each touchable object keeps a snapshot of its contents. At each boundary of the app's own code
 * (a listener, timer or callback returning, an `await` suspending or resuming) what may have
 * changed is compared with it, and what did change is reported as an edit would be, in every live
 * application runtime (`checkTouchable`). Only what changed: reporting the rest would make values
 * derived from it recompute and drop in-place edits made since. The program's own edits keep the
 * snapshot current (`editTouchable`). Weak: what nothing else holds is forgotten.
 *
 * What a boundary compares follows what ran, not how much the packages hold. Only foreign code
 * changes touchable data unreported, so:
 * - where foreign code ran since the last check (`foreignRan`), everything it can touch is
 *   compared at once, and the page shows its changes as the callback returns;
 * - where none did, only the objects that crossed or changed most recently are (`recent`). The
 *   rest are compared a slice at a time afterwards (`compareLater`), which finds what foreign code
 *   changed on its own schedule, or where nothing showed that it ran (a conversion, a getter
 *   behind a prop).
 * Until 2026-12-24 every boundary compared everything: an app importing a schema library and an
 * icon set read 940 objects at every click, key press, timer and `await`, 44 ms each time in a
 * phone's interpreter, for code that never ran.
 *
 * Not while a computation runs (a render or an effect): a getter run there is its own edit, and
 * reporting it would wake the render again. It is reported at the next boundary.
 */
import { runInApplicationRuntime } from './kernel';
import { isObject, stamp } from './mutation-clock';
import { noteMountedRoots } from './mutation-roots';
import { followLibraryObjects, type LibraryObjects } from './library-objects';
import { recoveryHooks } from './recovery-hooks';
import { isBuilding, isEffectInvocation } from './build-scope';
import { tracking } from './computation';
import { enterCallback, insideListener } from './write-batch';
import {
  installForeign, isPromiseLike, liveRuntimes, noteShownChange, notifyAliases, ownField, proxyTargets, reachable,
  scheduleRecovery, setUnseen, snapshot, unchanged, type Changed, type Edit, type FoundCallee, type Visit,
} from './mutation';

const touchable = new Set<WeakRef<object>>();

/** A touchable object's place in `touchable`, and its contents when last compared. */
interface Baseline {
  readonly reference: WeakRef<object>;
  contents: unknown[];
}

// Held by the object itself, never by `touchable`: a snapshot holds its object.
const baselines = new WeakMap<object, Baseline>();

/** What is known of the objects that a library made. Null until compiled code calls one (`useLibrary`). */
let library: LibraryObjects | null = null;
/** Set by the first of a library's objects that nobody goes by. Without one, no walk and no edit asks about them. */
let anyUnseen = false;

/** For each function that compiled code calls where it knows the code that runs to be foreign. */
function useLibrary(): void {
  library ??= followLibraryObjects({
    reachable,
    isWatched: (object) => baselines.has(object),
    watch,
    unwatch: (object) => {
      const baseline = baselines.get(object);
      if (baseline !== undefined) forget(baseline.reference);
      baselines.delete(object);
    },
    register,
    makeTouchable: (object) => followTouchable(object),
    madeByForeign,
    targetOf: (proxy) => proxyTargets.get(proxy),
    isHost: hostObject,
    whileComparing,
    hidFirst: () => {
      anyUnseen = true;
      setUnseen(library!);
      noteMountedRoots(liveRuntimes);
    },
  });
}

/** Where the page goes by what was edited, it goes by what the edit put there. */
function showAdded(changed: Changed, edit: Edit): void {
  const { show, showWithin, isShown } = library!;
  if (changed.one === null || edit.kind === 'unknown' || edit.kind === 'exact') {
    for (const object of changed.one === null ? changed.many! : [changed.one]) showWithin(object);
  } else if (isShown(changed.one)) {
    if (edit.kind === 'store') show(edit.added);
    else for (let index = edit.from; index < edit.to; index++) show(edit.added[index]);
  }
}

const forgetTouchable = new FinalizationRegistry<WeakRef<object>>((reference) => {
  forget(reference);
});

/** The touchable objects that are the program's own, handed to foreign code: not what foreign code made. */
const handedOver = new Set<WeakRef<object>>();

/** How many objects a boundary compares when no foreign code ran, and one later slice does. */
const SLICE = 32;
/** The pause between two slices, in milliseconds: comparing takes a few hundredths of the time. */
const PAUSE = 32;
/** The most slices a round takes, so that however much there is, it is over in about a second. */
const SLICES = 32;
/** The touchable objects that crossed or changed most recently, latest last; at most `SLICE`. */
const recent = new Set<WeakRef<object>>();

function forget(reference: WeakRef<object>): void {
  touchable.delete(reference);
  recent.delete(reference);
  handedOver.delete(reference);
}

function noteRecent(reference: WeakRef<object>): void {
  recent.delete(reference);
  recent.add(reference);
  if (recent.size > SLICE) recent.delete(recent.values().next().value!);
}

/**
 * Objects and functions that came from foreign code: what a package import holds, what a foreign
 * call returned. The compiler cannot trace every callee (`props.store.add(item)`), and most it
 * cannot trace are the program's own (`props.onPick(item)`); here the runtime knows which.
 */
const madeByForeign = new WeakSet<object>();

/** Foreign code may have run since everything touchable was last compared. */
let foreignRan = false;

/**
 * The program stored in an object foreign code made. If that is a proxy (`reactive(state)`), a trap
 * ran and may have changed what the program handed over; if it is plain data (`schema.parse(form)`),
 * nothing did. So a boundary compares what the program handed over, and leaves what the packages
 * themselves made to the later slices.
 */
let foreignMayHaveRun = false;

/** Foreign code was handed a function, so it may call into the program whenever it runs. */
let foreignHoldsFunction = false;

/**
 * Foreign code ran, or may have. Inside a computation nothing is compared until the next boundary
 * and what a render runs (`clsx(…)`, `format(date)`) runs in every render, so there the changes
 * are left to the later slices.
 */
function noteForeignRun(): void {
  if (comparing) return;
  if (tracking() || isBuilding()) compareLater();
  else foreignRan = true;
}

/** The stretch of the app's code that runs ends with a check: at its boundary, or at the recovery queued here where it has none. */
function askForCheck(): void {
  checkDue = true;
  scheduleRecovery();
}

/** A call of code that is not compiled ended: what it hides, in a closure or a private field, may differ (`noteShownChange`). */
let shownMayDiffer = false;

/** A module's package imports and globals no host defines, and what they held when last read. */
interface ForeignSource {
  readonly read: () => readonly unknown[];
  held: readonly unknown[];
}
const foreignSources: ForeignSource[] = [];
/** A boundary of the app's code passed since the last check: one is due at the next recovery. */
let checkDue = false;
/** A stretch of the app's own code began, and has not come to its end. */
let stretchOpen = false;

/**
 * A compiled function was given what foreign code made. It reports the edits it makes and the calls it makes, but reading a
 * field of such a value may have run a getter, which nothing in its code shows. So its run is noted, as a call's is
 * (`called`), and the stretch's end compares once, whatever the number of these calls. Until 2027-01-01 each of them
 * compared all that the value reaches, before and after: looking up one entry of a large object, ten times a frame, took
 * 130 ms of each frame.
 */
function noteGiven(given: readonly unknown[]): void {
  if (tracking()) {
    // A view that hands a package's value to a helper would wake itself (`noteShownChange`). What changed of the value is
    // compared as the effect ends.
    given.forEach(noteCrossed);
    return;
  }
  noteForeignRun();
  shownMayDiffer = true;
  askForCheck();
}

/**
 * Add `value`, and what it reaches, to the objects foreign code can touch. A function's own
 * properties are not followed: a module namespace's functions hold no program data. Nor are
 * `WeakMap` and `WeakSet`, whose contents cannot be compared.
 *
 * What a touchable object holds is touchable too, as of its snapshot: an edit through a barrier
 * makes what it stores touchable (`editTouchable`), and any other change is found by the next
 * check, which follows the changed object again (`followTouchable`). So a walk stops at an object
 * already touchable, other than the value it starts at.
 *
 * `foreign`: the value came from foreign code, so what is new in it is that code's
 * (`madeByForeign`), its functions included.
 */
function makeTouchable(value: unknown, foreign = false): void {
  if (!isObject(value)) return;
  // The walk would stop at it. A program that moves a hundred shapes of a scene asks for each of them, at each picture.
  if (anyUnseen && library!.isUnseen(value)) return;
  // What it holds by now is found by the check that compares it.
  const known = baselines.get(value);
  if (known !== undefined) noteRecent(known.reference);
  else followTouchable(value, foreign);
}

/** `makeTouchable` for a value that may be touchable already, and holds something new. */
function followTouchable(value: object, foreign = false): void {
  whileComparing(() => {
    walkTouchable(value, foreign);
    library?.showGoneBy();
  });
}

/** Run what reads touchable data as a check does (`comparing`). */
function whileComparing(run: () => void): void {
  const outer = comparing;
  comparing = true;
  try {
    run();
  } finally {
    comparing = outer;
  }
}

function walkTouchable(value: object, foreign: boolean): void {
  // One walk, one record of what it has seen, even across a proxy's target: a target that reaches
  // its proxy again is not walked again. What is handed is followed every time, and so is the
  // target of a proxy that is handed.
  const seen = new Set<object>();
  const handed = new Set<object>([value]);
  const instances: object[] = [];
  const visit: Visit = (object, container) => {
    // Before anything else reads it: even `instanceof` runs a proxy's `getPrototypeOf` trap.
    const target = proxyTargets.get(object);
    if (target !== undefined) {
      if (handed.has(object)) handed.add(target);
      reachable(target, visit, seen);
      return false;
    }
    if (object instanceof WeakMap || object instanceof WeakSet || hostObject(object)) return false;
    // Nobody goes by it, so what it holds by now is of no matter either.
    if (library?.isUnseen(object) === true) return false;
    const known = baselines.get(object);
    // Already touchable, it may be the program's own, handed over before.
    if (foreign && known === undefined) madeByForeign.add(object);
    // A library's: made by foreign code, or found new in something it made.
    if (library !== null && (library.isFollowed(object)
      || known === undefined && (foreign || container !== undefined && madeByForeign.has(container)) && library.isInstance(object))) {
      if (known === undefined) register(object);
      else if (handed.has(object)) noteRecent(known.reference);
      if (known === undefined || handed.has(object)) instances.push(object);
      return false;
    }
    if (handed.has(object)) {
      if (known !== undefined) noteRecent(known.reference);
      else if (typeof object !== 'function') register(object);
      return true;
    }
    if (typeof object === 'function' || known !== undefined) return false;
    register(object);
    return true;
  };
  reachable(value, visit, seen);
  for (const instance of instances) library!.followInstance(instance);
}

/**
 * The page's own objects, which hold no program data and reach the whole page: the global object
 * and a DOM node (a node's tree is the renderer's to change). Data foreign code keeps on them
 * reaches the program through the reads the compiler marks, not through them.
 */
function hostObject(object: object): boolean {
  if (object === globalThis) return true;
  const node = (globalThis as { Node?: abstract new () => object }).Node;
  return typeof node === 'function' && object instanceof node;
}

/** From here on foreign code can touch `object`. What it made itself is compared once somebody goes by it. */
function register(object: object): void {
  if (library !== null && madeByForeign.has(object)) library.hide(object);
  else watch(object);
}

function watch(object: object): void {
  const reference = new WeakRef(object);
  baselines.set(object, { reference, contents: snapshot(object) });
  touchable.add(reference);
  if (!madeByForeign.has(object)) handedOver.add(reference);
  noteRecent(reference);
  forgetTouchable.register(object, reference);
}

/**
 * The program edits `object` through a barrier. When it is touchable, what the edit stores becomes
 * touchable before foreign code can read it, and the snapshot follows the program's edit unless
 * foreign code changed the object since the last check, which that check must still report.
 */
function editTouchable(object: object, stored: readonly unknown[], apply: () => void): void {
  // Before the store reads anything: an object foreign code made may be its proxy, whose traps the
  // store runs, and nothing tells a proxy from the object it stands for.
  if (madeByForeign.has(object)) foreignMayHaveRun = true;
  const baseline = baselines.get(object);
  if (baseline === undefined) {
    if (library?.isUnseen(object) === true) for (const value of stored) makeTouchable(value);
    apply();
    return;
  }
  for (const value of stored) makeTouchable(value);
  // `options.onMove = …`, once `options` was handed over.
  if (lookedThrough.has(object)) noteHandedFunctions(stored);
  const untouched = unchanged(object, baseline.contents);
  apply();
  if (untouched) baseline.contents = snapshot(object);
}

/**
 * An observed call changed `object`, which now is as `contents` says, and that is reported (`observeMutation`): the next
 * check must not report it again as foreign code's. Reported again from outside the computation that
 * made it, it woke that computation, whose next run edited it again: an effect adding
 * a new listener to a module's `Set` re-ran forever (found by the devtools, 2026-12-06).
 */
function noteReported(object: object, contents: unknown[], changed: Set<object>): void {
  const baseline = baselines.get(object);
  if (baseline === undefined) return;
  baseline.contents = contents;
  // So that check follows no more what a library's object now holds: done here.
  if (library?.isFollowed(object) === true && !library.outgrew(object, changed)) followTouchable(object);
}

/** A read or store of a property of an object foreign code made runs its getter or setter, where it has one. */
function noteForeignAccessor(object: unknown, property: PropertyKey): void {
  if (!isObject(object) || !madeByForeign.has(object)) return;
  try {
    for (let holder: object | null = object; holder !== null; holder = Object.getPrototypeOf(holder)) {
      const found = ownField(holder, property);
      if (found === undefined) continue;
      if (!('value' in found)) noteForeignRun();
      return;
    }
  } catch {
    // A proxy's trap ran, and threw. The store itself is the program's to try.
    noteForeignRun();
  }
}

/**
 * A module's package imports and globals no host defines, as one read
 * (`compiler/src/features/handlers/foreign-values.ts`): what they hold is foreign code's, and a
 * global a script defines later is found at the next check.
 */
export function watchForeign(read: () => readonly unknown[]): void {
  useLibrary();
  const held = read();
  foreignSources.push({ read, held });
  for (const value of held) makeTouchable(value, true);
}

/**
 * Read the watched imports and globals again. `follow`: each value is followed again too, since a
 * function's own properties are in no snapshot. Otherwise only one that now holds another value
 * is, such as a global a script just defined.
 */
function readForeignSources(follow: boolean): void {
  let arrived = false;
  for (const source of foreignSources) {
    const held = source.read();
    for (let index = 0; index < held.length; index++) {
      const other = !Object.is(held[index], source.held[index]);
      const value = held[index];
      if ((follow || other) && isObject(value) && library?.isUnseen(value) !== true) followTouchable(value, true);
      arrived ||= other;
    }
    source.held = held;
  }
  // The page may go by it already: a view that reads a global was mounted before the script defined it.
  if (arrived) noteMountedRoots(liveRuntimes);
}

/**
 * Reading touchable data runs code: a proxy's traps, a global's getter. When that code is the
 * app's, its callback boundary would begin a check while this one reads, and schedule another for
 * the next microtask, which reads it again: a loop. So a boundary inside the check's own reading
 * is none.
 */
let comparing = false;

/**
 * A boundary of the app's code begins (`enterListener`) or resumes after an `await`. Its end
 * checks; if it throws first, a recovery does: the write batch's, which a listener has already
 * queued (`checkForeignIfDue`), or `mutation.ts`'s, which a resume queues (`resumeMutations`).
 * Neither queues another microtask for this.
 */
function foreignBoundary(): void {
  if (comparing || (touchable.size === 0 && foreignSources.length === 0)) return;
  checkDue = true;
  stretchOpen = true;
}

function checkForeignIfDue(): void {
  if (!checkDue) return;
  // The stretch threw before its end, perhaps out of foreign code, whose run is noted after what
  // it gives (`fromForeign`).
  if (stretchOpen) foreignRan = true;
  checkTouchable();
}

/**
 * The app's code yields: report what foreign code changed. Everything it can touch is compared
 * where it ran, or where that is little; otherwise what crossed or changed most recently, and the
 * rest later.
 */
function checkTouchable(): void {
  if (comparing) return;
  // Not inside a computation: the check stays due, for the next boundary or recovery to make.
  if (tracking() || isBuilding()) return;
  checkDue = false;
  stretchOpen = false;
  if (shownMayDiffer) {
    shownMayDiffer = false;
    noteShownChange();
  }
  if (touchable.size === 0 && foreignSources.length === 0) return;
  const mayHaveRun = foreignMayHaveRun;
  foreignMayHaveRun = false;
  if (foreignRan || touchable.size <= SLICE) {
    foreignRan = false;
    // Nothing is left for the later slices: this compares it all.
    left = 0;
    crossed.clear();
    compareAndReport(touchable, true);
  } else {
    checkCrossed();
    compareAndReport(mayHaveRun ? new Set([...handedOver, ...recent]) : recent, false);
    compareLater();
  }
}

/** What calls of code that is not compiled were handed, and called on, since the last check. */
let crossed = new Set<object>();

function noteCrossed(value: unknown): void {
  if (isObject(value) && library?.isUnseen(value) !== true) crossed.add(value);
}

/**
 * Report what such calls changed of what crossed to them, before the next boundary. Two of the app's readers are that early,
 * and both only in an effect: a value derived from shared state, computed again as it is read (`shared-writes.ts`, `stale`),
 * and the effect itself, which notes the time as it ends, so that an edit it caused does not run it again. In a listener
 * nothing reads a derived value anew before its end, so there the boundary's check is the only one, however many the calls.
 */
function checkCrossed(): void {
  if (crossed.size === 0 || comparing) return;
  const values = crossed;
  crossed = new Set();
  const references = new Set<WeakRef<object>>();
  const seen = new Set<object>();
  const visit: Visit = (object) => {
    // As in `walkTouchable`: a proxy of the program's own is not looked at, which would run its traps.
    const target = proxyTargets.get(object);
    if (target !== undefined) {
      reachable(target, visit, seen);
      return false;
    }
    const known = baselines.get(object);
    if (known !== undefined) references.add(known.reference);
    // A literal written in the call has no snapshot of its own (`makeValuesTouchable`).
    return known !== undefined || values.has(object);
  };
  whileComparing(() => {
    for (const value of values) reachable(value, visit, seen);
  });
  compareAndReport(references, false);
}

/**
 * Compare the touchable objects in `references` with their snapshots, and report those that
 * changed in every live runtime. What a changed object holds now becomes touchable too.
 */
function compareAndReport(references: Iterable<WeakRef<object>>, everything: boolean): void {
  const changed = new Set<object>();
  comparing = true;
  try {
    readForeignSources(everything);
    // Copied: comparing can register objects, and noting one as recent moves it.
    for (const reference of [...references]) {
      const object = reference.deref();
      if (object === undefined) {
        forget(reference);
        continue;
      }
      const baseline = baselines.get(object)!;
      if (unchanged(object, baseline.contents)) continue;
      changed.add(object);
      if (library?.outgrew(object, changed) !== true) baseline.contents = snapshot(object);
    }
    // Noted as recent as well: what changed once is likely to change again.
    for (const object of changed) {
      if (baselines.has(object)) followTouchable(object);
    }
  } finally {
    comparing = false;
  }
  if (changed.size === 0) return;
  for (const object of changed) stamp(object);
  const edit = editOf(changed);
  // Copied: what an application runs when it hears of a change can start or end one.
  for (const runtime of [...liveRuntimes]) {
    runInApplicationRuntime(runtime, () => notifyAliases({ one: null, many: changed }, edit, null, false, [runtime]));
  }
}

/** What code that is not compiled did to these objects: where all are a library's own, nothing else of the data differs. */
function editOf(changed: ReadonlySet<object>): Edit {
  for (const object of changed) {
    if (library?.isFollowed(object) !== true) return { kind: 'unknown' };
  }
  return { kind: 'exact', removed: true };
}

/** Objects still to compare before every one has been since `compareLater` was last asked. */
let left = 0;
/** Where the later slices have got to in `touchable`, which they go round. */
let round: Iterator<WeakRef<object>> | undefined;
let sliceQueued = false;
/** The timer as this module found it: a test's fake clock must not be asked to run the slices. */
const startTimer = globalThis.setTimeout;

/**
 * Compare every touchable object once more, a slice at a time with a pause after each, so that it
 * never holds up the page. Asked for again meanwhile, it goes on until all have been compared
 * since; the load on the page stays the same however often it is asked.
 */
function compareLater(): void {
  if (touchable.size === 0) return;
  left = touchable.size;
  queueSlice();
}

function queueSlice(): void {
  if (sliceQueued) return;
  sliceQueued = true;
  const timer: unknown = (startTimer ?? globalThis.setTimeout)(compareSlice, PAUSE);
  // In Node and Bun a waiting timer would keep a program that is done from ending.
  (timer as { unref?: () => void }).unref?.();
}

function compareSlice(): void {
  sliceQueued = false;
  // What a boundary compared meanwhile, because foreign code ran, needs no comparing again.
  if (left <= 0) return;
  const slice: WeakRef<object>[] = [];
  const most = Math.max(SLICE, Math.ceil(touchable.size / SLICES));
  while (slice.length < most && left > 0) {
    round ??= touchable.values();
    const next = round.next();
    if (next.done === true) {
      round = undefined;
      if (touchable.size === 0) left = 0;
      continue;
    }
    slice.push(next.value);
    left--;
  }
  // The last slice also follows what the imports hold: a function's properties are in no snapshot.
  compareAndReport(slice, left <= 0);
  if (left > 0) queueSlice();
}

/**
 * A value crossing between the program and foreign code becomes touchable, and is given back
 * unchanged (`compiler/src/features/handlers/foreign-crossings.ts`). Nothing here runs code the
 * program would not: the walk reads property descriptors, never a getter, and a promise is not
 * followed (a `then` attached to it would mark its rejection handled). What a promise resolves
 * to crosses where the program takes it: an `await`, a `then` callback's parameter.
 */
export function touchedByForeign<T>(value: T): T {
  makeTouchable(value);
  return value;
}

/**
 * A value the compiler knows came from foreign code: a package function's result, a member read of
 * something a package made, what a promise of its resolved to. That code ran to give it, or may
 * have (a getter), so the next boundary compares everything it can touch.
 */
export function fromForeign<T>(value: T): T {
  useLibrary();
  makeTouchable(value, true);
  noteForeignRun();
  return value;
}

/**
 * Register only the own data values of a temporary literal container (`{ a: x }`, `[x]`)
 * that no variable in the program holds, without adding the discarded container itself to `touchable`.
 */
function makeValuesTouchable(container: unknown): void {
  if (!isObject(container)) return;
  if (Array.isArray(container)) {
    for (let index = 0; index < container.length; index++) makeTouchable(container[index]);
    return;
  }
  for (const key of Reflect.ownKeys(container)) {
    const descriptor = Object.getOwnPropertyDescriptor(container, key);
    if (descriptor !== undefined && 'value' in descriptor) makeTouchable(descriptor.value);
  }
}

export function touchedValues<T>(value: T): T {
  makeValuesTouchable(value);
  return value;
}

/**
 * `enterCallback` (`write-batch.ts`) for a function that foreign code may call. `given` are its parameters, as that code may
 * change later what it passed. Where it runs outside any other code of the app, it was called by that code, or by the page.
 */
export function enterForeignCallback(...given: unknown[]): void {
  // Foreign code called it, if it ever got a function.
  if (foreignHoldsFunction && !insideListener()) noteForeignRun();
  enterCallback();
  for (const value of given) makeTouchable(value);
}

/**
 * The language's own `Reflect.apply` and `Reflect.construct`, kept when this module loads: a call
 * the runtime makes for the program uses these, never what `Reflect` holds by then, which the
 * program's own arguments may have replaced (a seventh review, 2026-12-05).
 */
const intrinsicApply = Reflect.apply;
const intrinsicConstruct = Reflect.construct;

/** The callee of a call that names no receiver (`f(…)`, `getHandler()(…)`): called on `undefined`. */
export function calleeOf(method: unknown, foreign = false): FoundCallee {
  return { receiver: undefined, method, foreign };
}

/**
 * Whether a call runs foreign code: the compiler knows (`calleeOf`, `methodOf`), or what is called,
 * or what it is called on, came from foreign code. A callee the compiler could not trace is
 * otherwise the program's own function, the framework's or the language's.
 */
function runsForeignCode(found: FoundCallee): boolean {
  return found.foreign
    || isObject(found.method) && madeByForeign.has(found.method)
    || isObject(found.receiver) && madeByForeign.has(found.receiver);
}

/** Handed objects that held no function: a program that moves a shape hands its data over at each picture. */
const lookedThrough = new WeakSet<object>();

/** Remember that foreign code was handed a function, on its own or in an options object. */
function noteHandedFunctions(args: readonly unknown[]): void {
  if (foreignHoldsFunction) return;
  foreignHoldsFunction = args.some((arg) => {
    if (typeof arg === 'function') return true;
    // Of thousands of numbers (`Float32Array`), none is a function.
    if (!isObject(arg) || lookedThrough.has(arg) || proxyTargets.has(arg) || ArrayBuffer.isView(arg)) return false;
    lookedThrough.add(arg);
    return Reflect.ownKeys(arg).some((key) => typeof ownField(arg, key)?.value === 'function');
  });
}

/**
 * Register what a call hands to foreign code, then make the call (`foreign-crossings.ts`). The
 * program's code has already found the callee, in its order, and evaluated every argument into
 * `args` (a spread iterated there, as a call's spread iterates it). Registering reads what it
 * registers, and reading a proxy foreign code made runs its traps, so it happens here, once,
 * after all of that and right before the call: never between two arguments or two steps of a
 * spread. `handed` is the arguments to register by position (`true`: every one, where a spread
 * makes positions unknown); `receiver` says whether the receiver is handed too.
 *
 * Whether foreign code runs is decided here (`runsForeignCode`). Where it does not, what the call
 * hands is still registered: the program's function may pass it on where the compiler cannot see,
 * and a method of the language edits what it is called on (`props.rows.sort()`).
 *
 * Nothing is compared around the call. That it ran is noted, and the end of this stretch of the app's code compares once,
 * whatever the number of calls (`checkTouchable`). Until 2026-12-31 all that a call named was compared before and after it:
 * coloring 400 shapes one by one compared everything the program had ever handed over, 400 times.
 */
export function callHanded(
  found: FoundCallee, args: unknown[], handed: readonly number[] | true, receiver: boolean | number,
): unknown {
  if (programCollectionCall(found)) return callCollection(found, args);
  // Whether or not it is handed: the callee may change what it is called on.
  noteCrossed(found.receiver);
  if (receiver === true) makeTouchable(found.receiver);
  else if (receiver === 2) makeValuesTouchable(found.receiver);
  registerArguments(args, handed);
  const foreign = runsForeignCode(found);
  if (foreign) aboutToRunForeign(args);
  return called(intrinsicApply(found.method as (...args: unknown[]) => unknown, found.receiver, args), foreign);
}

/**
 * A call of code that is not compiled gave `result`: a check is due. `foreign`: what it gave is that code's. Its run is noted
 * before the call, should that throw, and here again: a callback that it called into the program was a boundary, which
 * compared what had changed by then.
 */
function called<T>(result: T, foreign: boolean): T {
  if (foreign) {
    useLibrary();
    makeTouchable(result, true);
    noteForeignRun();
  }
  // Not while a view or an effect is computed: a render that calls `store.getState()` would be made again, and call it again.
  // What such a call changed of what it was handed is compared as the effect ends, or at the next boundary (`checkCrossed`).
  if (!tracking()) {
    shownMayDiffer = true;
    askForCheck();
  }
  // The rest of an async call runs later, and nobody may await it. Whoever does gets the call's own promise, with its failure.
  if (isPromiseLike(result)) {
    const settled = () => afterAsync(foreign);
    result.then(settled, settled);
  }
  return result;
}

/** An async call of code that is not compiled ended, having run meanwhile. */
function afterAsync(foreign: boolean): void {
  if (foreign) noteForeignRun();
  shownMayDiffer = true;
  askForCheck();
}

/**
 * The language's own methods of `Map`, `Set`, `WeakMap` and `WeakSet`, kept when this module loads.
 * Called on such a collection, they run no code but their own and keep what they store: a call the
 * compiler cannot type (`sites.set(key, value)`, `listeners.add(fn)`) is not foreign code then.
 */
const collectionMethods = new Set<unknown>([
  Map.prototype.set, Map.prototype.get, Map.prototype.has, Map.prototype.delete, Map.prototype.clear,
  Set.prototype.add, Set.prototype.has, Set.prototype.delete, Set.prototype.clear,
  WeakMap.prototype.set, WeakMap.prototype.get, WeakMap.prototype.has, WeakMap.prototype.delete,
  WeakSet.prototype.add, WeakSet.prototype.has, WeakSet.prototype.delete,
]);

/**
 * A call that needs none of what handing to foreign code does: the language's own collection
 * method, found on a collection that is not touchable (nothing foreign keeps it, so what it
 * stores stays the program's) and not a proxy the program made (whose traps the program wrote,
 * and which the method would reject anyway). Treated as foreign code, each such call compared
 * every touchable object first and registered what it stored: the devtools' recorder, putting a
 * few thousand notes into a `Map` on a documentation page with a package import, took 13 seconds
 * to start (2026-12-06).
 */
function programCollectionCall(found: FoundCallee): boolean {
  const target = found.receiver;
  if (!isObject(target) || madeByForeign.has(target)) return false;
  if (collectionMethods.has(found.method)) return !baselines.has(target) && !proxyTargets.has(target);
  return hostObject(target) && scriptFreeHostReads().has(found.method);
}

/** Make such a call. What it changes is known from the method alone: an entry of that one collection. */
function callCollection({ receiver, method }: FoundCallee, args: readonly unknown[]): unknown {
  const collection = receiver as Map<unknown, unknown>;
  const run = () => intrinsicApply(method as (...args: unknown[]) => unknown, collection, args as unknown[]);
  const read = collectionReads.get(method);
  if (read === undefined) return run();
  const before = read(collection, args[0]);
  const result = run();
  const after = read(collection, args[0]);
  if (before.every((value, index) => Object.is(value, after[index]))) return result;
  // `cache.set(key, compute())` in a render fills a cache, whose entries nobody can list. Reported, it would loop.
  if (isWeak(collection) && isBuilding() && !isEffectInvocation()) return result;
  stamp(collection);
  // An entry more, and none lost: what was followed of the collection is still there.
  const grew = after[0] === true && before[0] === false;
  notifyAliases({ one: null, many: new Set([collection]) }, { kind: 'exact', removed: !grew });
  return result;
}

function isWeak(collection: object): boolean {
  return collection instanceof WeakMap || collection instanceof WeakSet;
}

/** For each method that changes a collection: what tells whether it did, read before and after. */
const collectionReads = new Map<unknown, (collection: Map<unknown, unknown>, key: unknown) => readonly unknown[]>();
for (const [proto, methods] of [
  [Map.prototype, ['set', 'delete']], [Set.prototype, ['add', 'delete']],
  [WeakMap.prototype, ['set', 'delete']], [WeakSet.prototype, ['add', 'delete']],
] as const) {
  const { has, get } = proto as unknown as { has(key: unknown): boolean; get?(key: unknown): unknown };
  for (const method of methods) {
    collectionReads.set((proto as unknown as Record<string, unknown>)[method], (collection, key) => [
      intrinsicApply(has, collection, [key]), get === undefined ? undefined : intrinsicApply(get, collection, [key]),
    ]);
  }
}
for (const proto of [Map.prototype, Set.prototype]) {
  const size = Object.getOwnPropertyDescriptor(proto, 'size')!.get!;
  collectionReads.set(proto.clear, (collection) => [undefined, intrinsicApply(size, collection, [])]);
}

/**
 * The page's own methods that read the page and run no script (no event, no element reaction, no
 * observer), called on the page's own object (a node, or the global object for
 * `getComputedStyle`): what they give back is new, or the page's. Treated as foreign code, each
 * `getBoundingClientRect` compared every touchable object first, and the devtools' recorder,
 * measuring every part of a documentation page, took seconds (2026-12-06). Read from the global
 * object each time it changes, since a test can install a document after this module loads.
 */
function scriptFreeHostReads(): ReadonlySet<unknown> {
  const realm = globalThis as unknown as {
    Element?: { prototype: Record<string, unknown> };
    Node?: { prototype: Record<string, unknown> };
    getComputedStyle?: unknown;
  };
  if (hostReads !== undefined && hostReadsElement === realm.Element) return hostReads;
  const element = realm.Element?.prototype;
  const node = realm.Node?.prototype;
  hostReadsElement = realm.Element;
  hostReads = new Set<unknown>([
    element?.getBoundingClientRect, element?.getClientRects, element?.getAttribute, element?.getAttributeNames,
    element?.hasAttribute, element?.matches, element?.closest, element?.querySelector, element?.querySelectorAll,
    node?.contains, node?.compareDocumentPosition, node?.getRootNode, realm.getComputedStyle,
  ].filter((method) => typeof method === 'function'));
  return hostReads;
}
let hostReads: ReadonlySet<unknown> | undefined;
let hostReadsElement: unknown;

/** `new` with what the program found and evaluated, as `callHanded` calls. */
export function constructHanded(constructor: unknown, args: unknown[], handed: readonly number[] | true): unknown {
  registerArguments(args, handed);
  aboutToRunForeign(args);
  return called(intrinsicConstruct(constructor as new (...args: unknown[]) => unknown, args), true);
}

/**
 * A tagged template handed to foreign code: `templateOf` gives the strings and the parts, all
 * evaluated, and the parts are registered before the tag is called with them.
 */
export function tagHanded(found: FoundCallee, template: unknown[], receiver: boolean): unknown {
  noteCrossed(found.receiver);
  if (receiver) makeTouchable(found.receiver);
  for (let index = 1; index < template.length; index++) handOver(template[index]);
  aboutToRunForeign(template);
  return called(intrinsicApply(found.method as (...args: unknown[]) => unknown, found.receiver, template), true);
}

/** A tag that gives its strings and its parts as they are: the template a handed tag receives. */
export function templateOf(strings: TemplateStringsArray, ...parts: unknown[]): unknown[] {
  const template: unknown[] = [strings];
  for (let index = 0; index < parts.length; index++) template[index + 1] = parts[index];
  return template;
}

/**
 * The arguments of a call the program still makes itself (in an optional chain, which may skip it,
 * or through `super`), handed to foreign code: evaluated into `args`, in order, registered here
 * once all are, then given back for the call to spread. The spread reads only this module's own
 * iterator, so it runs no code of the program's. `foreign`: the compiler knows the call runs
 * foreign code.
 */
export function handedArguments(args: unknown[], handed: readonly number[] | true, foreign = false): Iterable<unknown> {
  registerArguments(args, handed);
  if (foreign) aboutToRunForeign(args);
  return valuesOf(args);
}

function aboutToRunForeign(args: readonly unknown[]): void {
  noteHandedFunctions(args);
  noteForeignRun();
}

const iteratorKey: typeof Symbol.iterator = Symbol.iterator;

function valuesOf(values: readonly unknown[]): Iterable<unknown> {
  let index = 0;
  const iterator = {
    next(): IteratorResult<unknown> {
      return index < values.length ? { done: false, value: values[index++] } : { done: true, value: undefined };
    },
  };
  return { [iteratorKey]: () => iterator } as Iterable<unknown>;
}

/**
 * After a call of code that is not compiled, which the program makes itself because its chain may skip it, and which hands its
 * arguments through `handedArguments`: `calledOptional(sdk?.log(...handedArguments([row], [0], true)), true)`. What a chain
 * that stopped gives is noted as well: looking for the method may have run a getter.
 *
 * `known`: the program names the callee as foreign code.
 */
export function calledOptional<T>(result: T, known: boolean): T {
  return called(result, known);
}

/**
 * Around a call that the runtime cannot make and whose arguments it does not see: `super.save(row)`, or one that is skipped
 * by its chain and is made on the program's own object (`box.tick?.()`). `values` are what the call names.
 */
export function aroundHanded(...values: unknown[]): { finish<T>(result: T): T } {
  for (const value of values) handOver(value);
  return {
    finish(result) {
      makeTouchable(result);
      return called(result, false);
    },
  };
}

/** `value` is handed to code that is not compiled. */
function handOver(value: unknown): void {
  makeTouchable(value);
  noteCrossed(value);
}

function registerArguments(args: readonly unknown[], handed: readonly number[] | true): void {
  if (handed === true) {
    for (let index = 0; index < args.length; index++) handOver(args[index]);
  } else {
    for (let index = 0; index < handed.length; index++) {
      const slot = handed[index]!;
      if (slot < 0) {
        // A literal that no variable holds: what it is made of is handed.
        makeValuesTouchable(args[-1 - slot]);
        noteCrossed(args[-1 - slot]);
      } else {
        handOver(args[slot]);
      }
    }
  }
}

/**
 * `value`, after what `more` reads became touchable: names a destructuring, a loop or a `catch`
 * just bound to what foreign code gave.
 */
export function touchedAfter<T>(value: T, ...more: unknown[]): T {
  useLibrary();
  for (const each of more) makeTouchable(each, true);
  noteForeignRun();
  return value;
}

installForeign({
  isDue: () => checkDue,
  check: checkTouchable,
  boundary: foreignBoundary,
  given: noteGiven,
  ran: noteForeignRun,
  edit: editTouchable,
  reported: noteReported,
  accessor: noteForeignAccessor,
  editOf,
  showAdded,
});
recoveryHooks.checkForeign = checkTouchable;
recoveryHooks.foreignBoundary = foreignBoundary;
recoveryHooks.checkForeignIfDue = checkForeignIfDue;
recoveryHooks.checkCrossed = checkCrossed;
