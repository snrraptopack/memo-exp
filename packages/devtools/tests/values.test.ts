/** `values.ts`: a copy of a value as it is now, in words, and what changed between two of them. */
import { expect, it } from 'bun:test';
import { copyOf, differencesOf, differenceText, inFull, inReport, inShort } from '../src/values';

const short = (value: unknown) => inShort(copyOf(value));
const full = (value: unknown) => inFull(copyOf(value));
const changes = (name: string, before: unknown, after: unknown) =>
  differencesOf(copyOf(before), copyOf(after)).map((difference) => differenceText(name, difference));

it('describes values without running the app’s code', () => {
  let ran = false;
  const value = { get total() { ran = true; return 1; }, list: [1, 2, 3], save() { ran = true; }, toString() { ran = true; return ''; } };
  expect(full(value)).toBe('{ total: getter, list: [1, 2, 3], save: ƒ save, toString: ƒ toString }');
  expect(ran).toBe(false);
});

it('never copies what a name says is secret', () => {
  expect(full({ name: 'Ama', password: 'kente', apiKey: 'k', session: { accessToken: 't' } }))
    .toBe('{\n  name: "Ama",\n  password: (hidden),\n  apiKey: (hidden),\n  session: { accessToken: (hidden) }\n}');
});

it('shows a value on one line only when all of it fits there', () => {
  const rows = [{ id: 0, title: 'new/1/0' }, { id: 1, title: 'new/1/1' }, { id: 2, title: 'new/1/2' }];
  expect(short(rows)).toBe('3 items');
  // The last one lost its title here, without a word.
  expect(full(rows)).toBe('[\n  { id: 0, title: "new/1/0" },\n  { id: 1, title: "new/1/1" },\n  { id: 2, title: "new/1/2" }\n]');
  expect(short({ id: 1, title: 'x'.repeat(80), done: false, tags: [], owner: null, more: 1 })).toBe('{ id, title, done, tags, owner, … }');
  expect(short([])).toBe('[]');
  expect(short({})).toBe('{}');
  expect(short(undefined)).toBe('undefined');
});

it('names what has no plain form, and survives an object that holds itself', () => {
  const own: Record<string, unknown> = { at: new Date(0), ids: new Map([[1, 2]]), fail: new Error('No room') };
  expect(full(own)).toBe('{ at: Date 1970-01-01T00:00:00.000Z, ids: Map(1), fail: Error "No room" }');
  own.self = own;
  expect(full(own)).toContain('…');
});

it('puts the first items of a long list into a report, and says how many there are', () => {
  const list = Array.from({ length: 1000 }, (_, id) => ({ id }));
  expect(inReport(copyOf(list))).toBe('[\n  { id: 0 },\n  { id: 1 },\n  { id: 2 },\n  { id: 3 },\n  { id: 4 },\n  … 995 more\n]');
});

it('shows what a request gave, also when it is handed on', () => {
  class Request {
    constructor(private readonly answer: unknown, private readonly failure: Error | null = null) {}
    get status() { return this.failure !== null ? 'error' : this.answer === undefined ? 'pending' : 'ready'; }
    get data() { return this.answer; }
    get error() { return this.failure; }
    refresh() {}
  }
  expect(full({ rows: new Request([1, 2]) })).toBe('{ rows: [1, 2] }');
  expect(full(new Request(undefined))).toBe('waiting for the server');
  expect(full(new Request(undefined, new Error('No room')))).toBe('failed: No room');
});

it('tells what changed by its smallest part', () => {
  expect(changes('count', 1, 2)).toEqual(['count 1 → 2']);
  expect(changes('todos', [{ done: false }, { done: false }], [{ done: false }, { done: true }])).toEqual(['todos[1].done false → true']);
  expect(changes('filter', { page: 1, tags: [] }, { page: 1, tags: ['new'] })).toEqual(['filter.tags[0] added "new"']);
  expect(changes('same', { a: [1] }, { a: [1] })).toEqual([]);
});
