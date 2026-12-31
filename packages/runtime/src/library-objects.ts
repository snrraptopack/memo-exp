/**
 * The objects that a library made, such as a 3D scene, a map or an editor: which of them are compared around a call of
 * foreign code, and how far (`wiki/compiler/handlers.md`, "Large library objects").
 *
 * A file of its own, which `mutation.ts` sets up at the first call that compiled code knows to be foreign (`useLibrary`): an
 * app without such a call does not download it.
 */
import { askReaders, isObject, leaveOut } from './mutation-clock';

/** Called once per object found. Returning false skips what the object holds. */
type Visit = (object: object) => boolean | void;

/** What this file needs of `mutation.ts`. */
export interface Registry {
  /** Walk the data that `value` reaches. */
  readonly reachable: (value: unknown, visit: Visit) => void;
  /** Whether a snapshot of `object` is kept, which is compared at each boundary. */
  readonly isWatched: (object: object) => boolean;
  readonly watch: (object: object) => void;
  readonly unwatch: (object: object) => void;
  /** `watch`, or `hide` where a library made it. */
  readonly register: (object: object) => void;
  readonly makeTouchable: (object: object) => void;
  /** Objects and functions that came from foreign code. */
  readonly madeByForeign: WeakSet<object>;
  /** The object that a proxy of the program stands for. */
  readonly targetOf: (proxy: object) => object | undefined;
  readonly isHost: (object: object) => boolean;
  /** Run what reads data as a check does. */
  readonly whileComparing: (run: () => void) => void;
  /** The first object was hidden. */
  readonly hidFirst: () => void;
}

/**
 * How far an object of a library's own class is followed, with all that it holds. A 3D map reaches its tiles, their
 * vertices and its style: with all of that compared before and after each call, one call took seconds. So the nearest values
 * are followed, and the rest are not. A view that shows something of the object is not told by this: it reads it again after
 * each call (`noteShownChange`).
 */
interface Extent {
  readonly root: WeakRef<object>;
  /** How many values its registered objects hold: fields, entries, bytes. */
  values: number;
  /** It holds more than is followed. */
  cut: boolean;
}

/**
 * The most values followed in one library's object. All of them are compared around each call of the library: a press
 * on a map with 12 markers makes about 70 calls, and took 137 ms with 500 values, 215 with 1,000 and 290 with 2,000.
 */
const MOST_VALUES = 500;

/** A library's object still to be shown, and the room of the one that it was found in. */
interface ToShow {
  readonly object: object;
  readonly room: Extent | undefined;
}

export type LibraryObjects = ReturnType<typeof followLibraryObjects>;

export function followLibraryObjects(registry: Registry) {
  const { madeByForeign, reachable } = registry;

  /** The registered objects that are a library's instance, or were found inside one. */
  const extents = new WeakMap<object, Extent>();

  /**
   * The objects a library made that nobody goes by: no view shows them, and no effect, derivation or prop holds them. A
   * change in one can be seen by nobody, so there is nothing to compare: they have no snapshot, are in no check, and every
   * walk stops at them. A scene of three.js is dozens of objects, each small. All of them were compared before and after
   * each call, 3.3 million values for one frame, for a page that showed none (2026-12-31).
   *
   * An object leaves this set for good as something of the page goes by it (`show`), and is compared from then on. Whoever
   * goes by a value says so as it reads it (`noteReader`): a component's bindings and shared state that is read
   * (`mutation-roots.ts`), props, and the inputs of an effect.
   */
  const unseen = new WeakSet<object>();
  let anyUnseen = false;

  /** The program's own objects that the page goes by, looked through for what a library made. What is stored in one is, too. */
  const searched = new WeakSet<object>();

  /**
   * What a library's object, shown on the page, has room for: one `Extent` for all that was found through it, other objects
   * of the library too. The objects of a scene hold each other, and each had room of its own.
   */
  const rooms = new WeakMap<object, Extent>();

  /** What the page went by before it was known to be a library's: a view read a script's global before any check did. */
  let goneBy: object[] = [];

  /** `followInstance` and `search` look at what is not registered, or not gone by yet. */
  let following = false;

  /**
   * Whether nothing follows `value`, held by `container`: nobody goes by it, or it is in the part of a library's object that
   * is left out. What the program itself handed over is registered, and so never is.
   */
  function isBeyond(container: object, value: object): boolean {
    return !following && (unseen.has(value) || extents.get(container)?.cut === true && !registry.isWatched(value));
  }

  function isKnown(object: object): boolean {
    return registry.isWatched(object) || unseen.has(object);
  }

  /** Whether the page goes by `object`, so that what is put in it can be seen there. */
  function isShown(object: object): boolean {
    return searched.has(object) || madeByForeign.has(object) && registry.isWatched(object);
  }

  /** Nobody goes by `object`, which a library made, as far as is known. */
  function hide(object: object): void {
    if (!anyUnseen) {
      anyUnseen = true;
      leaveOut(isBeyond);
      askReaders(show, (value) => {
        if (!unseen.has(value)) return false;
        show(value);
        return true;
      }, (value) => isObject(value) && !Array.isArray(value) && madeByForeign.has(value));
      registry.hidFirst();
    }
    unseen.add(object);
    if (searched.delete(object)) goneBy.push(object);
  }

  function showGoneBy(): void {
    const shown = goneBy;
    goneBy = [];
    shown.forEach(show);
  }

  /**
   * The page goes by `value` from now on, and by all that it reaches: what a library made there is compared from here, the
   * nearest first, as far as there is room.
   */
  function show(value: unknown): void {
    if (!isObject(value) || isShown(value)) return;
    showAll((queue) => search(value, undefined, queue));
  }

  /** `object`, which the page goes by, may hold something new. */
  function showWithin(object: object): void {
    if (isShown(object)) showAll((queue) => searchWithin(object, queue));
  }

  function showAll(start: (queue: ToShow[]) => void): void {
    registry.whileComparing(() => {
      const outer = following;
      following = true;
      try {
        const queue: ToShow[] = [];
        start(queue);
        for (const { object, room } of queue) {
          if (!unseen.has(object) || !takeRoom(object, room)) continue;
          unseen.delete(object);
          registry.watch(object);
          // What the library put in it since it was made is known from here on, and nobody goes by that yet.
          registry.makeTouchable(object);
          searchWithin(object, queue);
        }
      } finally {
        following = outer;
      }
    });
  }

  /** Whether there is room for `object`, found in one that has `room`, or on its own. Only a library's instance needs any. */
  function takeRoom(object: object, room: Extent | undefined): boolean {
    if (!extents.has(object)) return true;
    const own = room ?? { root: new WeakRef(object), values: 0, cut: false };
    const size = sizeOf(object);
    if (room !== undefined && !hasRoom(own, size, rooms)) return false;
    own.values += size;
    rooms.set(object, own);
    return true;
  }

  /** Look through the program's data at `value` for what nobody went by until now. */
  function search(value: object, room: Extent | undefined, queue: ToShow[]): void {
    reachable(value, (object) => {
      if (unseen.has(object)) {
        queue.push({ object, room });
        return false;
      }
      if (isShown(object)) return false;
      // A proxy the program made runs its traps when it is looked at: what it stands for is looked at instead.
      const target = registry.targetOf(object);
      if (target === undefined && registry.isHost(object)) return false;
      searched.add(object);
      if (target !== undefined) search(target, room, queue);
      return target === undefined;
    });
  }

  function searchWithin(object: object, queue: ToShow[]): void {
    const room = rooms.get(object);
    const ofLibrary = madeByForeign.has(object);
    for (const held of heldBy(object)) {
      // Not registered, it is in the part of the library's object that is left out (`followInstance`).
      if (ofLibrary && !isKnown(held)) continue;
      search(held, room, queue);
    }
  }

  /**
   * `value` and what is near it, for a look that needs no reader: a call in a component's setup, which is made again if it
   * changed what it was made on. Of what a library made, as much as is followed of one object.
   */
  function near(value: object): Set<object> {
    const found = new Set<object>([value]);
    const ofLibrary = new Set<object>();
    let left = MOST_VALUES;
    for (const object of found) {
      if (madeByForeign.has(object)) ofLibrary.add(object);
      if (ofLibrary.has(object)) left -= sizeOf(object);
      for (const held of heldBy(object)) {
        if (madeByForeign.has(held) || ofLibrary.has(object) && !registry.isWatched(held)) {
          if (left <= 0) continue;
          ofLibrary.add(held);
        }
        found.add(held);
      }
    }
    return found;
  }

  /** The objects that `object` itself holds. */
  function heldBy(object: object): object[] {
    const held: object[] = [];
    const outer = following;
    following = true;
    reachable(object, (found) => {
      if (found === object) return true;
      held.push(found);
      return false;
    });
    following = outer;
    return held;
  }

  /**
   * Register what a library's instance holds, the nearest first, as far as there is room. Found in it
   * and not registered yet, an object is the library's: the program's own was registered as it was
   * handed over or stored.
   */
  function followInstance(instance: object): void {
    let extent = extents.get(instance);
    const queue = [instance];
    for (const object of queue) {
      const held = heldBy(object);
      if (extent === undefined) {
        // A marker that was put on a map is part of what the map holds, and gets no room of its own.
        extent = held.map((child) => extents.get(child)).find((other) => other?.cut)
          ?? { root: new WeakRef(instance), values: 0, cut: false };
        extents.set(instance, extent);
      }
      for (const child of held) {
        if (isKnown(child) || registry.targetOf(child) !== undefined) continue;
        try {
          madeByForeign.add(child);
          if (typeof child === 'function' || child instanceof WeakMap || child instanceof WeakSet || registry.isHost(child)) continue;
          const size = sizeOf(child);
          if (!hasRoom(extent, size, extents)) continue;
          registry.register(child);
          extent.values += size;
          extents.set(child, extent);
          queue.push(child);
        } catch {
          // A leaf, as in `reachable`: a proxy whose trap threw, or a table of Lynx's own, which no `WeakRef` takes.
        }
      }
    }
  }

  /**
   * Whether `size` more values can be followed. What was counted may be gone since, so before the
   * object is cut for the first time, what it holds now is counted again. `kind`: `extents`, or `rooms`.
   */
  function hasRoom(extent: Extent, size: number, kind: WeakMap<object, Extent>): boolean {
    if (extent.values + size <= MOST_VALUES) return true;
    if (extent.cut) return false;
    extent.values = valuesNow(extent, kind);
    if (extent.values + size <= MOST_VALUES / 2) return true;
    // From here on, each walk through data leaves out what is not registered of this object.
    extent.cut = true;
    return false;
  }

  function valuesNow(extent: Extent, kind: WeakMap<object, Extent>): number {
    const root = extent.root.deref();
    const found = new Set(root === undefined ? [] : [root]);
    let values = 0;
    for (const object of found) {
      values += sizeOf(object);
      for (const child of heldBy(object)) {
        if (kind.get(child) === extent) found.add(child);
      }
    }
    return values;
  }

  /**
   * A changed list in a library's object that grew past what is followed of it is followed no more. Says whether it is one.
   * The object that holds it counts as changed instead: nothing leads to the list any more.
   */
  function outgrew(object: object, changed: Set<object>): boolean {
    const extent = extents.get(object);
    const root = extent?.root.deref();
    if (extent === undefined || root === object || sizeOf(object) <= MOST_VALUES) return false;
    if (root !== undefined) changed.add(root);
    extent.cut = true;
    registry.unwatch(object);
    return true;
  }

  return {
    isBeyond, isShown, hide, show, showWithin, showGoneBy, near, isInstance, followInstance, outgrew,
    /** Whether it is a library's instance, or in one. */
    isFollowed: (object: object) => extents.has(object),
    /** Whether nobody goes by it. */
    isUnseen: (object: object) => unseen.has(object),
  };
}

/** An instance of a class, and not of one that the language has for data. */
function isInstance(object: object): boolean {
  if (typeof object === 'function' || Array.isArray(object) || object instanceof Map || object instanceof Set || object instanceof Date) return false;
  if (ArrayBuffer.isView(object) || object instanceof ArrayBuffer) return false;
  const proto: unknown = Object.getPrototypeOf(object);
  // Another window's plain object has another `Object.prototype`, which has none of its own either.
  return proto !== null && Object.getPrototypeOf(proto) !== null;
}

/** How many values a snapshot of `object` holds. One that cannot be read is a snapshot of itself alone (`snapshot`). */
function sizeOf(object: object): number {
  try {
    if (Array.isArray(object)) return object.length;
    if (object instanceof Map || object instanceof Set) return object.size;
    if (ArrayBuffer.isView(object) || object instanceof ArrayBuffer) return object.byteLength;
    return Reflect.ownKeys(object).length;
  } catch {
    return 1;
  }
}
