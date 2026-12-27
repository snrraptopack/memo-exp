import { waitFor, type FetchStub } from '../../../test-support/helpers';
import { describe, expect, it, vi } from 'bun:test';
import { createDataRuntime, getActiveDataRuntime, runWithDataRuntime } from '../src';
import { subscribeFetchResource } from '../src/resource';
import { dataRuntimeWaits, followDataRuntimeSources, registerDataRuntimeProvider } from '../src/runtime-lifetime';
import type { FetchResource } from '../src';

/** `followDataRuntimeSources`, which a page written as text asks after each evaluation. */
describe('following the requests of a page', () => {
  /** A provider of `count` requests that end one by one, and how many it was asked to go through. */
  function provider(count: number) {
    const runtime = {};
    const requests = Array.from({ length: count }, () => Promise.withResolvers<void>());
    const active = new Set(requests.map(({ promise }) => promise));
    const given = {
      settleTimeoutMs: 5000, seen: 0, started: undefined as ((work: Promise<unknown>) => void) | undefined,
      clear() { active.clear(); },
      *pending() {
        for (const work of active) {
          given.seen++;
          yield work;
        }
      },
    };
    registerDataRuntimeProvider(runtime, given);
    const end = (request: PromiseWithResolvers<void>) => {
      active.delete(request.promise);
      request.resolve();
    };
    return { runtime, requests, active, given, end };
  }

  it('looks at each request a few times, however many there are', async () => {
    for (const count of [10, 100, 500]) {
      const { runtime, requests, given, end } = provider(count);
      const progress = followDataRuntimeSources(runtime, 5000);
      for (const request of requests) {
        const step = progress.next();
        // It is listening by then.
        for (let turn = 0; turn < 3; turn++) await null;
        end(request);
        expect(await step).toBe('progress');
        dataRuntimeWaits(runtime);
      }
      expect(await progress.next()).toBe('idle');
      progress.end();
      // 125,749 for 500 before 2026-12-27.
      expect(given.seen).toBeLessThanOrEqual(3 * count);
    }
  });

  it('hears of requests that start later, whether the provider says so or not', async () => {
    for (const says of [true, false]) {
      const { runtime, requests: [first], active, given, end } = provider(1);
      const progress = followDataRuntimeSources(runtime, 5000);
      const later = Promise.withResolvers<void>();
      const step = progress.next();
      active.add(later.promise);
      if (says) given.started!(later.promise);
      end(first!);
      expect(await step).toBe('progress');
      const next = progress.next();
      setTimeout(() => end(later), 1);
      expect(await next).toBe('progress');
      expect(await progress.next()).toBe('idle');
      progress.end();
    }
  });

  it('does not wait for a request that was given up and never ends', async () => {
    const { runtime, requests: [given, up], active, end } = provider(2);
    const progress = followDataRuntimeSources(runtime, 5000);
    end(given!);
    expect(await progress.next()).toBe('progress');
    active.delete(up!.promise);
    expect(await progress.next()).toBe('idle');
    progress.end();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe('data runtime provider settlement', () => {
  it('waits for a promise read started by a fetch completion', async () => {
    const response = deferred<Response>();
    const later = deferred<string>();
    const runtime = createDataRuntime({ fetch: (() => response.promise) as FetchStub });
    const fetched = runtime.$fetch('/user');
    let read: FetchResource<string> | undefined;
    const unsubscribe = subscribeFetchResource(fetched, snapshot => {
      if (snapshot.status === 'success' && read === undefined) read = runtime.$read(later.promise);
    });
    let finished = false;
    const settlement = runtime.settle(2000).then(result => { finished = true; return result; });
    try {
      response.resolve(Response.json({ name: 'Ada' }));
      await waitFor(() => expect(read?.pending).toBe(true));
      expect(finished).toBe(false);
      later.resolve('Complete');
      await expect(settlement).resolves.toBe(true);
      expect(read?.data).toBe('Complete');
    } finally {
      later.resolve('Complete');
      unsubscribe();
      runtime.clear();
    }
  });

  it('waits for a fetch started by a promise read completion', async () => {
    const initial = deferred<string>();
    const response = deferred<Response>();
    const runtime = createDataRuntime({ fetch: (() => response.promise) as FetchStub });
    const read = runtime.$read(initial.promise);
    let fetched: FetchResource<unknown> | undefined;
    const unsubscribe = subscribeFetchResource(read, snapshot => {
      if (snapshot.status === 'success' && fetched === undefined) fetched = runtime.$fetch('/user');
    });
    let finished = false;
    const settlement = runtime.settle(2000).then(result => { finished = true; return result; });
    try {
      initial.resolve('Start');
      await waitFor(() => expect(fetched?.pending).toBe(true));
      expect(finished).toBe(false);
      response.resolve(Response.json({ name: 'Ada' }));
      await expect(settlement).resolves.toBe(true);
      expect(fetched?.data).toEqual({ name: 'Ada' });
    } finally {
      response.resolve(Response.json({ name: 'Ada' }));
      unsubscribe();
      runtime.clear();
    }
  });

  it('keeps runtime identity, isolates reads and reuses a cleared boundary', async () => {
    const left = createDataRuntime();
    const right = createDataRuntime();
    const old = deferred<string>();
    const stale = left.$read(old.promise);
    const other = right.$read(Promise.resolve('Right'));
    expect(runWithDataRuntime(left, () => getActiveDataRuntime())).toBe(left);
    left.clear();
    const current = left.$read(Promise.resolve('Left'));
    old.resolve('Stale');
    await expect(left.settle()).resolves.toBe(true);
    await expect(right.settle()).resolves.toBe(true);
    expect(stale.data).toBeUndefined();
    expect(current.data).toBe('Left');
    expect(other.data).toBe('Right');
    left.clear();
    right.clear();
  });

  it('times out pending work and clears its deadline timer', async () => {
    vi.useFakeTimers();
    const later = deferred<string>();
    const runtime = createDataRuntime();
    runtime.$read(later.promise);
    try {
      const settlement = runtime.settle(25);
      vi.advanceTimersByTime(25);
      await Promise.resolve();
      await expect(settlement).resolves.toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      later.resolve('Done');
      await expect(runtime.settle(25)).resolves.toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      later.resolve('Done');
      runtime.clear();
      vi.useRealTimers();
    }
  });
});
