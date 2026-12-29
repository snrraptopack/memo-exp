/**
 * What a server function answers the page that called it in the same process (`createServerFetch`).
 * The page gets what a browser would: the value as JSON carries it, and none of the function's own
 * objects. Made into a text and read back, that costs more than most of the functions; here the value
 * is copied, and the text is only made for the page's payload (`data/src/serialization.ts`).
 */

/** A value JSON leaves out: `undefined`, a function, a symbol. */
const ABSENT = Symbol('absent');
/** Deeper than this it may hold itself, which JSON says. */
const DEEPEST = 100;

/** `JSON.parse(JSON.stringify(value))`, or `undefined` for a value JSON has nothing for. */
export function jsonCopy(value: unknown): unknown {
  const copy = copyOf(value, '', 0);
  return copy === ABSENT ? undefined : copy;
}

function copyOf(value: unknown, key: string | number, depth: number): unknown {
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  // Neither `-0` nor a number that isn't finite is JSON.
  if (typeof value === 'number') return Number.isFinite(value) ? value + 0 : null;
  if (value === null) return null;
  if (typeof value === 'object') return copyOfObject(value, key, depth);
  if (typeof value === 'bigint') return throughText(value, key);
  return ABSENT;
}

function copyOfObject(value: object, key: string | number, depth: number): unknown {
  if (Array.isArray(value)) {
    // A subclass of Array, too deep, or custom toJSON: let JSON handle it.
    if (Object.getPrototypeOf(value) !== Array.prototype || depth === DEEPEST
      || (value as { toJSON?: unknown }).toJSON !== undefined) return throughText(value, key);
    const len = value.length;
    const copy = new Array<unknown>(len);
    for (let index = 0; index < len; index++) {
      const raw = value[index];
      if (typeof raw === 'string' || typeof raw === 'boolean') copy[index] = raw;
      else if (typeof raw === 'number') copy[index] = Number.isFinite(raw) ? raw + 0 : null;
      else if (raw === null) copy[index] = null;
      else {
        const item = copyOf(raw, index, depth + 1);
        copy[index] = item === ABSENT ? null : item;
      }
    }
    return copy;
  }

  // A date, a class of the app's, a `Map`, null-prototype, or custom `toJSON`: JSON knows what it is written as.
  if (Object.getPrototypeOf(value) !== Object.prototype || depth === DEEPEST
    || (value as { toJSON?: unknown }).toJSON !== undefined) return throughText(value, key);

  const keys = Object.keys(value);
  const copy: Record<string, unknown> = {};
  for (let index = 0; index < keys.length; index++) {
    const name = keys[index]!;
    const raw = (value as Record<string, unknown>)[name];
    let field: unknown;
    if (typeof raw === 'string' || typeof raw === 'boolean') field = raw;
    else if (typeof raw === 'number') field = Number.isFinite(raw) ? raw + 0 : null;
    else if (raw === null) field = null;
    else {
      field = copyOf(raw, name, depth + 1);
      if (field === ABSENT) continue;
    }
    // Assigned, it would set what the copy inherits from.
    if (name === '__proto__') Object.defineProperty(copy, name, { value: field, enumerable: true, configurable: true, writable: true });
    else copy[name] = field;
  }
  return copy;
}

/** `key`: a `toJSON` is told where its object is. */
function throughText(value: unknown, key: string | number): unknown {
  const read = JSON.parse(JSON.stringify({ [key]: value })) as Record<string | number, unknown>;
  return Object.hasOwn(read, key) ? read[key] : ABSENT;
}
