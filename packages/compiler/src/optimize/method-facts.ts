/**
 * What a method name means, decided at compile time and never checked at
 * runtime. The user (2026-11-04): if the code says `items.slice(1)` then `slice`
 * is the array method; "that is the user bug" otherwise, not ours to guard.
 *
 * - `copy`: reads its receiver and returns a new value;
 * - `read`: reads its receiver and returns part of it, or a primitive;
 * - `edit`: changes its receiver, and only its receiver.
 *
 * A name that is not listed is unknown and keeps the general observation. A name
 * the module itself gives another meaning (`redefinedNames`) is unknown there too.
 */
import { walk } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../core/syntax';

export interface MethodFact {
  readonly kind: 'copy' | 'read' | 'edit';
  /** Position of the callback it calls, or -1. A callback must be inline to be judged. */
  readonly callback: number;
  /** Argument positions it converts to a number; an object there runs authored `valueOf`. */
  readonly converted: readonly number[];
  /** Its result is a number, string or boolean. */
  readonly primitive: boolean;
  /** Whether this is an Array.prototype method. */
  readonly array?: boolean;
  /** Max callback parameters before the array receiver argument is exposed (e.g. 2 for `map`, 3 for `reduce`). */
  readonly maxSafeParams?: number;
  /** Callback parameter index that receives an array element (0 for `map`, 1 for `reduce`). */
  readonly elementParam?: number;
  /** Whether the return value directly exposes array elements or a sub-array of them. */
  readonly exposesElement?: boolean;
  /** Whether calling this on a proven string/number primitive always produces a string. */
  readonly stringResult?: boolean;
  /** First argument position whose values become elements of the array (`concat`, `push`, `splice`, `with`, etc.). */
  readonly elementsFrom?: number;
  /** Whether a callback at `callback` compares two elements (`sort`, `toSorted`). */
  readonly compares?: boolean;
}

const NONE: readonly number[] = [];

interface ExtraFact {
  readonly array?: boolean;
  readonly maxSafeParams?: number;
  readonly elementParam?: number;
  readonly exposesElement?: boolean;
  readonly stringResult?: boolean;
  readonly elementsFrom?: number;
  readonly compares?: boolean;
}

const copy = (callback = -1, converted = NONE, extra?: ExtraFact): MethodFact => ({ kind: 'copy', callback, converted, primitive: false, ...extra });
const read = (callback = -1, converted = NONE, primitive = false, extra?: ExtraFact): MethodFact => ({ kind: 'read', callback, converted, primitive, ...extra });
const edit = (callback = -1, converted = NONE, extra?: ExtraFact): MethodFact => ({ kind: 'edit', callback, converted, primitive: false, array: true, ...extra });
const position = (callback = -1, extra?: ExtraFact) => read(callback, NONE, true, extra);

const ARR = { array: true } as const;
const ARR_EL = { array: true, exposesElement: true } as const;
const ARR_CB = { array: true, maxSafeParams: 2, elementParam: 0 } as const;
const ARR_CB_EL = { array: true, maxSafeParams: 2, elementParam: 0, exposesElement: true } as const;
const ARR_REDUCE = { array: true, maxSafeParams: 3, elementParam: 1 } as const;
const STR = { stringResult: true } as const;

const FACTS = new Map<string, MethodFact>(Object.entries({
  // Arrays.
  slice: copy(-1, [0, 1], ARR_EL),
  concat: copy(-1, NONE, { ...ARR_EL, elementsFrom: 0 }),
  toReversed: copy(-1, NONE, ARR_EL),
  toSorted: copy(0, NONE, { ...ARR_EL, compares: true }),
  toSpliced: copy(-1, [0, 1], { ...ARR_EL, elementsFrom: 2 }),
  with: copy(-1, [0], { ...ARR_EL, elementsFrom: 1 }),
  flat: copy(-1, [0], ARR_EL),
  flatMap: copy(0, NONE, ARR_CB),
  map: copy(0, NONE, ARR_CB),
  filter: copy(0, NONE, ARR_CB_EL),
  indexOf: read(-1, [1], true, ARR),
  lastIndexOf: read(-1, [1], true, ARR),
  includes: read(-1, [1], true, ARR),
  at: read(-1, [0], false, ARR_EL),
  join: position(-1, ARR),
  find: read(0, NONE, false, ARR_CB_EL),
  findIndex: position(0, ARR_CB),
  findLast: read(0, NONE, false, ARR_CB_EL),
  findLastIndex: position(0, ARR_CB),
  some: position(0, ARR_CB),
  every: position(0, ARR_CB),
  reduce: read(0, NONE, false, ARR_REDUCE),
  reduceRight: read(0, NONE, false, ARR_REDUCE),
  forEach: read(0, NONE, false, ARR_CB),
  keys: read(-1, NONE, false, ARR),
  values: read(-1, NONE, false, ARR_EL),
  entries: read(-1, NONE, false, ARR_EL),
  push: edit(-1, NONE, { elementsFrom: 0 }),
  pop: edit(),
  shift: edit(),
  unshift: edit(-1, NONE, { elementsFrom: 0 }),
  reverse: edit(),
  splice: edit(-1, [0, 1], { elementsFrom: 2 }),
  fill: edit(-1, [1, 2]),
  sort: edit(0, NONE, { compares: true }),
  // Map and Set lookups.
  get: read(), has: position(),
  // Strings and numbers. Their receiver cannot change at all.
  trim: read(-1, NONE, false, STR), trimStart: read(-1, NONE, false, STR), trimEnd: read(-1, NONE, false, STR),
  toUpperCase: read(-1, NONE, false, STR), toLowerCase: read(-1, NONE, false, STR),
  startsWith: read(), endsWith: read(), split: read(), substring: read(), charAt: read(), charCodeAt: read(),
  codePointAt: read(), padStart: read(-1, NONE, false, STR), padEnd: read(-1, NONE, false, STR), repeat: read(-1, NONE, false, STR),
  replace: read(), replaceAll: read(),
  match: read(), matchAll: read(), search: read(), localeCompare: read(), normalize: read(),
  toFixed: read(-1, NONE, false, STR), toPrecision: read(-1, NONE, false, STR), toExponential: read(-1, NONE, false, STR),
  toString: read(), toLocaleString: read(-1, NONE, false, STR), valueOf: read(),
}));

/** `Map` and `Set` mutating methods (`methodFact` only lists `get`/`has` as reads). */
export const COLLECTION_EDITS: ReadonlySet<string> = new Set(['set', 'add', 'delete', 'clear']);

export function methodFact(name: string): MethodFact | undefined {
  return FACTS.get(name);
}

const redefined = new WeakMap<Module, ReadonlySet<string>>();

/**
 * Names this module defines itself: `class Rows { slice() {} }`, `{ map(f) {} }`,
 * `{ map: () => {} }`, `items.slice = …` and `Object.defineProperty(items, 'slice', …)`.
 * A plain data field such as `{ filter: 'all' }` defines no method.
 */
export function redefinedNames(module: Module): ReadonlySet<string> {
  const known = redefined.get(module);
  if (known !== undefined) return known;

  const names = new Set<string>();
  const add = (key: unknown): void => {
    if (is.Identifier(key as never)) names.add((key as { name: string }).name);
    else if (is.Literal(key as never) && typeof (key as { value: unknown }).value === 'string') names.add((key as { value: string }).value);
  };

  walk(module.program, {
    enter(node) {
      if (is.MethodDefinition(node) && !node.computed) {
        add(node.key);
      } else if (is.Property(node) && !node.computed && (node.method || is.Function(node.value))) {
        add(node.key);
      } else if (is.AssignmentExpression(node) && is.MemberExpression(node.left) && !node.left.computed) {
        add(node.left.property);
      } else if (is.CallExpression(node) && is.MemberExpression(node.callee) && !node.callee.computed
        && is.Identifier(node.callee.property) && node.callee.property.name === 'defineProperty') {
        add(node.arguments[1]);
      }
    },
  });

  redefined.set(module, names);
  return names;
}
