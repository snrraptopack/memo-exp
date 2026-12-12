/** One hook for every request, server function call, render and live read: `serve({ onTrace })` (FINALIZE P5). */
import { describe, expect, it, spyOn } from 'bun:test';
import { waitFor } from '../../../test-support/helpers';
import { createDefine, serve, type TraceEvent } from '../src/index';
import { createServerFunctionRoutes, createServerRouter, type ServerRoute } from '../src/http-router';
import { liveHub } from '../src/live';
import { compileFixture } from './parity-harness';

const decoder = new TextDecoder();

function install(app: object, routes: readonly ServerRoute[]): void {
  (app as { installServerFunctions(routes: readonly ServerRoute[]): void }).installServerFunctions(routes);
}

function application(onTrace?: (event: TraceEvent) => void) {
  const seen: string[] = [];
  const app = serve({ define: createDefine(), onError: () => new Response('failed', { status: 500 }), ...(onTrace === undefined ? {} : { onTrace }) });
  app.get('/plain', ({ requestId }) => {
    seen.push(requestId, requestId);
    return { ok: true };
  });
  install(app, createServerFunctionRoutes([
    { id: 'save', path: '/_fn/save', method: 'POST', parameters: [{ name: 'text', optional: false }], handler: (_context, text) => ({ saved: text }) },
    { id: 'broken', path: '/_fn/broken', method: 'POST', parameters: [], handler: () => { throw new Error('database gone'); } },
  ]));
  return { app, seen };
}

const call = (path: string, body: unknown = {}) => new Request(`https://app.test${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

describe('requestId', () => {
  it('is made once per request, and differs between requests', async () => {
    const { app, seen } = application();
    await app.fetch(new Request('https://app.test/plain'));
    await app.fetch(new Request('https://app.test/plain'));
    expect(seen[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[0]).toBe(seen[1]!);
    expect(seen[2]).not.toBe(seen[0]!);
  });

  it('is the x-request-id a proxy sent, when it looks like one', async () => {
    const { app, seen } = application();
    await app.fetch(new Request('https://app.test/plain', { headers: { 'x-request-id': 'lb-7f3a.42' } }));
    await app.fetch(new Request('https://app.test/plain', { headers: { 'x-request-id': '<script>' } }));
    expect(seen[0]).toBe('lb-7f3a.42');
    expect(seen[2]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('onTrace', () => {
  it('reports a request and the server function call inside it', async () => {
    const events: TraceEvent[] = [];
    const { app } = application((event) => events.push(event));
    const before = Date.now();
    await app.fetch(call('/_fn/save', { text: 'hi' }));
    expect(events.map(({ kind, name, outcome, status }) => ({ kind, name, outcome, status }))).toEqual([
      { kind: 'function', name: 'save', outcome: 'ok', status: 200 },
      { kind: 'request', name: 'POST /_fn/save', outcome: 'ok', status: 200 },
    ]);
    expect(events[0]!.requestId).toBe(events[1]!.requestId);
    for (const event of events) {
      expect(event.startTime).toBeGreaterThanOrEqual(before - 1);
      // `startTime` keeps the fraction of a millisecond that `Date.now()` drops.
      expect(event.startTime).toBeLessThanOrEqual(Date.now() + 1);
      expect(event.durationMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('starts by the wall clock, though the monotonic clock has drifted from it', async () => {
    // A long process: `performance.now()` a minute ahead of the wall clock's time since `timeOrigin`.
    const now = performance.now.bind(performance);
    const drifted = spyOn(performance, 'now').mockImplementation(() => now() + 60_000);
    try {
      const events: TraceEvent[] = [];
      const { app } = application((event) => events.push(event));
      const before = Date.now();
      await app.fetch(call('/_fn/save', { text: 'hi' }));
      expect(events).toHaveLength(2);
      for (const event of events) {
        expect(event.startTime).toBeGreaterThanOrEqual(before - 1);
        expect(event.startTime).toBeLessThanOrEqual(Date.now() + 1);
      }
    } finally {
      drifted.mockRestore();
    }
  });

  it('reports a failure with its error', async () => {
    const events: TraceEvent[] = [];
    const { app } = application((event) => events.push(event));
    expect((await app.fetch(call('/_fn/broken'))).status).toBe(500);
    expect(events.map(({ kind, outcome }) => [kind, outcome])).toEqual([['function', 'error'], ['request', 'error']]);
    expect((events[0]!.error as Error).message).toBe('database gone');
    expect(events[1]!.status).toBe(500);
  });

  it('reports a route of the app as a request', async () => {
    const events: TraceEvent[] = [];
    const { app } = application((event) => events.push(event));
    await app.fetch(new Request('https://app.test/plain', { headers: { 'x-request-id': 'abc' } }));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'request', name: 'GET /plain', requestId: 'abc', outcome: 'ok', status: 200 });
  });

  it('keeps a request going when the hook fails', async () => {
    const quiet = spyOn(console, 'error').mockImplementation(() => {});
    const { app } = application(() => { throw new Error('exporter down'); });
    expect((await app.fetch(call('/_fn/save', { text: 'hi' }))).status).toBe(200);
    expect(quiet.mock.calls.some(([message]) => String(message).includes('onTrace failed'))).toBe(true);
    quiet.mockRestore();
  });

  it('reports a page render, and its own calls under the page request\'s id', async () => {
    const fixture = await compileFixture('trace-render', `
      import { $fetch } from '@auwla/data';
      export function App() {
        const feed = $fetch('/api/feed');
        return <main><p>{feed.title}</p></main>;
      }
    `);
    const events: TraceEvent[] = [];
    const ids: string[] = [];
    const app = serve({ define: createDefine(), onTrace: (event) => events.push(event) });
    app.get('/api/feed', ({ requestId }) => {
      ids.push(requestId);
      return { title: 'Fresh' };
    });
    app.ssr(fixture.serverModule.App);
    (app as unknown as { installDocumentTemplate(template: string): void }).installDocumentTemplate(
      '<!doctype html><body><div id="app"><!--ssr-outlet--></div></body>',
    );
    const response = await app.fetch(new Request('https://app.test/', { headers: { 'x-request-id': 'page-1' } }));
    expect(await response.text()).toContain('Fresh');
    // In `resolve` mode the page answers once its render is done, so the render ends first.
    await waitFor(() => expect(events.map((event) => event.kind)).toEqual(['render', 'request']));
    expect(ids).toEqual(['page-1']);
    expect(events[0]).toMatchObject({ kind: 'render', name: '/', requestId: 'page-1', outcome: 'ok' });
    expect(events[1]).toMatchObject({ kind: 'request', name: 'GET /', requestId: 'page-1', status: 200 });
  });

  it('reports each read of a live value', async () => {
    const events: TraceEvent[] = [];
    const notes = ['first'];
    const services = {};
    const router = createServerRouter({
      services,
      onTrace: (event) => events.push(event),
      routes: createServerFunctionRoutes([{
        id: 'notes', path: '/_fn/notes', method: 'GET', parameters: [], live: () => ['notes'],
        handler: () => [...notes],
      }]),
    });
    const response = await router.fetch(new Request('https://app.test/_fn/notes', { headers: { 'x-aw-stream': 'live' } }));
    const reader = response.body!.getReader();
    const next = async () => {
      for (;;) {
        const text = decoder.decode((await reader.read()).value);
        if (!text.startsWith(':')) return text;
      }
    };
    expect(await next()).toContain('"first"');
    notes.push('second');
    liveHub(services).invalidate(['notes']);
    expect(await next()).toContain('"second"');
    await reader.cancel();
    const reads = events.filter((event) => event.kind === 'live');
    expect(reads.map(({ name, outcome }) => [name, outcome])).toEqual([['notes', 'ok'], ['notes', 'ok']]);
    // The stream's opening is the request; no call is reported for it.
    expect(events.filter((event) => event.kind === 'function')).toEqual([]);
    expect(events.find((event) => event.kind === 'request')?.requestId).toBe(reads[0]!.requestId);
  });
});
