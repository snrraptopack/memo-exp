/**
 * Objects that are never an application's data, so a mutation walk (`mutation.ts`) does not look
 * inside them: the platform's DOM objects (a node, a document, a window, an element's `style`) and the framework's own
 * handles, such as an application runtime (`kernel.ts`). Their fields are implementation state: a
 * DOM shim's listener lists, a runtime's caches. Walking them made a call such as
 * `document.addEventListener(...)` in an effect look like an edit of `document`, and a call on an
 * object holding a runtime look like an edit of it on every run (its weak maps cannot be compared),
 * so an effect reading that object ran again forever (the devtools, 2026-12-06).
 */
const marked = new WeakSet<object>();

/** Prototype marker for framework handles so hot constructors avoid per-instance WeakSet writes. */
export const HANDLE: unique symbol = Symbol.for('auwla.handle') as never;

/**
 * Mark one of the framework's own objects as a handle. So is what a native page has in place of a browser's object, such as
 * the context of a `<canvas>`: a browser shows none of what is in it, and here it would be all that was drawn.
 */
export function markHandle<T extends object>(value: T): T {
  marked.add(value);
  return value;
}

/**
 * The classes of the page's own objects: nodes and windows, and what an element keeps its styles and its `data-` attributes
 * in. A store in one of those two (`element.style.touchAction = 'pan-y'`) says nothing of the app's data. It was taken for
 * an edit of any object, and looked for in all of the data: in a list whose rows each set one, every new row walked what
 * all the others show (2026-12-30).
 */
interface PageClasses {
  readonly EventTarget?: abstract new () => object;
  readonly CSSStyleDeclaration?: abstract new () => object;
  readonly DOMStringMap?: abstract new () => object;
}

/**
 * `isHandle` for a walk that asks it of each object it comes to (`mutation-clock.ts`): most are plain objects and lists, and
 * the page's own objects are neither. A native page's `<canvas>` holds its listeners and its drawing context in fields, and
 * through those a walk came to the camera and the scene that a view edits at each picture: the canvas counted as edited, and
 * the effect that opened the view opened it again, for ever (2026-12-31).
 */
export function endsWalk(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === Array.prototype ? marked.has(value) : isHandle(value);
}

export function isHandle(value: object): boolean {
  if (marked.has(value)) return true;
  // Read each time: a test installs a document after this module loads.
  const { EventTarget: target, CSSStyleDeclaration: styles, DOMStringMap: fields } = globalThis as PageClasses;
  if (typeof target === 'function' && value instanceof target) return true;
  if (typeof styles === 'function' && value instanceof styles) return true;
  if (typeof fields === 'function' && value instanceof fields) return true;
  // A DOM from another realm or a shim (happy-dom's own window in tests): a node or a window.
  try {
    const candidate = value as { [HANDLE]?: boolean; nodeType?: unknown; nodeName?: unknown; window?: unknown; addEventListener?: unknown };
    if (candidate[HANDLE] === true) return true;
    if (typeof candidate.addEventListener !== 'function') return false;
    return (typeof candidate.nodeType === 'number' && typeof candidate.nodeName === 'string') || candidate.window === value;
  } catch {
    return false;
  }
}
