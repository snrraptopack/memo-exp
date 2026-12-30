/**
 * `structuredClone`: a deep copy of a value, as a browser makes when it passes data between
 * windows and workers. Auwla copies live data's last known value with it (`@auwla/data`,
 * `live-baseline.ts`), and a page's server inputs (`@auwla/runtime`, `page-content.ts`).
 *
 * The copy follows the HTML standard's structured clone: the same kinds of value can be copied,
 * a value reached twice is copied once (so cycles survive), and a function, a symbol or any other
 * value that cannot be copied throws a `DataCloneError`. Of the platform objects a browser can
 * copy, only those a native page has are copied: `Blob` and `File` (`blob.ts`).
 *
 * Written here rather than taken from core-js: core-js's copy brings in a large part of core-js
 * with it, more than 50 kB, for the plain data Auwla copies.
 *
 * https://html.spec.whatwg.org/multipage/structured-data.html#structured-cloning
 */
import { Blob, File } from './blob';

/** The error types a copy keeps; any other error is copied as a plain `Error`. */
const ERROR_TYPES: Record<string, ErrorConstructor> = {
  Error,
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
};

export function structuredClone<T>(value: T, options: { readonly transfer?: readonly unknown[] } = {}): T {
  if (options.transfer !== undefined && options.transfer.length > 0) {
    throw new DOMException('A native page cannot transfer buffers; structuredClone copies them instead.', 'DataCloneError');
  }

  return copy(value, new Map()) as T;
}

/** A copy of `value`. `copies` holds each object copied so far, so it is copied only once. */
function copy(value: unknown, copies: Map<object, unknown>): unknown {
  if (typeof value === 'function' || typeof value === 'symbol') {
    throw cannotCopy(value);
  }
  if (typeof value !== 'object' || value === null) {
    // Strings, numbers, booleans, bigints, undefined and null are copied as they are.
    return value;
  }

  const seen = copies.get(value);
  if (seen !== undefined) {
    return seen;
  }

  // The kinds with no properties of their own to copy.
  if (value instanceof Date) {
    return remember(copies, value, new Date(value.getTime()));
  }
  if (value instanceof RegExp) {
    return remember(copies, value, new RegExp(value.source, value.flags));
  }
  if (value instanceof Boolean || value instanceof Number || value instanceof String) {
    return remember(copies, value, Object(value.valueOf()));
  }
  if (Object.prototype.toString.call(value) === '[object BigInt]') {
    return remember(copies, value, Object((value as { valueOf(): bigint }).valueOf()));
  }
  if (value instanceof ArrayBuffer) {
    return remember(copies, value, value.slice(0));
  }
  if (ArrayBuffer.isView(value)) {
    // A view is copied with its buffer, which other views may share.
    const buffer = copy(value.buffer, copies) as ArrayBuffer;
    const View = value.constructor as new (buffer: ArrayBuffer, offset: number, length: number) => ArrayBufferView;
    const length = value instanceof DataView ? value.byteLength : (value as unknown as { length: number }).length;
    return remember(copies, value, new View(buffer, value.byteOffset, length));
  }
  if (value instanceof File) {
    return remember(copies, value, new File([value], value.name, { type: value.type, lastModified: value.lastModified }));
  }
  if (value instanceof Blob) {
    return remember(copies, value, new Blob([value], { type: value.type }));
  }
  if (value instanceof Error) {
    const Type = ERROR_TYPES[value.name] ?? Error;
    const error = remember(copies, value, new Type(value.message));
    if (value.stack !== undefined) {
      error.stack = value.stack;
    }
    if ('cause' in value) {
      (error as { cause?: unknown }).cause = copy(value.cause, copies);
    }
    return error;
  }

  // The kinds holding other values, which are copied in turn.
  if (value instanceof Map) {
    const map = remember(copies, value, new Map());
    for (const [key, entry] of value) {
      map.set(copy(key, copies), copy(entry, copies));
    }
    return map;
  }
  if (value instanceof Set) {
    const set = remember(copies, value, new Set());
    for (const entry of value) {
      set.add(copy(entry, copies));
    }
    return set;
  }
  if (Array.isArray(value)) {
    const array = remember(copies, value, new Array<unknown>(value.length));
    for (const key of Object.keys(value)) {
      array[key as unknown as number] = copy(value[key as unknown as number], copies);
    }
    return array;
  }

  // Any other object that is not a platform object is copied as a plain object, with its own
  // enumerable properties. A class instance loses its class, as in a browser.
  if (isPlatformObject(value)) {
    throw cannotCopy(value);
  }
  const object = remember(copies, value, {} as Record<string, unknown>);
  for (const key of Object.keys(value)) {
    object[key] = copy((value as Record<string, unknown>)[key], copies);
  }
  return object;
}

/** Note `copied` as the copy of `original`, before copying what it holds, and return it. */
function remember<T>(copies: Map<object, unknown>, original: object, copied: T): T {
  copies.set(original, copied);
  return copied;
}

/**
 * Whether `value` is one of the platform's objects a copy cannot be made of, such as a promise,
 * a weak map or an element: anything whose `toString` tag is not a plain object's.
 */
function isPlatformObject(value: object): boolean {
  const tag = Object.prototype.toString.call(value);
  return tag !== '[object Object]' && tag !== '[object Arguments]';
}

function cannotCopy(value: unknown): DOMException {
  const name = typeof value === 'function' ? 'a function' : typeof value === 'symbol' ? 'a symbol' : Object.prototype.toString.call(value);
  return new DOMException(`${name} could not be cloned.`, 'DataCloneError');
}
