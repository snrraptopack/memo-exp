/**
 * Where JSON would lose part of a value without saying so: a `Map` or a `Set` becomes `{}`, a file
 * `{}`, a function or a symbol disappears, a class's getters are left behind. A `Date`, and anything
 * with `toJSON`, is fine: it says what it becomes. Used in development only (`serverFunctionValue`).
 */
export interface JsonLoss {
  /** Where, like `result.orders[2].tags`. */
  readonly path: string;
  /** What, like `a Set`. */
  readonly kind: string;
  /** What to send instead. */
  readonly instead: string;
}

const MAX_VISITS = 10_000;
const MAX_DEPTH = 32;

export interface JsonLossOptions {
  /** Allow `Blob` / `File` values (carried automatically via multipart on mutation server functions). */
  readonly allowFiles?: boolean;
}

export function jsonLoss(value: unknown, root = 'result', options?: JsonLossOptions): JsonLoss | undefined {
  let visits = 0;
  const seen = new Set<object>();
  const visit = (current: unknown, path: string, depth: number): JsonLoss | undefined => {
    if (++visits > MAX_VISITS || depth > MAX_DEPTH) return undefined;
    if (typeof current === 'function') return { path, kind: 'a function', instead: 'leave it out, or send what it computes' };
    if (typeof current === 'symbol') return { path, kind: 'a symbol', instead: 'a string' };
    if (current === null || typeof current !== 'object' || seen.has(current)) return undefined;
    seen.add(current);
    if (typeof (current as { toJSON?: unknown }).toJSON === 'function') return undefined;
    if (current instanceof Map) return { path, kind: 'a Map', instead: 'an object or an array of pairs (`Object.fromEntries(map)`)' };
    if (current instanceof Set) return { path, kind: 'a Set', instead: 'an array (`[...set]`)' };
    if (current instanceof WeakMap || current instanceof WeakSet) return { path, kind: 'a WeakMap or WeakSet', instead: 'an object or an array' };
    if (typeof Blob !== 'undefined' && current instanceof Blob) {
      return options?.allowFiles === true ? undefined : { path, kind: 'a file', instead: 'a link to it, or its text' };
    }
    if (Array.isArray(current)) {
      for (let index = 0; index < current.length; index++) {
        const found = visit(current[index], `${path}[${index}]`, depth + 1);
        if (found !== undefined) return found;
      }
      return undefined;
    }
    const prototype = Object.getPrototypeOf(current);
    if (prototype !== Object.prototype && prototype !== null && hasGetters(prototype)) {
      return { path, kind: `a ${prototype.constructor?.name ?? 'class'} whose getters JSON leaves out`, instead: 'a plain object with the fields the page needs' };
    }
    for (const key of Object.keys(current)) {
      const found = visit((current as Record<string, unknown>)[key], `${path}.${key}`, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return visit(value, root, 0);
}

function hasGetters(prototype: object): boolean {
  for (let level: object | null = prototype; level !== null && level !== Object.prototype; level = Object.getPrototypeOf(level)) {
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(level))) {
      if (descriptor.get !== undefined) return true;
    }
  }
  return false;
}
