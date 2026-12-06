/**
 * `withServerDiagnostics` (`src/live-diagnostics.ts`): in development, with a diagnostics sink
 * installed, each request the data runtime makes is reported as `server` events, for the devtools'
 * Server tab and their recorded turns. Without a sink, the request goes as it came.
 */
import { afterEach, expect, it } from 'bun:test';
import { withServerDiagnostics } from '../src/live-diagnostics';

const key = Symbol.for('auwla:diagnostics:v1');
const realm = globalThis as typeof globalThis & { [key: symbol]: unknown };
const environment = process.env.NODE_ENV;

afterEach(() => {
  delete realm[key];
  process.env.NODE_ENV = environment;
});

it('reports a request, its status, its time and the keys it updated, to a sink', async () => {
  process.env.NODE_ENV = 'development';
  const events: [string, string, Record<string, unknown>][] = [];
  realm[key] = { emit: (domain: string, event: string, details: Record<string, unknown>) => events.push([domain, event, details]) };
  const fetch = withServerDiagnostics(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('[]', { status: 200, headers: { 'x-aw-updates': '["notes"]' } }));
  await fetch('http://localhost/.auwla/fn/addNote', { method: 'post' });
  expect(events.map(([domain, event, { name, method }]) => [domain, event, name, method])).toEqual([
    ['server', 'request-started', 'addNote', 'POST'],
    ['server', 'request-finished', 'addNote', 'POST'],
  ]);
  expect(events[1]![2].status).toBe(200);
  expect(events[1]![2].updates).toBe('["notes"]');
  expect(typeof events[1]![2].ms).toBe('number');
});

it('reports a failed request', async () => {
  process.env.NODE_ENV = 'development';
  const events: string[] = [];
  realm[key] = { emit: (_domain: string, event: string) => events.push(event) };
  const fetch = withServerDiagnostics(async (_input: RequestInfo | URL): Promise<Response> => { throw new TypeError('offline'); });
  await expect(fetch('http://localhost/api/notes')).rejects.toThrow('offline');
  expect(events).toEqual(['request-started', 'request-failed']);
});

it('leaves the request as it came without a sink', () => {
  process.env.NODE_ENV = 'development';
  const implementation = async () => new Response('');
  expect(withServerDiagnostics(implementation)).toBe(implementation);
});

it('offers a live read to the devtools in development, and takes it back', async () => {
  process.env.NODE_ENV = 'development';
  const { offerLiveSimulation } = await import('../src/live-diagnostics');
  const reads = Symbol.for('auwla:live-reads:v1');
  // The offer is for a page: this test stands in one.
  const hadWindow = 'window' in globalThis;
  if (!hadWindow) Reflect.set(globalThis, 'window', globalThis);
  try {
    let held: unknown = [1];
    const release = offerLiveSimulation({ name: 'getNotes', value: () => held, apply: (value) => { held = value; } });
    const offered = [...(realm[reads] as Set<{ name: string; apply(value: unknown): void }>)];
    expect(offered.map((read) => read.name)).toEqual(['getNotes']);
    offered[0]!.apply([2]);
    expect(held).toEqual([2]);
    release();
    expect((realm[reads] as Set<unknown>).size).toBe(0);
  } finally {
    if (!hadWindow) Reflect.deleteProperty(globalThis, 'window');
    delete realm[reads];
  }
});
