/**
 * `reloadData()`: after signing in as someone else without a page load, everything loaded belongs
 * to the person signed in before (FINALIZE G1.23). Every reader in use loads again from no data,
 * cached data is forgotten, and `clear()`, which ends a runtime, still starts nothing.
 */
import { waitFor, type FetchStub } from '../../../test-support/helpers';
import { afterEach, describe, expect, it, vi } from 'bun:test';
import { createDataRuntime, reloadData, setActiveDataRuntime } from '../src';
import { disposeFetchResource } from '../src/internal';

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
}

/** A server that answers with whoever is signed in now. */
function signedIn() {
  const server = { who: 'ana' };
  const fetcher = vi.fn(async () => json({ name: server.who }));
  const runtime = createDataRuntime({ fetch: fetcher as FetchStub });
  setActiveDataRuntime(runtime);
  return { server, fetcher, runtime };
}

afterEach(() => {
  setActiveDataRuntime(null);
});

describe('reloadData', () => {
  it('loads every reader on screen again, showing no data until the new answer', async () => {
    const { server, fetcher, runtime } = signedIn();
    const header = runtime.$fetch<{ name: string }>('/me');
    const menu = runtime.$fetch<{ name: string }>('/me');
    await waitFor(() => expect(header.data?.name).toBe('ana'));
    expect(fetcher).toHaveBeenCalledTimes(1);

    server.who = 'ben';
    reloadData();
    // The previous person's data is gone at once, not shown while the new one loads.
    expect(header.data).toBeUndefined();
    expect(header.status).toBe('pending');
    expect(menu.data).toBeUndefined();
    await waitFor(() => expect(header.data?.name).toBe('ben'));
    expect(menu.data?.name).toBe('ben');
    // The two readers of one request still share it.
    expect(fetcher).toHaveBeenCalledTimes(2);
    runtime.clear();
  });

  it('forgets data cached for the app, without loading what nothing reads', async () => {
    const { server, fetcher, runtime } = signedIn();
    const cache = { scope: 'app' as const };
    const first = runtime.$fetch<{ name: string }>('/orders', { cache });
    await waitFor(() => expect(first.data?.name).toBe('ana'));
    disposeFetchResource(first);

    server.who = 'ben';
    reloadData();
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Coming back to the page asks again, instead of showing the first person's orders.
    const again = runtime.$fetch<{ name: string }>('/orders', { cache });
    expect(again.data).toBeUndefined();
    await waitFor(() => expect(again.data?.name).toBe('ben'));
    expect(fetcher).toHaveBeenCalledTimes(2);
    runtime.clear();
  });

  it('runs a read again through its operation', async () => {
    const { server, runtime } = signedIn();
    const load = () => Promise.resolve(server.who);
    const read = runtime.$read(load(), load);
    await waitFor(() => expect(read.data).toBe('ana'));

    server.who = 'ben';
    reloadData();
    expect(read.data).toBeUndefined();
    expect(read.pending).toBe(true);
    await waitFor(() => expect(read.data).toBe('ben'));
    runtime.clear();
  });

  it('starts nothing for a disposed reader, a paused one, or after clear()', async () => {
    const { fetcher, runtime } = signedIn();
    const gone = runtime.$fetch('/gone');
    const paused = runtime.$fetch(null);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    disposeFetchResource(gone);

    reloadData();
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(paused.status).toBe('idle');

    // `clear()` ends a runtime (a server request, a test): its readers stay idle.
    const shown = runtime.$fetch('/shown');
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    runtime.clear();
    await Promise.resolve();
    expect(shown.status).toBe('idle');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('tells the packages that start over with it, such as the router', () => {
    const { runtime } = signedIn();
    const listeners = (globalThis as Record<symbol, Set<() => void>>)[Symbol.for('auwla.data-reload')] ??= new Set();
    const heard = vi.fn();
    listeners.add(heard);
    reloadData();
    listeners.delete(heard);
    expect(heard).toHaveBeenCalledTimes(1);
    runtime.clear();
  });
});
