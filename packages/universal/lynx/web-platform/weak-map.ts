/**
 * A `WeakMap` that lets go of its keys, for Lynx's main thread.
 *
 * On the web an entry is there no longer than its key, whatever the value holds. PrimJS, Lynx's engine, counts who holds an
 * object, and takes the map for one who holds the value. So a value that leads back to its key keeps it, and all that the key
 * holds, for as long as the map lives: `cleanups.set(element, () => element.remove())` in a module's own map, and the element
 * was never freed. Auwla's runtime has such maps, as do many packages, and each page that a person left stayed in memory: with
 * a 3D view on it, the phone soon ran out (2026-12-31).
 *
 * So the key itself holds the value here, in a private field, where nobody sees it: not a loop over the object's own fields,
 * nor a `Proxy`, and a frozen object takes one too. What the engine's collector then finds is a circle of plain objects, which
 * it does free.
 *
 * **Only a map made before the app is on the page is one of these**, as those of modules are: it lives as long as the page, so
 * what it holds for a key goes with the key and not before. One made later may go before its keys do, as the maps of a 3D
 * renderer before the shapes that the next one draws too. It is the engine's own, which ends with all it has: a circle through a
 * map that nobody holds is no trouble.
 */
const EngineMap = WeakMap;

/** In the engine's map for a key that holds its value itself. */
const WITH_KEY = {};

/** A symbol can be a key too. It takes no field, so the engine's map keeps its value. */
interface Field {
  new (key: WeakKey, value: unknown): object;
  read(key: WeakKey): unknown;
  write(key: WeakKey, value: unknown): void;
}

/** What a class extends to put its fields on the object that it is given, in place of a new one. */
const Given = function Given(key: object): object {
  return key;
} as unknown as new (key: object) => object;

/** A private field that no other has, for one map. */
function newField(): Field {
  return class Holder extends Given {
    #value: unknown;

    constructor(key: object, value: unknown) {
      super(key);
      this.#value = value;
    }

    static read(key: Holder): unknown {
      return key.#value;
    }

    static write(key: Holder, value: unknown): void {
      key.#value = value;
    }
  } as unknown as Field;
}

function holdsNothing(value: unknown): boolean {
  return value === null || (typeof value !== 'object' && typeof value !== 'function');
}

let isOnPage = false;

/** The app comes on the page: a map from now on may go before its keys do. */
export function pageBegins(): void {
  isOnPage = true;
}

/**
 * What `create` gives lives as long as the page does, though it is only made now: Auwla makes the maps of an application as
 * they are needed (`makeStoresWith`, `runtime/src/kernel.ts`).
 */
export function madeForPage<T>(create: () => T): T {
  const wasOnPage = isOnPage;
  isOnPage = false;
  try {
    return create();
  } finally {
    isOnPage = wasOnPage;
  }
}

export class PageWeakMap<Key extends WeakKey, Value> {
  readonly #engine: WeakMap<WeakKey, unknown> = new EngineMap();
  #field: Field | undefined;
  /** The keys that have the field, also those that are not in the map any more. */
  #marked: WeakSet<WeakKey> | undefined;

  constructor(entries?: Iterable<readonly [Key, Value]> | null) {
    if (isOnPage) {
      return new EngineMap(entries as Iterable<readonly [WeakKey, Value]>) as unknown as this;
    }
    for (const [key, value] of entries ?? []) {
      this.set(key, value);
    }
  }

  get(key: Key): Value | undefined {
    const value = this.#engine.get(key);
    return (value === WITH_KEY ? this.#field!.read(key) : value) as Value | undefined;
  }

  has(key: Key): boolean {
    return this.#engine.has(key);
  }

  set(key: Key, value: Value): this {
    const isWithKey = this.#field !== undefined && this.#engine.get(key) === WITH_KEY;
    if (holdsNothing(value)) {
      this.#engine.set(key, value);
      if (isWithKey) {
        this.#field!.write(key, undefined);
      }
      return this;
    }
    if (isWithKey) {
      this.#field!.write(key, value);
      return this;
    }

    // First: it refuses what cannot be a key.
    this.#engine.set(key, WITH_KEY);
    const Field = this.#field ??= newField();
    const marked = this.#marked ??= new WeakSet();
    if (marked.has(key)) {
      Field.write(key, value);
    } else if (new Field(key, value) === key) {
      marked.add(key);
    } else {
      // Lynx's own name for an element is no object to a class, which then makes a new one.
      this.#engine.set(key, value);
    }
    return this;
  }

  delete(key: Key): boolean {
    if (this.#field !== undefined && this.#engine.get(key) === WITH_KEY) {
      this.#field.write(key, undefined);
    }
    return this.#engine.delete(key);
  }

  get [Symbol.toStringTag](): string {
    return 'WeakMap';
  }

  /** The engine's own are of this class too, for an app that asks. */
  static [Symbol.hasInstance](value: unknown): boolean {
    return value instanceof EngineMap || (typeof value === 'object' && value !== null && PageWeakMap.prototype.isPrototypeOf(value));
  }
}

/** Have every module from here on make its maps with this one. */
export function installWeakMap(): void {
  Object.defineProperty(globalThis, 'WeakMap', { configurable: true, writable: true, value: PageWeakMap });
}
