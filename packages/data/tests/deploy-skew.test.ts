/**
 * Deploy skew (FINALIZE I6, `src/deploy-skew.ts`): a page loaded before a deploy calls a server
 * function the new server no longer has, and reloads once to get the code that matches it. The
 * calls go to the real server router, which marks its answer for such a call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { createDataRuntime, runWithDataRuntime } from '../src/index';
import { createStreamingSource } from '../src/streaming';
import { resourceController } from '../src/resource';
import type { FetchResource } from '../src/types';
import { createServerFunctionRoutes, createServerRouter } from '../../server/src/http-router';
import { error } from '../../server/src/error';
import { waitFor } from '../../../test-support/helpers';

const reload = vi.fn();
/** `null`: no `sessionStorage`; `'blocked'`: reading it throws, as a browser that blocks storage does. */
let storage: Map<string, string> | null | 'blocked';
const runtimes: ReturnType<typeof createDataRuntime>[] = [];
const stored = () => storage as Map<string, string>;

// A page in a browser: these tests run without a DOM.
beforeEach(() => {
  reload.mockClear();
  storage = new Map();
  Object.defineProperty(globalThis, 'location', {
    value: Object.assign(new URL('https://app.test/notes'), { reload }), configurable: true,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    get: () => {
      if (storage === 'blocked') throw new DOMException('Access is denied for this document.', 'SecurityError');
      const held = storage;
      return held === null ? undefined : {
        getItem: (key: string) => held.get(key) ?? null,
        setItem: (key: string, value: string) => { held.set(key, value); },
      };
    },
  });
});

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.clear();
  Reflect.deleteProperty(globalThis, 'location');
  Reflect.deleteProperty(globalThis, 'sessionStorage');
});

/** A server that has `notes/list`, live, and `notes/missing`, which answers 404 itself. */
function page() {
  const router = createServerRouter({ routes: createServerFunctionRoutes([
    { id: 'notes/list', path: '/_fn/notes/list', method: 'GET', parameters: [], live: () => ['notes'], handler: () => ['first'] },
    { id: 'notes/missing', path: '/_fn/notes/missing', method: 'GET', parameters: [], handler: () => error({ message: 'No such note' }, { status: 404 }) },
  ]) });
  const runtime = createDataRuntime({ baseURL: 'https://app.test', fetch: async (input, init) => router.fetch(new Request(input, init)) });
  runtimes.push(runtime);
  const call = (path: string) => runtime.$fetch<unknown>(path) as unknown as FetchResource<unknown>;
  const live = (path: string) => runWithDataRuntime(runtime, () => createStreamingSource<unknown>(path, {}, 'live')) as unknown as FetchResource<unknown>;
  return { call, live };
}

describe('a call to a server function the server no longer has', () => {
  it('reloads the page, and the call shows no failure while it goes', async () => {
    const renamed = page().call('/_fn/notes/renamed');
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(resourceController(renamed).snapshot).toMatchObject({ error: null, pending: true });
    expect(stored().get('aw:deploy-reload')).toBeDefined();
  });

  it('fails as usual right after that reload: the server never had it, and the page would reload forever', async () => {
    stored().set('aw:deploy-reload', String(Date.now() - 1_000));
    const renamed = page().call('/_fn/notes/renamed');
    await waitFor(() => expect(resourceController(renamed).snapshot.error?.status).toBe(404));
    expect(resourceController(renamed).snapshot.error?.message).toContain('this server has no server function at /_fn/notes/renamed');
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads again for a later deploy', async () => {
    stored().set('aw:deploy-reload', String(Date.now() - 60_000));
    page().call('/_fn/notes/renamed');
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it.each([
    ['has no storage', null],
    ['blocks storage, so reading it throws', 'blocked'],
  ] as const)('fails with the server\'s 404 where the page cannot remember reloading: a browser that %s', async (_name, held) => {
    storage = held;
    const renamed = page().call('/_fn/notes/renamed');
    await waitFor(() => expect(resourceController(renamed).snapshot.error?.status).toBe(404));
    expect(resourceController(renamed).snapshot.error?.message).toContain('this server has no server function');
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads for a live read sent on the shared connection, which the server refuses for it", async () => {
    page().live('/_fn/notes/renamed');
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });
});

describe('a server function that answers 404 itself', () => {
  it('is its answer: no reload', async () => {
    const missing = page().call('/_fn/notes/missing');
    await waitFor(() => expect(resourceController(missing).snapshot.error?.message).toBe('No such note'));
    expect(reload).not.toHaveBeenCalled();
  });
});
