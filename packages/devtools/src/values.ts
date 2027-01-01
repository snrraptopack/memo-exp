/**
 * Values as the devtools keep, compare and write them (`wiki/devtools.md`).
 *
 * The app edits its data in place, so to say what changed the devtools need a copy from before. A copy is bounded: it
 * goes a few levels down and stops after some thousand values. Making one never runs the app's code: a getter is not
 * called, nor a `toString`. What a name says is secret is never copied, as a report leaves the computer.
 */
import { markHandle } from '@auwla/runtime';

/** A list, with the length it really had: of a long one only the first items are copied. */
export interface Items {
  readonly type: 'list';
  readonly length: number;
  readonly items: readonly Copy[];
}

/** An object's own fields. */
export interface Fields {
  readonly type: 'fields';
  readonly fields: ReadonlyMap<string, Copy>;
}

/** What has no plain form, in words: `ƒ save`, `Date 2027-01-01…`, `Map(3)`, or that the copy stops here (`…`). */
export interface Word {
  readonly type: 'word';
  readonly text: string;
}

export type Copy = string | number | boolean | null | Items | Fields | Word;

/** How many values one or more copies may still take. */
export interface Budget {
  left: number;
}

const MOST_ITEMS = 200;
const DEEPEST = 6;
/** What a copy may take when nobody says otherwise. */
const MOST_VALUES = 3000;

const SECRET = /pass(word|code|phrase)|secret|token|credential|api_?key|private_?key|authorization|cvv|cvc|card_?number|(^|_)(otp|pin)$/i;

export const HIDDEN = '(hidden)';

export function isSecret(name: string): boolean {
  return SECRET.test(name);
}

function word(text: string): Word {
  return markHandle({ type: 'word', text });
}

const REST = word('…');

/** A copy of `value` as it is now. */
export function copyOf(value: unknown, budget: Budget = { left: MOST_VALUES }, depth = 0): Copy {
  budget.left--;

  switch (typeof value) {
    case 'string': case 'number': case 'boolean': return value;
    case 'undefined': return word('undefined');
    case 'bigint': return word(`${value}n`);
    case 'symbol': return word('Symbol()');
    case 'function': return word(`ƒ ${ownText(value, 'name')}`.trimEnd());
  }

  if (value === null) return null;
  if (budget.left <= 0) return REST;

  try {
    // `const notes = getNotes()`, also when it is handed on as a prop: what the server gave.
    if (isRequest(value as object)) return answerOf(value as Request, budget, depth);
    const inWords = wordFor(value as object);
    if (inWords !== null) return word(inWords);
    if (depth >= DEEPEST) return REST;
    return Array.isArray(value) ? itemsOf(value, budget, depth) : fieldsOf(value as object, budget, depth);
  } catch {
    // Another window's object, or a proxy that refuses.
    return word('object');
  }
}

interface Request {
  readonly status: string;
  readonly data: unknown;
  readonly error: unknown;
}

/** A request, as `@auwla/data` keeps one: its parts are getters of its class, which are the framework's and may be read. */
function isRequest(value: object): value is Request {
  if (Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype !== null && prototype !== Object.prototype && 'status' in value && 'data' in value && 'refresh' in value;
}

function answerOf(request: Request, budget: Budget, depth: number): Copy {
  if (request.data !== undefined) return copyOf(request.data, budget, depth);
  return word(request.status === 'error' ? `failed: ${String((request.error as Error | null)?.message ?? '')}` : 'waiting for the server');
}

function itemsOf(list: readonly unknown[], budget: Budget, depth: number): Items {
  const items: Copy[] = [];
  for (let at = 0; at < list.length && at < MOST_ITEMS && budget.left > 0; at++) {
    items.push(ownCopy(list, String(at), budget, depth));
  }
  return markHandle({ type: 'list', length: list.length, items: markHandle(items) });
}

function fieldsOf(value: object, budget: Budget, depth: number): Fields {
  const fields = new Map<string, Copy>();
  for (const name of Object.keys(value)) {
    if (budget.left <= 0) {
      fields.set('…', REST);
      break;
    }
    fields.set(name, isSecret(name) ? word(HIDDEN) : ownCopy(value, name, budget, depth));
  }
  return markHandle({ type: 'fields', fields: markHandle(fields) });
}

/** A copy of one own property; an accessor is not called. */
function ownCopy(owner: object, name: string, budget: Budget, depth: number): Copy {
  const property = Object.getOwnPropertyDescriptor(owner, name);
  if (property === undefined) return word('empty');
  return 'value' in property ? copyOf(property.value, budget, depth + 1) : word('getter');
}

function ownText(owner: object, name: string): string {
  try {
    const property = Object.getOwnPropertyDescriptor(owner, name);
    return typeof property?.value === 'string' ? property.value : '';
  } catch {
    return '';
  }
}

/** The word for an object that is not plain data; `null` for a list or a plain object. */
function wordFor(value: object): string | null {
  if (Array.isArray(value)) return null;
  const tag = Object.prototype.toString.call(value).slice(8, -1);
  if (tag === 'Date') return dateText(value as Date);
  if (tag === 'Map' || tag === 'Set') return `${tag}(${(value as Map<unknown, unknown>).size})`;
  if (tag === 'Promise' || tag === 'RegExp' || tag === 'File' || tag === 'Blob') return tag;
  if ('nodeType' in value && 'nodeName' in value) return `<${String((value as Node).nodeName).toLowerCase()}>`;
  if (tag !== 'Object' && tag !== 'Error') return tag;
  const message = tag === 'Error' ? ownText(value, 'message') : '';
  return tag === 'Error' ? `Error ${JSON.stringify(message)}` : null;
}

function dateText(date: Date): string {
  const time = Date.prototype.getTime.call(date);
  return Number.isNaN(time) ? 'Date (invalid)' : `Date ${new Date(time).toISOString()}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// In words

const LONGEST_TEXT = 60;

function quotedText(text: string, longest: number): string {
  return JSON.stringify(text.length > longest ? `${text.slice(0, longest - 1)}…` : text);
}

function fieldName(name: string): string {
  return /^[\w$]+$/.test(name) ? name : JSON.stringify(name);
}

/** On one line, or as soon as that is longer than `room`, only what it is: `12 items`, `{ id, title, … }`. */
export function inShort(copy: Copy, room = 72): string {
  if (typeof copy === 'string') return quotedText(copy, LONGEST_TEXT);
  if (copy === null || typeof copy !== 'object') return String(copy);
  if (copy.type === 'word') return copy.text;
  const line = onOneLine(copy, room, (text) => quotedText(text, LONGEST_TEXT));
  if (line !== null) return line;
  if (copy.type === 'list') return copy.length === 1 ? '1 item' : `${copy.length} items`;
  return outline([...copy.fields.keys()]);
}

function outline(names: readonly string[]): string {
  return `{ ${names.slice(0, 5).map(fieldName).join(', ')}${names.length > 5 ? ', …' : ''} }`;
}

/** All of `copy` on one line, or null as soon as it takes more than `room`. */
function onOneLine(copy: Copy, room: number, quote: (text: string) => string): string | null {
  const text = typeof copy === 'string' ? quote(copy)
    : copy === null || typeof copy !== 'object' ? String(copy)
    : copy.type === 'word' ? copy.text
    : null;
  if (text !== null) return text.length <= room ? text : null;

  const { type } = copy as Items | Fields;
  const entries = type === 'list' ? (copy as Items).items.map((item) => ['', item] as const) : [...(copy as Fields).fields];
  const parts: string[] = [];
  let left = room - 2;
  for (const [name, entry] of entries) {
    const before = type === 'list' ? '' : `${fieldName(name)}: `;
    const value = onOneLine(entry, left - before.length, quote);
    if (value === null) return null;
    parts.push(before + value);
    left -= before.length + value.length + 2;
  }

  if (type === 'list') return (copy as Items).length > parts.length ? null : `[${parts.join(', ')}]`;
  return parts.length === 0 ? '{}' : `{ ${parts.join(', ')} }`;
}

/** Whole, over several lines, up to `most` characters, and `items` of each list: what opening a value shows. */
export function inFull(copy: Copy, most = 4000, items = Infinity, letters = 2000): string {
  const text = lines(copy, '', most, { items, letters });
  return text.length > most ? `${text.slice(0, most)}\n… (${most} characters of it)` : text;
}

/** What a report holds of a value: enough to know its form, without the thousandth item or the whole of an article. */
export function inReport(copy: Copy): string {
  return inFull(copy, 1600, 5, 200);
}

/** How much is shown of each list and each text. */
interface Extent {
  readonly items: number;
  readonly letters: number;
}

function lines(copy: Copy, indent: string, most: number, extent: Extent): string {
  if (typeof copy === 'string') return quotedText(copy, extent.letters);
  if (copy === null || typeof copy !== 'object') return String(copy);
  if (copy.type === 'word') return copy.text;

  const line = onOneLine(copy, 72, JSON.stringify);
  if (line !== null) return line;

  const inner = `${indent}  `;
  const parts: string[] = [];
  let length = 0;
  const add = (text: string) => {
    parts.push(inner + text);
    length += text.length;
  };

  if (copy.type === 'list') {
    for (const item of copy.items) {
      if (length > most || parts.length >= extent.items) break;
      add(lines(item, inner, most - length, extent));
    }
    if (copy.length > parts.length) add(`… ${copy.length - parts.length} more`);
    return `[\n${parts.join(',\n')}\n${indent}]`;
  }

  for (const [name, entry] of copy.fields) {
    if (length > most) break;
    add(`${fieldName(name)}: ${lines(entry, inner, most - length, extent)}`);
  }
  return `{\n${parts.join(',\n')}\n${indent}}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// What changed

/** One thing that is different: where in the value, and both values in words. */
export interface Difference {
  /** `''` for the value itself, `.done`, `[2].title`. */
  readonly path: string;
  /** `null` where it was not there. */
  readonly before: string | null;
  /** `null` where it no longer is. */
  readonly after: string | null;
}

/** The most that is told of one value's change. */
const MOST_DIFFERENCES = 6;

/** What is different between two copies of one value: the smallest parts of it that changed. */
export function differencesOf(before: Copy, after: Copy): Difference[] {
  const found: Difference[] = [];
  compare(before, after, '', found);
  return markHandle(found.slice(0, MOST_DIFFERENCES));
}

function tell(found: Difference[], path: string, before: Copy | undefined, after: Copy | undefined): void {
  found.push(markHandle({
    path,
    before: before === undefined ? null : inShort(before),
    after: after === undefined ? null : inShort(after),
  }));
}

function compare(before: Copy, after: Copy, path: string, found: Difference[]): void {
  if (Object.is(before, after) || found.length >= MOST_DIFFERENCES) return;

  const areObjects = before !== null && after !== null && typeof before === 'object' && typeof after === 'object';
  if (!areObjects || before.type !== after.type) {
    tell(found, path, before, after);
  } else if (before.type === 'word') {
    if (before.text !== (after as Word).text) tell(found, path, before, after);
  } else if (before.type === 'fields') {
    compareFields(before, after as Fields, path, found);
  } else {
    compareItems(before, after as Items, path, found);
  }
}

function compareFields(before: Fields, after: Fields, path: string, found: Difference[]): void {
  // Another object altogether, such as another page's article: its parts say nothing one by one.
  const names = new Set([...before.fields.keys(), ...after.fields.keys()]);
  const inner: Difference[] = [];
  for (const name of names) {
    const was = before.fields.get(name);
    const is = after.fields.get(name);
    const at = /^[\w$]+$/.test(name) ? `${path}.${name}` : `${path}[${JSON.stringify(name)}]`;
    if (was === undefined || is === undefined) tell(inner, at, was, is);
    else compare(was, is, at, inner);
  }
  if (inner.length >= MOST_DIFFERENCES) tell(found, path, before, after);
  else found.push(...inner);
}

/** What tells an item of a list from the others. */
function identity(item: Copy): string | null {
  if (item === null || typeof item !== 'object' || item.type !== 'fields') return null;
  const key = item.fields.get('id') ?? item.fields.get('key') ?? item.fields.get('slug');
  return typeof key === 'string' || typeof key === 'number' ? String(key) : null;
}

function compareItems(before: Items, after: Items, path: string, found: Difference[]): void {
  const wasAt = new Map<string, Copy>();
  for (const item of before.items) {
    const key = identity(item);
    if (key !== null) wasAt.set(key, item);
  }
  const areNamed = wasAt.size === before.items.length && after.items.every((item) => identity(item) !== null);

  if (!areNamed) {
    const both = Math.max(before.items.length, after.items.length);
    for (let at = 0; at < both; at++) {
      const was = before.items[at];
      const is = after.items[at];
      if (was === undefined || is === undefined) tell(found, `${path}[${at}]`, was, is);
      else compare(was, is, `${path}[${at}]`, found);
    }
    return;
  }

  const inner: Difference[] = [];
  const stays = new Set<string>();
  after.items.forEach((item, at) => {
    const key = identity(item)!;
    const was = wasAt.get(key);
    stays.add(key);
    if (was === undefined) tell(inner, `${path}[${at}]`, undefined, item);
    else compare(was, item, `${path}[${at}]`, inner);
  });
  before.items.forEach((item, at) => {
    if (!stays.has(identity(item)!)) tell(inner, `${path}[${at}]`, item, undefined);
  });

  if (inner.length >= MOST_DIFFERENCES) tell(found, path, before, after);
  else found.push(...inner);

  const order = (items: Items) => items.items.map(identity).filter((key) => stays.has(key!) && wasAt.has(key!)).join('\n');
  if (inner.length === 0 && order(before) !== order(after)) found.push(markHandle({ path, before: 'one order', after: 'another order' }));
}

/** `10 → 11`, `added { id: 4 }`, `removed "b"`, with its place in the value in front. */
export function differenceText(name: string, { path, before, after }: Difference): string {
  const place = `${name}${path}`;
  if (before === null) return `${place} added ${after}`;
  if (after === null) return `${place} removed (was ${before})`;
  return `${place} ${before} → ${after}`;
}
