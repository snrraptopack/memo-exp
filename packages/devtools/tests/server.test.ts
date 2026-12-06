/**
 * `server.ts`: the devtools receive what the framework reports to the development diagnostics
 * sink, pass it on to a sink that was there before, and put the previous one back when done.
 */
import { afterEach, expect, it } from 'bun:test';
import { callText, listenServer, type ServerEvent } from '../src/server';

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

  expect(seen.map((event) => event.type === 'call' ? callText(event) : `${event.key} sent to ${event.name} (${event.revision})`)).toEqual([
    'POST addNote · waiting…',
    'POST addNote · 200 · 12.5 ms',
    'notes sent to getNotes (3)',
  ]);
  expect(seen[1]!.type === 'call' && seen[1]!.updates).toEqual(['notes']);
  expect(before).toEqual(['server:request-started', 'server:request-finished', 'live:snapshot-applied', 'trace:event-started']);

  stop();
  expect(realm[key]).toBe(previous);
});
