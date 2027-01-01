/**
 * The JavaScript built-ins of ES2021 to ES2024 that Lynx's main thread lacks.
 *
 * The main thread's engine has the language up to about ES2020, but not the built-in functions
 * added after it: `Array.prototype.at`, `Object.hasOwn`, `String.prototype.replaceAll`, `Error`'s
 * `cause` and others. Auwla's runtime and data layer use some of them (`at`, `hasOwn`,
 * `replaceAll`, `cause`), and an app's own code may use any.
 *
 * Each is written from its specification (https://tc39.es/ecma262/), and added only where the
 * engine has none, as the engine's own would be: a method that is not enumerable. They are
 * written here rather than taken from core-js, whose shared machinery comes to about 75 kB for
 * these few functions; core-js also repairs engines whose own versions are broken, which an
 * engine that lacks them has no use for.
 *
 * Probed on Lynxtron 0.0.34's main thread (wiki/native/lynx.md, "What the threads have"). Additions
 * from ES2025 on (iterator helpers, the new `Set` methods and others) are not here.
 */

/** Add `value` as `name` on `target`, as a built-in is: writable and configurable, not enumerable. */
function define(target: object, name: string, value: unknown): void {
  if (Object.prototype.hasOwnProperty.call(target, name)) return;
  Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false });
}

/** The spec's ToIntegerOrInfinity: a number with its fraction dropped, NaN as 0. */
function toIntegerOrInfinity(value: unknown): number {
  const number = Number(value);
  if (Number.isNaN(number) || number === 0) return 0;
  if (!Number.isFinite(number)) return number;
  return Math.trunc(number);
}

/** The spec's LengthOfArrayLike: an array-like's length, as a whole number from 0 to 2^53 − 1. */
function lengthOf(object: { length?: unknown }): number {
  const length = toIntegerOrInfinity(object.length);
  return length <= 0 ? 0 : Math.min(length, Number.MAX_SAFE_INTEGER);
}

/** `index` counted from the end when negative, as `at` and `with` count. */
function relativeIndex(index: unknown, length: number): number {
  const relative = toIntegerOrInfinity(index);
  return relative >= 0 ? relative : length + relative;
}

/** `this` as an object, as the spec's ToObject has it: `null` and `undefined` are refused. */
function toObject<T>(value: T, method: string): T & object {
  if (value === null || value === undefined) {
    throw new TypeError(`${method} called on null or undefined`);
  }
  return Object(value) as T & object;
}

function requireCallable(value: unknown, method: string): asserts value is (...args: never[]) => unknown {
  if (typeof value !== 'function') {
    throw new TypeError(`${method}: ${String(value)} is not a function`);
  }
}

// ---------------------------------------------------------------------------------------------
// Arrays (ES2022, ES2023)
// ---------------------------------------------------------------------------------------------

type ArrayLike = { length?: unknown; [index: number]: unknown };

function at(this: ArrayLike, index: unknown): unknown {
  const object = toObject(this, 'at');
  const length = lengthOf(object);
  const k = relativeIndex(index, length);
  return k < 0 || k >= length ? undefined : object[k];
}

function findLast(this: ArrayLike, predicate: (value: unknown, index: number, object: unknown) => unknown, thisArg?: unknown): unknown {
  const object = toObject(this, 'findLast');
  requireCallable(predicate, 'findLast');
  for (let k = lengthOf(object) - 1; k >= 0; k--) {
    const value = object[k];
    if (predicate.call(thisArg, value, k, object)) return value;
  }
  return undefined;
}

function findLastIndex(this: ArrayLike, predicate: (value: unknown, index: number, object: unknown) => unknown, thisArg?: unknown): number {
  const object = toObject(this, 'findLastIndex');
  requireCallable(predicate, 'findLastIndex');
  for (let k = lengthOf(object) - 1; k >= 0; k--) {
    if (predicate.call(thisArg, object[k], k, object)) return k;
  }
  return -1;
}

/** The array's items in a new array, holes read as `undefined`. */
function copyArray(object: ArrayLike, length: number): unknown[] {
  const copy = new Array<unknown>(length);
  for (let k = 0; k < length; k++) copy[k] = object[k];
  return copy;
}

function arrayToReversed(this: ArrayLike): unknown[] {
  const object = toObject(this, 'toReversed');
  const length = lengthOf(object);
  const copy = new Array<unknown>(length);
  for (let k = 0; k < length; k++) copy[k] = object[length - 1 - k];
  return copy;
}

function arrayToSorted(this: ArrayLike, compare?: (a: unknown, b: unknown) => number): unknown[] {
  if (compare !== undefined) requireCallable(compare, 'toSorted');
  const object = toObject(this, 'toSorted');
  return copyArray(object, lengthOf(object)).sort(compare);
}

function arrayToSpliced(this: ArrayLike, start?: unknown, skipCount?: unknown, ...items: unknown[]): unknown[] {
  const object = toObject(this, 'toSpliced');
  const length = lengthOf(object);
  const relativeStart = toIntegerOrInfinity(start);
  const actualStart = relativeStart < 0 ? Math.max(length + relativeStart, 0) : Math.min(relativeStart, length);

  // No start skips nothing; a start with no count skips to the end.
  let actualSkipCount: number;
  if (arguments.length === 0) {
    actualSkipCount = 0;
  } else if (arguments.length === 1) {
    actualSkipCount = length - actualStart;
  } else {
    actualSkipCount = Math.min(Math.max(toIntegerOrInfinity(skipCount), 0), length - actualStart);
  }

  const newLength = length + items.length - actualSkipCount;
  if (newLength > Number.MAX_SAFE_INTEGER) {
    throw new TypeError('toSpliced: the new array would be longer than an array can be');
  }

  const copy: unknown[] = [];
  for (let k = 0; k < actualStart; k++) copy.push(object[k]);
  copy.push(...items);
  for (let k = actualStart + actualSkipCount; k < length; k++) copy.push(object[k]);
  return copy;
}

function arrayWith(this: ArrayLike, index: unknown, value: unknown): unknown[] {
  const object = toObject(this, 'with');
  const length = lengthOf(object);
  const actualIndex = relativeIndex(index, length);
  if (actualIndex < 0 || actualIndex >= length) {
    throw new RangeError(`with: index ${String(index)} is out of range`);
  }
  const copy = copyArray(object, length);
  copy[actualIndex] = value;
  return copy;
}

// ---------------------------------------------------------------------------------------------
// Typed arrays (ES2022, ES2023)
// ---------------------------------------------------------------------------------------------

/** A typed array of any kind, as these methods see one. */
type AnyTypedArray = { readonly length: number; [index: number]: number | bigint; sort(compare?: (a: never, b: never) => number): unknown };
type TypedArrayConstructor = new (length: number) => AnyTypedArray;

/** `%TypedArray%`, the constructor every kind of typed array inherits from. */
const TypedArray = Object.getPrototypeOf(Int8Array) as { prototype: object };

/** Refuse anything that is not a typed array, as the typed array methods do. */
function requireTypedArray(value: unknown, method: string): asserts value is AnyTypedArray {
  if (!ArrayBuffer.isView(value) || value instanceof DataView) {
    throw new TypeError(`${method}: this is not a typed array`);
  }
}

/**
 * The kind of typed array `array` is (`Uint8Array`, `Float64Array` …), for a new one of the same
 * kind: the copying methods make one of the built-in kind, not of a subclass.
 */
function kindOf(array: AnyTypedArray): TypedArrayConstructor {
  let prototype = Object.getPrototypeOf(array) as object;
  while (Object.getPrototypeOf(prototype) !== TypedArray.prototype) {
    prototype = Object.getPrototypeOf(prototype) as object;
  }
  return (prototype as { constructor: TypedArrayConstructor }).constructor;
}

function typedAt(this: AnyTypedArray, index: unknown): unknown {
  requireTypedArray(this, 'at');
  const k = relativeIndex(index, this.length);
  return k < 0 || k >= this.length ? undefined : this[k];
}

function typedFindLast(this: AnyTypedArray, predicate: (value: unknown, index: number, array: unknown) => unknown, thisArg?: unknown): unknown {
  requireTypedArray(this, 'findLast');
  requireCallable(predicate, 'findLast');
  for (let k = this.length - 1; k >= 0; k--) {
    if (predicate.call(thisArg, this[k], k, this)) return this[k];
  }
  return undefined;
}

function typedFindLastIndex(this: AnyTypedArray, predicate: (value: unknown, index: number, array: unknown) => unknown, thisArg?: unknown): number {
  requireTypedArray(this, 'findLastIndex');
  requireCallable(predicate, 'findLastIndex');
  for (let k = this.length - 1; k >= 0; k--) {
    if (predicate.call(thisArg, this[k], k, this)) return k;
  }
  return -1;
}

function typedToReversed(this: AnyTypedArray): AnyTypedArray {
  requireTypedArray(this, 'toReversed');
  const copy = new (kindOf(this))(this.length);
  for (let k = 0; k < this.length; k++) copy[k] = this[this.length - 1 - k]!;
  return copy;
}

function typedToSorted(this: AnyTypedArray, compare?: (a: never, b: never) => number): AnyTypedArray {
  if (compare !== undefined) requireCallable(compare, 'toSorted');
  requireTypedArray(this, 'toSorted');
  const copy = new (kindOf(this))(this.length);
  for (let k = 0; k < this.length; k++) copy[k] = this[k]!;
  copy.sort(compare);
  return copy;
}

function typedWith(this: AnyTypedArray, index: unknown, value: unknown): AnyTypedArray {
  requireTypedArray(this, 'with');
  const length = this.length;
  const actualIndex = relativeIndex(index, length);
  // The value is converted first, as the spec has it, then the index is checked.
  const isBigInt = (typeof BigInt64Array !== 'undefined' && this instanceof BigInt64Array)
    || (typeof BigUint64Array !== 'undefined' && this instanceof BigUint64Array);
  const converted = isBigInt ? BigInt(value as bigint) : Number(value);
  if (actualIndex < 0 || actualIndex >= length) {
    throw new RangeError(`with: index ${String(index)} is out of range`);
  }
  const copy = new (kindOf(this))(length);
  for (let k = 0; k < length; k++) copy[k] = k === actualIndex ? converted : this[k]!;
  return copy;
}

// ---------------------------------------------------------------------------------------------
// Strings (ES2021, ES2022, ES2024)
// ---------------------------------------------------------------------------------------------

function stringAt(this: string, index: unknown): string | undefined {
  const text = String(toObject(this, 'at'));
  const k = relativeIndex(index, text.length);
  return k < 0 || k >= text.length ? undefined : text[k];
}

/**
 * The text that replaces a match, with `$$`, `$&`, `` $` `` and `$'` read as `replace` reads them
 * (the spec's GetSubstitution, for a string search, which has no groups).
 */
function substitution(matched: string, text: string, position: number, replacement: string): string {
  let out = '';
  for (let i = 0; i < replacement.length; i++) {
    const char = replacement[i]!;
    const next = replacement[i + 1];
    if (char !== '$' || next === undefined) {
      out += char;
    } else if (next === '$') {
      out += '$';
      i++;
    } else if (next === '&') {
      out += matched;
      i++;
    } else if (next === '`') {
      out += text.slice(0, position);
      i++;
    } else if (next === "'") {
      out += text.slice(position + matched.length);
      i++;
    } else {
      out += char;
    }
  }
  return out;
}

function replaceAll(this: string, search: unknown, replacement: unknown): string {
  const object = toObject(this, 'replaceAll');

  // A regular expression (or anything with its own Symbol.replace) replaces as it says, but only
  // when it is global: replaceAll with a non-global one is an error, not a single replacement.
  if (search !== null && search !== undefined) {
    if (search instanceof RegExp && !search.flags.includes('g')) {
      throw new TypeError('replaceAll must be called with a global RegExp');
    }
    const replacer = (search as { [Symbol.replace]?: unknown })[Symbol.replace];
    if (replacer !== undefined && replacer !== null) {
      return (replacer as (text: unknown, replacement: unknown) => string).call(search, object, replacement);
    }
  }

  const text = String(object);
  const searchText = String(search);
  const replaceWith = typeof replacement === 'function' ? replacement : String(replacement);

  // One text for another, as almost every call is: the engine does that itself, fifteen times as fast as the loop below.
  if (typeof replaceWith === 'string' && searchText !== '' && !replaceWith.includes('$')) {
    return text.split(searchText).join(replaceWith);
  }

  // Every place the search text is found, each after the last (an empty search matches between
  // every two code units, and at both ends).
  const positions: number[] = [];
  const step = Math.max(1, searchText.length);
  for (let position = text.indexOf(searchText, 0); position !== -1; position = text.indexOf(searchText, position + step)) {
    positions.push(position);
    if (position + step > text.length) break;
  }

  let out = '';
  let end = 0;
  for (const position of positions) {
    out += text.slice(end, position);
    out += typeof replaceWith === 'function'
      ? String((replaceWith as (...args: unknown[]) => unknown)(searchText, position, text))
      : substitution(searchText, text, position, replaceWith);
    end = position + searchText.length;
  }
  return out + text.slice(end);
}

/** Whether `text` has no lone surrogate (half of a pair with no other half). */
function isWellFormed(this: string): boolean {
  const text = String(toObject(this, 'isWellFormed'));
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++;
        continue;
      }
      return false;
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  }
  return true;
}

/** `text` with each lone surrogate as U+FFFD. */
function toWellFormed(this: string): string {
  const text = String(toObject(this, 'toWellFormed'));
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += text[i]! + text[i + 1]!;
        i++;
      } else {
        out += '\ufffd';
      }
    } else {
      out += unit >= 0xdc00 && unit <= 0xdfff ? '\ufffd' : text[i]!;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Objects, maps and promises (ES2022, ES2024)
// ---------------------------------------------------------------------------------------------

function hasOwn(object: unknown, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(toObject(object, 'Object.hasOwn'), key);
}

/** Each item with the key `callback` gives it, in order (the spec's GroupBy). */
function* keyed<T, K>(items: Iterable<T>, callback: (item: T, index: number) => K, method: string): Generator<[K, T]> {
  requireCallable(callback, method);
  let index = 0;
  for (const item of toObject(items, method)) {
    yield [callback(item, index++), item];
  }
}

function objectGroupBy<T>(items: Iterable<T>, callback: (item: T, index: number) => PropertyKey): Record<PropertyKey, T[]> {
  // A record with no prototype, so a group named "toString" is only a group.
  const groups = Object.create(null) as Record<PropertyKey, T[]>;
  for (const [key, item] of keyed(items, callback, 'Object.groupBy')) {
    const name = typeof key === 'symbol' ? key : String(key);
    (groups[name] ??= []).push(item);
  }
  return groups;
}

function mapGroupBy<T, K>(items: Iterable<T>, callback: (item: T, index: number) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const [key, item] of keyed(items, callback, 'Map.groupBy')) {
    // -0 and 0 are the same key, as a Map has them.
    const normalized = (Object.is(key, -0) ? 0 : key) as K;
    const group = groups.get(normalized);
    if (group === undefined) groups.set(normalized, [item]);
    else group.push(item);
  }
  return groups;
}

function withResolvers<T>(this: PromiseConstructor) {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new this<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

// ---------------------------------------------------------------------------------------------
// Errors' cause (ES2022)
// ---------------------------------------------------------------------------------------------

/** The error constructors that take `{ cause }`, and where their options argument is. */
const ERROR_TYPES: readonly [name: string, optionsArgument: number][] = [
  ['Error', 1],
  ['EvalError', 1],
  ['RangeError', 1],
  ['ReferenceError', 1],
  ['SyntaxError', 1],
  ['TypeError', 1],
  ['URIError', 1],
  ['AggregateError', 2],
];

/**
 * Give `new Error(message, { cause })` its `cause`, where the engine ignores it.
 *
 * Each error constructor is wrapped: the wrapper makes the error with the engine's own
 * constructor, then adds `cause` from the options, as the spec's InstallErrorCause does. The
 * wrapper shares the engine's prototype, so `instanceof` holds both ways, for errors the engine
 * throws and for classes that extend `Error`. This runs before any other code on the main thread
 * (`page.ts` imports the web platform first), so the app's and Auwla's error classes extend the
 * wrapper.
 */
function installErrorCause(): void {
  if ('cause' in new Error('', { cause: undefined } as ErrorOptions)) return;

  const scope = globalThis as unknown as Record<string, unknown>;
  const wrappers = new Map<string, unknown>();

  for (const [name, optionsArgument] of ERROR_TYPES) {
    const Original = scope[name] as (new (...args: unknown[]) => Error) | undefined;
    if (typeof Original !== 'function') continue;

    const Wrapper = function (this: unknown, ...args: unknown[]) {
      const error = Reflect.construct(Original, args, new.target ?? Wrapper) as Error;
      const options = args[optionsArgument];
      if (options !== null && typeof options === 'object' && 'cause' in options) {
        Object.defineProperty(error, 'cause', {
          value: (options as { cause: unknown }).cause,
          writable: true,
          configurable: true,
          enumerable: false,
        });
      }
      return error;
    } as unknown as new (...args: unknown[]) => Error;

    // The wrapper stands where the constructor stood: same prototype, name, length and statics
    // (`captureStackTrace`, `stackTraceLimit`, where the engine has them).
    for (const key of Reflect.ownKeys(Original)) {
      if (key === 'prototype') continue;
      const descriptor = Object.getOwnPropertyDescriptor(Original, key)!;
      Object.defineProperty(Wrapper, key, descriptor);
    }
    Object.defineProperty(Wrapper, 'prototype', { value: Original.prototype, writable: false });
    Object.defineProperty(Original.prototype, 'constructor', { value: Wrapper, writable: true, configurable: true, enumerable: false });
    Object.defineProperty(scope, name, { value: Wrapper, writable: true, configurable: true, enumerable: false });
    wrappers.set(name, Wrapper);
  }

  // `TypeError` and the rest inherit their statics from `Error`, as the engine's do.
  const ErrorWrapper = wrappers.get('Error');
  for (const [name, Wrapper] of wrappers) {
    if (name !== 'Error' && ErrorWrapper !== undefined) Object.setPrototypeOf(Wrapper as object, ErrorWrapper as object);
  }
}

// ---------------------------------------------------------------------------------------------
// Installing them
// ---------------------------------------------------------------------------------------------

/** Add each built-in the engine lacks. */
export function installLanguage(): void {
  define(Array.prototype, 'at', at);
  define(Array.prototype, 'findLast', findLast);
  define(Array.prototype, 'findLastIndex', findLastIndex);
  define(Array.prototype, 'toReversed', arrayToReversed);
  define(Array.prototype, 'toSorted', arrayToSorted);
  define(Array.prototype, 'toSpliced', arrayToSpliced);
  define(Array.prototype, 'with', arrayWith);

  define(TypedArray.prototype, 'at', typedAt);
  define(TypedArray.prototype, 'findLast', typedFindLast);
  define(TypedArray.prototype, 'findLastIndex', typedFindLastIndex);
  define(TypedArray.prototype, 'toReversed', typedToReversed);
  define(TypedArray.prototype, 'toSorted', typedToSorted);
  define(TypedArray.prototype, 'with', typedWith);

  define(String.prototype, 'at', stringAt);
  define(String.prototype, 'replaceAll', replaceAll);
  define(String.prototype, 'isWellFormed', isWellFormed);
  define(String.prototype, 'toWellFormed', toWellFormed);

  define(Object, 'hasOwn', hasOwn);
  define(Object, 'groupBy', objectGroupBy);
  define(Map, 'groupBy', mapGroupBy);
  define(Promise, 'withResolvers', withResolvers);

  installErrorCause();
}

/**
 * The functions themselves, for the tests, which run them where the engine has its own
 * (`tests/language.test.ts`).
 */
export const builtIns = {
  at,
  findLast,
  findLastIndex,
  arrayToReversed,
  arrayToSorted,
  arrayToSpliced,
  arrayWith,
  typedAt,
  typedFindLast,
  typedFindLastIndex,
  typedToReversed,
  typedToSorted,
  typedWith,
  stringAt,
  replaceAll,
  isWellFormed,
  toWellFormed,
  hasOwn,
  objectGroupBy,
  mapGroupBy,
  withResolvers,
  installErrorCause,
};
