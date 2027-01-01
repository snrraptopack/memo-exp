/**
 * `server.ts`: the devtools receive what the framework reports to the development diagnostics
 * sink, pass it on to a sink that was there before, put the previous one back when done, and group
 * what happened into exchanges: an update and the live reads it refreshed.
 */
import { afterEach, expect, it } from 'bun:test';
import { callHint, callKind, callOutcome, callText, exchanges, listenServer, liveText, withEvents, type ServerCall, type ServerEvent } from '../src/server';
import { inFull } from '../src/values';

const key = Symbol.for('auwla:diagnostics:v1');
const realm = globalThis as typeof globalThis & { [key: symbol]: { emit(domain: string, event: string, details: unknown): void } | undefined };

afterEach(() => { delete realm[key]; });

const call = (facts: Partial<ServerCall>): ServerCall => ({
  type: 'call', id: 1, name: 'addNote', method: 'POST', transport: 'call', status: 200, ms: 3, failed: false, updates: [], sent: null, answer: undefined, ...facts,
});
const live = (facts: Partial<Extract<ServerEvent, { type: 'live' }>>): ServerEvent => ({
  type: 'live', id: 1, name: 'getNotes', key: 'notes', revision: 2, first: false, value: undefined, ...facts,
});
const words = (event: ServerEvent) => event.type === 'call' ? `${callText(event)} ${callOutcome(event)}` : liveText(event);

it('turns requests and live updates into calls and updates, and passes them on', () => {
  const before: string[] = [];
  const previous = { emit: (domain: string, event: string) => { before.push(`${domain}:${event}`); } };
  realm[key] = previous;
  const seen: ServerEvent[] = [];
  const stop = listenServer((event) => seen.push(event));
  const sink = realm[key]!;
  sink.emit('server', 'request-started', { id: 1, name: 'addNote', method: 'POST', transport: 'call', sent: '{"text":"Milk"}' });
  sink.emit('server', 'request-finished', {
    id: 1, name: 'addNote', method: 'POST', transport: 'call', status: 200, ms: 12.5,
    updates: JSON.stringify([{ epoch: 'e', key: '["notes"]', revision: 3 }]),
  });
  sink.emit('live', 'snapshot-applied', {
    source: 'getNotes', method: 'GET', stamp: { epoch: 'e', key: '["notes"]', revision: 3 }, first: false, value: [{ id: 1, text: 'Milk' }],
  });
  sink.emit('trace', 'event-started', {});

  expect(seen.map(words)).toEqual([
    'addNote({ text: "Milk" }) waiting…',
    'addNote({ text: "Milk" }) 200 · 12.5 ms',
    'getNotes got the new notes',
  ]);
  expect(seen[1]!.type === 'call' && seen[1]!.updates).toEqual(['notes']);
  expect(seen[2]!.type === 'live' && inFull(seen[2]!.value!)).toBe('[{ id: 1, text: "Milk" }]');
  expect(before).toEqual(['server:request-started', 'server:request-finished', 'live:snapshot-applied', 'trace:event-started']);

  stop();
  expect(realm[key]).toBe(previous);
});

it('tells what the server answered, which is read after the answer came, on the same call', () => {
  let traffic: readonly ServerEvent[] = [];
  const stop = listenServer((event) => { traffic = withEvents(traffic, [event]); });
  const sink = realm[key]!;
  sink.emit('server', 'request-started', { id: 4, name: 'signIn', method: 'POST', transport: 'call', sent: '{"name":"Ama","password":"kente"}' });
  sink.emit('server', 'request-finished', { id: 4, name: 'signIn', method: 'POST', transport: 'call', status: 200, ms: 2, updates: null });
  sink.emit('server', 'request-answered', { id: 4, name: 'signIn', answer: '{"id":7,"sessionToken":"abc"}' });
  stop();

  expect(traffic).toHaveLength(1);
  const [answered] = traffic as [ServerCall];
  expect(inFull(answered.answer!)).toBe('{ id: 7, sessionToken: (hidden) }');
  expect(callText(answered)).toBe('signIn({ name: "Ama", password: (hidden) })');
});

it('says what kind of server function a call was, and when a write leaves live reads stale', () => {
  expect(callKind(call({ updates: ['notes'] }), [])).toBe('update');
  expect(callKind(call({ name: 'getNotes', method: 'GET' }), [live({})])).toBe('live');
  expect(callKind(call({ name: 'search', method: 'GET' }), [live({})])).toBe('call');
  expect(callHint(call({}))).toBe('No live read refreshes after it: the function has no `updates`.');
  expect(callHint(call({ updates: ['notes'] }))).toBeNull();
  expect(callHint(call({ method: 'GET' }))).toBeNull();
});

it('groups what happened: a read loading, an update and the read it refreshed, a change from elsewhere', () => {
  // Newest first, as the Server tab keeps it.
  const traffic: ServerEvent[] = [
    live({ id: 3, revision: 2 }),
    live({ id: 2, revision: 1 }),
    call({ id: 7, updates: ['notes'] }),
    call({ id: 6, name: 'live', transport: 'channel' }),
    live({ id: 1, revision: 0, first: true }),
  ];
  expect(exchanges(traffic).map((exchange) => [words(exchange.lead), ...exchange.follow.map(words)])).toEqual([
    ['getNotes got the new notes'],
    ['addNote() 200 · 3 ms', 'getNotes got the new notes'],
    ['getNotes loaded notes'],
  ]);
});

it('tells the first value a page gets from a read from a change', () => {
  const seen: ServerEvent[] = [];
  const stop = listenServer((event) => seen.push(event));
  const sink = realm[key]!;
  sink.emit('live', 'snapshot-applied', { source: 'getTags', stamp: { key: '["tags"]', revision: 2 }, first: true });
  sink.emit('live', 'snapshot-applied', { source: 'getTags', stamp: { key: '["tags"]', revision: 3 }, first: false });
  expect(seen.map((event) => event.type === 'live' ? liveText(event) : null)).toEqual(['getTags loaded tags', 'getTags got the new tags']);
  stop();
});
