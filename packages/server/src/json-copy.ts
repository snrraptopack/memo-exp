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
  switch (typeof value) {
    case 'string': case 'boolean': return value;
    // Neither `-0` nor a number that isn't finite is JSON.
    case 'number': return Number.isFinite(value) ? value + 0 : null;
    case 'object': return value === null ? null : copyOfObject(value, key, depth);
    case 'bigint': return throughText(value, key);
    default: return ABSENT;
  }
}

function copyOfObject(value: object, key: string | number, depth: number): unknown {
  const prototype: unknown = Object.getPrototypeOf(value);
  const list = Array.isArray(value);
  // A date, a class of the app's, a `Map`: JSON knows what it is written as.
  if (prototype !== (list ? Array.prototype : Object.prototype) || depth === DEEPEST
    || (value as { toJSON?: unknown }).toJSON !== undefined) return throughText(value, key);

  if (list) {
    const items = value as readonly unknown[];
    const copy: unknown[] = [];
    for (let index = 0; index < items.length; index++) {
      const item = copyOf(items[index], index, depth + 1);
      copy.push(item === ABSENT ? null : item);
    }
    return copy;
  }

  const copy: Record<string, unknown> = {};
  for (const name of Object.keys(value)) {
    const field = copyOf((value as Record<string, unknown>)[name], name, depth + 1);
    if (field === ABSENT) continue;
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
