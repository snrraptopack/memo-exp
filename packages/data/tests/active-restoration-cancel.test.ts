/**
 * Regression tests for lazy-loaded streaming data restoration cancellation.
 *
 * Kept in its own file so `active-restoration.ts`'s module-scoped `streamModule`
 * starts `null` and genuinely exercises the async `import('./lazy-transport')`
 * queue + `cancelHydration()` race.
 */
import { describe, expect, it, vi } from 'bun:test';
import { getExtensionStore } from '@auwla/runtime';
import { installActiveDataRestoration } from '../src/active-restoration';
import { runWithDataRuntime } from '../src/active-runtime';
import { exposeDataRuntime } from '../src/client';
import { enableDataRestoration } from '../src/restoration';
import { createCoreDataRuntime, fetchRestorationForRuntime } from '../src/runtime-core';
import type { RestoredFetchStoreInternal } from '../src/restoration-shared';
import type { SerializedDataState } from '../src/types';

interface ActiveDataRuntimeBridge {
  restoreState?(state: unknown): void;
  completeHydration?(): void;
  cancelHydration?(): void;
  deliverStreamedState?(state: unknown): void;
  endStream?(): void;
}

async function makeSerializedState(url: string, body: unknown): Promise<SerializedDataState> {
  const server = exposeDataRuntime(createCoreDataRuntime({
    fetch: vi.fn(async () => Response.json(body)),
  }));
  server.$fetch(url);
  await server.settle();
  const state = server.serializeState();
  server.clear();
  return state;
}

describe('active data restoration cancellation during lazy stream import', () => {
  it('drops queued streamed state when hydration is cancelled before lazy-transport resolves', async () => {
    installActiveDataRestoration();
    const bridge = getExtensionStore<ActiveDataRuntimeBridge>('aw:data-runtime-active', () => ({}));
    const staleState = await makeSerializedState('/api/stale', { value: 'stale' });
    const freshFetch = vi.fn(async () => Response.json({ value: 'network' }));
    const client = enableDataRestoration(createCoreDataRuntime({ fetch: freshFetch }));

    try {
      runWithDataRuntime(client, () => {
        // Seed a streamed pending shell, queue a streamed delivery before `lazy-transport`
        // finishes loading, and immediately cancel hydration.
        bridge.restoreState!({
          ...staleState,
          sources: staleState.sources.map(r => ({ ...r, snapshot: { status: 'pending', streamed: true } })),
        });
        bridge.deliverStreamedState!(staleState);
        bridge.endStream!();
        bridge.cancelHydration!();
      });

      // Allow the lazy `import('./lazy-transport')` promise chain to settle.
      await new Promise(resolve => setTimeout(resolve, 25));

      const restoration = fetchRestorationForRuntime(client) as RestoredFetchStoreInternal | undefined;
      expect(restoration?.restoreRecords.size ?? 0).toBe(0);

      // A subsequent `$fetch` must hit the network rather than restoring cancelled streamed data.
      const res = client.$fetch<{ value: string }>('/api/stale');
      await client.settle();
      expect(freshFetch).toHaveBeenCalledTimes(1);
      expect(res.data).toEqual({ value: 'network' });
    } finally {
      client.clear();
    }
  });

  it('drops queued streamed state if runtime.clear() runs before lazy-transport resolves', async () => {
    // Exercise the case where a second runtime queues a delivery and clears directly
    // (covers both pre-load and post-load correctness).
    installActiveDataRestoration();
    const bridge = getExtensionStore<ActiveDataRuntimeBridge>('aw:data-runtime-active', () => ({}));
    const state = await makeSerializedState('/api/direct-clear', { value: 'old' });
    const client = enableDataRestoration(createCoreDataRuntime({
      fetch: vi.fn(async () => Response.json({ value: 'fresh' })),
    }));
    try {
      runWithDataRuntime(client, () => {
        bridge.restoreState!({
          ...state,
          sources: state.sources.map(r => ({ ...r, snapshot: { status: 'pending', streamed: true } })),
        });
        bridge.deliverStreamedState!(state);
        client.clear();
      });
      await new Promise(resolve => setTimeout(resolve, 10));
      const restoration = fetchRestorationForRuntime(client) as RestoredFetchStoreInternal | undefined;
      expect(restoration?.restoreRecords.size ?? 0).toBe(0);
    } finally {
      client.clear();
    }
  });
});
