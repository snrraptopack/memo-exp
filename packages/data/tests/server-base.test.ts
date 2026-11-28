/**
 * An application served below a path (FINALIZE P6): the browser sends the server's own endpoints
 * below it, and nothing else, while their paths stay `/_fn/…` for everything that names them.
 */
import { waitFor, type FetchStub } from '../../../test-support/helpers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { createDataRuntime, setActiveDataRuntime } from '../src';
import { setServerBasePath } from '../src/internal';
import { fetchBelowBase, serverRequestURL } from '../src/server-base';

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
}

// A page in a browser: these tests run without a DOM.
beforeEach(() => {
  Object.defineProperty(globalThis, 'location', { value: new URL('https://app.test/app/notes'), configurable: true });
});

afterEach(() => {
  setServerBasePath(null);
  setActiveDataRuntime(null);
  Reflect.deleteProperty(globalThis, 'location');
});

describe('the server base', () => {
  it('sends a server function call below the base, and keeps its path as its name', async () => {
    setServerBasePath('/app');
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => json({ notes: ['first'] }));
    const runtime = createDataRuntime({ fetch: fetcher as FetchStub });
    setActiveDataRuntime(runtime);
    const notes = runtime.$fetch<{ notes: string[] }>('/_fn/notes/get');
    await waitFor(() => expect(notes.data?.notes).toEqual(['first']));
    const sent = new URL(String(fetcher.mock.calls[0]![0]));
    expect(sent.pathname).toBe('/app/_fn/notes/get');
    expect(sent.origin).toBe(location.origin);
    // The same read, by the same path, is the one already loaded.
    expect(runtime.$fetch<{ notes: string[] }>('/_fn/notes/get').data?.notes).toEqual(['first']);
  });

  it('leaves other requests, and every request without a base, as they are', async () => {
    const seen: string[] = [];
    const record = (async (input: RequestInfo | URL) => {
      seen.push(input instanceof Request ? input.url : String(input));
      return new Response('ok');
    });
    await fetchBelowBase(record)('/_fn/notes/get');
    setServerBasePath('/app');
    await fetchBelowBase(record)('/api/feed');
    await fetchBelowBase(record)('https://elsewhere.test/_fn/notes/get');
    await fetchBelowBase(record)(new Request(new URL('/_aw/live', location.href), { method: 'POST' }));
    expect(seen[0]).toBe('/_fn/notes/get');
    expect(seen[1]).toBe('/api/feed');
    expect(seen[2]).toBe('https://elsewhere.test/_fn/notes/get');
    expect(new URL(seen[3]!).pathname).toBe('/app/_aw/live');
  });

  it('places the shared live stream, a page\'s routed work and sockets below it', () => {
    setServerBasePath('/app');
    const at = (path: string) => serverRequestURL(new URL(path, location.href)).pathname;
    expect(at('/_aw/live')).toBe('/app/_aw/live');
    expect(at('/_aw/routed')).toBe('/app/_aw/routed');
    expect(at('/_fn/chat/room?args=%7B%7D')).toBe('/app/_fn/chat/room');
    expect(at('/_awful')).toBe('/_awful');
  });
});
