/**
 * `server.ts`: the devtools receive what the framework reports to the development diagnostics
 * sink, pass it on to a sink that was there before, and put the previous one back when done.
 */
import { afterEach, expect, it } from 'bun:test';
import { callHint, callKind, callText, listenServer, liveText, type ServerCall, type ServerEvent } from '../src/server';

const key = Symbol.for('auwla:diagnostics:v1');
const realm = globalThis as typeof globalThis & { [key: symbol]: { emit(domain: string, event: string, details: unknown): void } | undefined };

afterEach(() => { delete realm[key]; });

it('turns requests and live updates into calls and updates, and passes them on', () => {
  const before: string[] = [];
  const previous = { emit: (domain: string, event: string) => { before.push(`${domain}:${event}`); } };
  realm[key] = previous;
  const seen: ServerEvent[] = [];
  const stop = listenServer((event) => seen.push(event));
  const sink = realm[key]!;
  sink.emit('server', 'request-started', { id: 1, name: 'addNote', method: 'POST', transport: 'call' });
  sink.emit('server', 'request-finished', {
    id: 1, name: 'addNote', method: 'POST', transport: 'call', status: 200, ms: 12.5,
    updates: JSON.stringify([{ epoch: 'e', key: '["notes"]', revision: 3 }]),
  });
  sink.emit('live', 'snapshot-applied', { source: 'getNotes', method: 'GET', stamp: { epoch: 'e', key: '["notes"]', revision: 3 } });
  sink.emit('trace', 'event-started', {});

  expect(seen.map((event) => event.type === 'call' ? callText(event) : event.type === 'live' ? `${event.key} sent to ${event.name} (${event.revision})` : event.text)).toEqual([
    'POST addNote · waiting…',
    'POST addNote · 200 · 12.5 ms',
    'notes sent to getNotes (3)',
  ]);
  expect(seen[1]!.type === 'call' && seen[1]!.updates).toEqual(['notes']);
  expect(before).toEqual(['server:request-started', 'server:request-finished', 'live:snapshot-applied', 'trace:event-started']);

  stop();
  expect(realm[key]).toBe(previous);
});

it('says what kind of server function a call was, and when a write leaves live reads stale', () => {
  const call = (facts: Partial<ServerCall>): ServerCall => ({
    type: 'call', id: 1, name: 'addNote', method: 'POST', transport: 'call', status: 200, ms: 3, failed: false, updates: [], ...facts,
  });
  const live: ServerEvent = { type: 'live', id: 1, name: 'getNotes', key: 'notes', revision: 2, first: false };
  expect(callKind(call({ updates: ['notes'] }), [])).toBe('update');
  expect(callKind(call({ name: 'getNotes', method: 'GET' }), [live])).toBe('live');
  expect(callKind(call({ name: 'search', method: 'GET' }), [live])).toBe('call');
  expect(callHint(call({}))).toBe('announced no keys: no live read refreshes (no `updates` on it)');
  expect(callHint(call({ updates: ['notes'] }))).toBeNull();
  expect(callHint(call({ method: 'GET' }))).toBeNull();
});

it('words what the dev server passes on of the server\'s own live steps', () => {
  const seen: ServerEvent[] = [];
  const stop = listenServer((event) => seen.push(event));
  const sink = realm[key]!;
  sink.emit('live-server', 'invalidate', { key: '["notes"]', revision: 2, matchedKeys: ['["notes"]'], subscribers: 1, reason: 'matched' });
  sink.emit('live-server', 'query-started', { source: 'getNotes', stamp: { key: '["notes"]', revision: 2 } });
  sink.emit('live-server', 'query-started', { source: 'getNotes', stamp: { key: '["notes"]', revision: 1 } });
  sink.emit('live-server', 'invalidate', { key: '["tags"]', revision: 5, subscribers: 0, reason: 'no-active-match' });
  expect(seen.map((event) => event.type === 'server' ? event.text : '')).toEqual([
    'notes changed → revision 2 (1 page follows it)',
    'ran getNotes for notes revision 2',
    'ran getNotes for a page that started following notes (revision 1)',
    'tags changed → revision 5, no page follows it',
  ]);
  stop();
});

it('tells the first value a page gets from a read from a change, and says what the revision counts', () => {
  const seen: ServerEvent[] = [];
  const stop = listenServer((event) => seen.push(event));
  const sink = realm[key]!;
  sink.emit('live', 'snapshot-applied', { source: 'getTags', stamp: { key: '["tags"]', revision: 2 } });
  sink.emit('live', 'snapshot-applied', { source: 'getTags', stamp: { key: '["tags"]', revision: 3 } });
  expect(seen.map((event) => event.type === 'live' ? liveText(event) : null)).toEqual([
    { what: 'first value of tags for getTags', detail: "revision 2 (the server's count of changes to tags since it started)" },
    { what: 'tags changed: new value sent to getTags', detail: 'revision 3' },
  ]);
  stop();
});
