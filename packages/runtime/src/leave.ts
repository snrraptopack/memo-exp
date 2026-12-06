/**
 * leave.ts — an element that animates as it leaves (`leave`).
 *
 *   <div leave="closing">        CSS: while leaving it has the class `closing`, and it is removed
 *                                when the animations and transitions that class started end.
 *   <div leave={fadeOut}>        Any library, or the browser's `animate()`: `fadeOut(element)` runs,
 *                                and the element is removed when the promise it returns settles.
 *
 * A conditional branch, a list row or a value slot that removes an element asks `removeNode`, which
 * removes it at once unless it has `leave`. Meanwhile it is `inert`, so it can't be clicked or
 * focused, and the region carries on: its effects and cleanups have already run, a new branch or
 * row appears beside it, and a later removal of the same range leaves it to finish. It goes after
 * `LEAVE_LIMIT` at most, so a broken animation or a promise that never settles can't keep it.
 *
 * Only an element a region removes is asked; an element inside it leaves with it. A page that never
 * sets `leave` pays one flag check per removal.
 */
import { getActiveEnvironment } from './kernel';

/** What `leave` takes: a class name, or a function of the element. */
export type LeaveValue = string | ((element: Element) => unknown);

/** The longest an element stays to leave, in ms. */
export const LEAVE_LIMIT = 5_000;

const leaves = new WeakMap<Element, LeaveValue>();
const leaving = new WeakSet<Node>();
/** What runs once an element that stays to leave has left (`whenLeft`). */
const afterLeaving = new WeakMap<Node, (() => void)[]>();
/** No element has had `leave`: every removal is immediate, without a lookup. */
let anyLeave = false;

/** The compiler's write for `leave={value}` (`core/emit/sites.ts`), and for a spread's `leave`. */
export function setLeave(element: Element, value: unknown): void {
  if (value === null || value === undefined || value === false || value === '') {
    leaves.delete(element);
    return;
  }
  if (typeof value !== 'string' && typeof value !== 'function') {
    throw new TypeError(
      `auwla: \`leave\` takes a class name or a function, like leave="closing" or `
      + `leave={(element) => element.animate({ opacity: [1, 0] }, 200).finished}, but <${element.localName}> got ${describe(value)}.`,
    );
  }
  leaves.set(element, value as LeaveValue);
  anyLeave = true;
}

function describe(value: unknown): string {
  if (Array.isArray(value)) return 'an array';
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}

/** Whether the node was removed by its region and stays only to finish leaving. */
export function isLeaving(node: Node): boolean {
  return anyLeave && leaving.has(node);
}

/**
 * The node after `node`, past any that are leaving: a list checking whether a row is already in
 * place looks past a removed row that stays to finish its exit.
 */
export function nextStaying(node: Node): Node | null {
  let next = node.nextSibling;
  if (!anyLeave) return next;
  while (next !== null && leaving.has(next)) next = next.nextSibling;
  return next;
}

/** Whether any element has had `leave`; until then every removal is immediate. */
export function leaveInUse(): boolean {
  return anyLeave;
}

/** Whether the node would stay to leave: a list holding one can't clear its parent in one call. */
export function staysToLeave(node: Node): boolean {
  return anyLeave && (leaving.has(node) || (node.nodeType === 1 && leaves.has(node as Element)));
}

/**
 * Nodes a region is about to remove whole, while it disposes what they hold (`disposeBeforeRemoving`).
 * A region inside one of them does not take its own nodes out first: they leave with the node that
 * holds them, as an element inside a removed one does above. A list of a thousand rows whose
 * branch goes away was cleared row by row, then the branch removed again (`navigate` in the
 * application benchmark).
 *
 * Until its region has disposed everything and removed its nodes, a nested removal waits
 * (`removeUnlessEnclosed`): any code that runs meanwhile can move a list, a row or a root out of
 * what is being removed (a cleanup, a later sibling's, a custom element's `disconnectedCallback`;
 * reviews of `a12c9402`, `4027dee3` and `1868042f`). Then a waiting removal is dropped only when
 * its node is inside a root that left: detached now. Inside a root that stays to leave, it is
 * decided again once that root has left (`whenLeft`). Anywhere else it runs, and since running it
 * can move a list another removal left behind, those are looked at again until none runs.
 */
interface Waiting {
  readonly probe: Node;
  readonly remove: () => void;
}
interface Removing {
  readonly roots: readonly Node[];
  /** The parent each root had when its region began disposing it. */
  readonly parents: readonly (Node | null)[];
  /** `roots` by node, made at the first lookup: a frame no nested region asks about makes none. */
  index: Map<Node, number> | null;
  readonly waiting: Waiting[];
}
const removing: Removing[] = [];

function rootIndex(frame: Removing, node: Node): number {
  if (frame.index === null) {
    frame.index = new Map();
    for (let index = 0; index < frame.roots.length; index++) frame.index.set(frame.roots[index]!, index);
  }
  return frame.index.get(node) ?? -1;
}

/**
 * Dispose what `roots` hold (`dispose`), remove them (`remove`, when the region removes them now),
 * then decide each removal that waited meanwhile. An error does not stop the rest: every removal is
 * decided, and the first error thrown is the cleanup's own when it threw.
 */
export function disposeBeforeRemoving(roots: readonly Node[], dispose: () => void, remove?: () => void): void {
  const errors: unknown[] = [];
  if (roots.length === 0) {
    try { dispose(); } catch (error) { errors.push(error); }
    try { remove?.(); } catch (error) { errors.push(error); }
    rethrow(errors);
    return;
  }
  const frame: Removing = { roots, parents: roots.map((root) => root.parentNode), index: null, waiting: [] };
  removing.push(frame);
  try {
    dispose();
  } catch (error) {
    errors.push(error);
  } finally {
    removing.pop();
  }
  try { remove?.(); } catch (error) { errors.push(error); }
  const outer = removing.length === 0 ? null : removing[removing.length - 1]!;
  let pending = frame.waiting;
  while (pending.length > 0) {
    const left: Waiting[] = [];
    let ran = false;
    for (const entry of pending) {
      try {
        // Still inside an enclosing region's node that has not left: that region decides.
        if (outer !== null && insideInPlace(entry.probe, removing)) {
          outer.waiting.push(entry);
          continue;
        }
        const root = enclosingRoot(entry.probe, frame);
        if (root !== null && root.parentNode === null) {
          left.push(entry);
        } else if (root !== null && isLeaving(root)) {
          whenLeft(root, () => decideAfterLeaving(entry, root));
        } else {
          ran = true;
          entry.remove();
        }
      } catch (error) {
        errors.push(error);
      }
    }
    // A removal that ran can have moved a list one of these left behind.
    pending = ran ? left : [];
  }
  rethrow(errors);
}

function rethrow(errors: readonly unknown[]): void {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, '[auwla] removal failed');
}

/** The root of `frame` that holds `node`, the nearest one. */
function enclosingRoot(node: Node, frame: Removing): Node | null {
  for (let current: Node | null = node; current !== null; current = current.parentNode) {
    if (rootIndex(frame, current) !== -1) return current;
  }
  return null;
}

/** A removal that waited inside a root staying to leave: dropped if it left with that root. */
function decideAfterLeaving(entry: Waiting, root: Node): void {
  for (let current: Node | null = entry.probe; current !== null; current = current.parentNode) {
    if (current === root) {
      if (root.parentNode === null) return;
      break;
    }
  }
  entry.remove();
}

/** Whether `node` is inside a root of `frames` that still has the parent it had. */
function insideInPlace(node: Node, frames: readonly Removing[]): boolean {
  for (let current: Node | null = node; current !== null; current = current.parentNode) {
    for (const frame of frames) {
      const index = rootIndex(frame, current);
      if (index !== -1 && current.parentNode === frame.parents[index]) return true;
    }
  }
  return false;
}

/** Whether `node` is now inside a node a region is disposing in order to remove it. */
export function removedWithEnclosing(node: Node): boolean {
  return removing.length > 0 && insideInPlace(node, removing);
}

/**
 * Run `remove`, which takes a region's nodes out, unless `probe` is inside a node a region is
 * disposing in order to remove it: then `remove` waits until that region has disposed everything
 * and removed its nodes, and runs only if `probe` did not leave with them (`disposeBeforeRemoving`).
 */
export function removeUnlessEnclosed(probe: Node, remove: () => void): void {
  if (!removedWithEnclosing(probe)) {
    remove();
    return;
  }
  removing[removing.length - 1]!.waiting.push({ probe, remove });
}

/** Run `run` once `node` has left, when it stays to leave; otherwise now. */
function whenLeft(node: Node, run: () => void): void {
  if (!(anyLeave && leaving.has(node))) {
    run();
    return;
  }
  let waiting = afterLeaving.get(node);
  if (waiting === undefined) afterLeaving.set(node, waiting = []);
  waiting.push(run);
}

/** Remove `node` from `parent`, or, when it has `leave`, once it has left. */
export function removeNode(parent: Node, node: Node): void {
  if (anyLeave && node.nodeType === 1) {
    if (leaving.has(node)) return;
    const value = leaves.get(node as Element);
    if (value !== undefined && animates(node as Element)) {
      start(parent, node as Element, value);
      return;
    }
  }
  parent.removeChild(node);
}

/** On a page in a browser, attached: a server render or a detached element has nothing to show. */
function animates(element: Element): boolean {
  const mode = getActiveEnvironment().mode;
  return (mode === 'client-create' || mode === 'hydrate') && element.isConnected;
}

function start(parent: Node, element: Element, value: LeaveValue): void {
  leaving.add(element);
  const html = element as Element & { inert?: boolean };
  if ('inert' in html) html.inert = true;

  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finish = () => {
    if (done) return;
    done = true;
    if (timer !== undefined) clearTimeout(timer);
    leaving.delete(element);
    // Moved elsewhere meanwhile, by the author: it isn't the region's to remove any more.
    if (element.parentNode === parent) parent.removeChild(element);
    const waiting = afterLeaving.get(element);
    afterLeaving.delete(element);
    for (const run of waiting ?? []) {
      // Settling a promise: an error here would be unhandled, and stop the rest.
      try { run(); } catch (error) { console.error(error); }
    }
  };
  timer = setTimeout(finish, LEAVE_LIMIT);

  const failed = (error: unknown) => {
    finish();
    // The shape of every compiler message (`compiler/src/core/diagnostics.ts`).
    console.error(
      `auwla: The \`leave\` of this <${element.tagName.toLowerCase()}> failed, so it was removed without its exit\n\n`
        + 'Why: Its `leave` class or function threw or was rejected, and an element that is going away can\'t wait for it.\n'
        + 'Fix: Check the error below. A `leave` function returns a promise that settles when the exit is done.\n\n'
        + '[AW-W003] docs-next/reference/errors.md#aw-w003',
      element,
      error,
    );
  };
  // A throw here would stop the region removing the rest of its range.
  try {
    const exit = typeof value === 'string' ? classExit(element, value) : Promise.resolve(value(element));
    exit.then(finish, failed);
  } catch (error) {
    failed(error);
  }
}

/**
 * Add the classes, then wait for the animations they started: those running before are left out,
 * so a looping spinner inside doesn't hold the element, and so are endless ones. Reading the
 * animations applies the new class first, which starts its transitions.
 */
function classExit(element: Element, classes: string): Promise<unknown> {
  const owner = element as Element & { getAnimations?: (options?: { subtree?: boolean }) => Animation[] };
  const names = classes.split(/\s+/).filter(Boolean);
  if (typeof owner.getAnimations !== 'function') {
    element.classList.add(...names);
    return Promise.resolve();
  }
  const before = new Set(owner.getAnimations({ subtree: true }));
  element.classList.add(...names);
  const started = owner.getAnimations({ subtree: true }).filter((animation) => {
    if (before.has(animation)) return false;
    const end = animation.effect?.getComputedTiming().endTime;
    return end === undefined || Number.isFinite(Number(end));
  });
  // A cancelled animation rejects `finished`; the element still goes.
  return Promise.all(started.map((animation) => animation.finished.catch(() => undefined)));
}
