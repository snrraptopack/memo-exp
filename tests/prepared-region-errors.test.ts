import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import {
  cleanup, createApplicationRuntime, createPreparedRegion, getEntity, markDirty,
  mountRef, readPreparationScope, refAssign, register, runWithApplicationRuntime, setScheduler,
  type ApplicationRuntime,
} from '@auwla/runtime/testing';

describe('atomic range failure ownership', () => {
  let runtime: ApplicationRuntime;
  const inRuntime = <T>(run: () => T): T => runWithApplicationRuntime(runtime, run);
  beforeEach(() => {
    runtime = createApplicationRuntime('atomic-errors', { document });
    inRuntime(() => setScheduler(run => run()));
  });
  afterEach(() => { runtime.dispose(); document.body.replaceChildren(); });
  const text = (value: string) => ({ nodes: [document.createTextNode(value)], update() {} });

  it('rolls back a partial factory and retries with fresh owners, deduplicating clicks', async () => {
    let attempt = 0;
    const disposed = vi.fn();
    const ref = vi.fn();
    const cause = new Error('partial render');
    let retry!: () => Promise<void>;
    const region = inRuntime(() => createPreparedRegion(document.body, 'unit', () => {
      attempt++;
      register({ id: 'unit', parent: null, render() {} });
      cleanup('unit', disposed);
      cleanup('unit', mountRef(document.createElement('input'), refAssign(ref)));
      if (attempt === 1) throw cause;
      return text('Ready');
    }, () => text('Pending'), (error, again) => { expect(error).toMatchObject({ kind: 'crash', cause }); retry = again; return text('Failed'); }));
    expect(region.status).toBe('error');
    expect(runtime.state.registry.size).toBe(0);
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(ref).not.toHaveBeenCalled();
    const first = retry();
    expect(retry()).toBe(first);
    await first;
    expect(attempt).toBe(2);
    expect(region.status).toBe('active');
    expect(document.body.textContent).toBe('Ready');
    expect(ref).toHaveBeenCalledTimes(1);
    await retry(); // Retry captured by the retired error arm is inert.
    expect(attempt).toBe(2);
    region.dispose();
    expect(disposed).toHaveBeenCalledTimes(2);
  });

  it('handles a queued staged render failure and releases subscriptions before error UI', async () => {
    let status: 'pending' | 'error' = 'pending';
    let invalidate = () => {};
    const unsubscribe = vi.fn();
    const cause = new Error('download failed');
    const dependency = { key: {}, snapshot: () => ({ status, error: cause }),
      subscribe(run: () => void) { invalidate = run; return unsubscribe; } };
    const region = inRuntime(() => createPreparedRegion(document.body, 'unit', () => {
      const render = () => readPreparationScope('unit', 'read', () => {
        getEntity('unit')!.preparation!.consume(dependency);
        if (status === 'error') throw cause;
      });
      register({ id: 'unit', parent: null, render });
      render();
      return text('Hidden');
    }, () => text('Pending'), error => {
      expect(error).toMatchObject({ kind: 'crash', cause });
      expect(runtime.state.registry.size).toBe(0);
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      return text('Failed');
    }));
    status = 'error';
    expect(() => invalidate()).not.toThrow();
    expect(region.status).toBe('error');
    expect(document.body.textContent).toBe('Failed');
    region.dispose();
  });

  it('invalidates queued retry and lifecycle release when the region is abandoned', async () => {
    const create = vi.fn(() => { throw new Error('failed'); });
    let retry!: () => Promise<void>;
    const region = inRuntime(() => createPreparedRegion(document.body, 'unit', create, undefined,
      (_error, again) => { retry = again; return text('Failed'); }));
    const attempt = retry();
    region.dispose();
    await attempt;
    expect(create).toHaveBeenCalledTimes(1);
    expect(document.body.childNodes).toHaveLength(0);
    await retry();
    expect(create).toHaveBeenCalledTimes(1);
  });

  /** A draft whose one entity reads a request whose status the test sets, then announces. Without `showsErrors` it has no error arm. */
  function requestDraft(showsErrors = true, unshown?: (cause: unknown, retry: () => Promise<void>) => void) {
    let status: 'pending' | 'error' | 'ready' = 'pending';
    let announce = () => {};
    const cause = new Error('offline');
    const dependency = { key: {}, snapshot: () => ({ status, error: cause }),
      subscribe(run: () => void) { announce = run; return () => {}; } };
    const disposed = vi.fn();
    let creates = 0;
    let retry!: () => Promise<void>;
    const region = inRuntime(() => createPreparedRegion(document.body, 'unit', () => {
      creates++;
      const render = () => readPreparationScope('unit', 'read', () => {
        getEntity('unit')!.preparation!.consume(dependency);
      });
      register({ id: 'unit', parent: null, render });
      cleanup('unit', disposed);
      render();
      return text('Ready');
    }, () => text('Pending'), showsErrors ? (_error, again) => { retry = again; return text('Failed'); } : undefined, unshown));
    /** The request's new status, announced; its consequences run in later microtasks. */
    const set = (next: typeof status) => {
      status = next;
      inRuntime(() => announce());
    };
    const settle = async (next: typeof status) => {
      set(next);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    // A retry sends the request again: the new attempt finds it pending.
    const retryRequest = () => { status = 'pending'; return retry(); };
    return { region, set, settle, disposed, creates: () => creates, retry: retryRequest };
  }

  it('goes on saying that it waits where nothing is written for a failed request, and asks again when told to', async () => {
    let askAgain!: () => Promise<void>;
    const unshown = vi.fn((_cause: unknown, retry: () => Promise<void>) => { askAgain = retry; });
    const draft = requestDraft(false, unshown);
    await draft.settle('error');
    expect(draft.region.status).toBe('error');
    expect(document.body.textContent).toBe('Pending');
    expect(unshown).toHaveBeenCalledTimes(1);
    draft.set('pending');
    void askAgain().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.body.textContent).toBe('Pending');
    await draft.settle('ready');
    expect(document.body.textContent).toBe('Ready');
    draft.region.dispose();
    expect(document.body.childNodes).toHaveLength(0);
  });

  it('says again that it waits where its request fails after it was shown', async () => {
    const draft = requestDraft(false, () => {});
    // `check` inserts the ready draft and queues its activation; the request fails before that runs.
    draft.set('ready');
    await draft.settle('error');
    expect(document.body.textContent).toBe('Pending');
    draft.region.dispose();
  });

  it('keeps a draft that failed on a request, and waits again once the request changes', async () => {
    const draft = requestDraft();
    await draft.settle('error');
    expect(draft.region.status).toBe('error');
    expect(document.body.textContent).toBe('Failed');
    // The draft and its instances stay prepared; new inputs prepare it again in place.
    expect(draft.disposed).not.toHaveBeenCalled();
    inRuntime(() => { draft.region.update(); draft.region.restart(); });
    expect(draft.region.status).toBe('error');
    expect(draft.creates()).toBe(1);
    // A changed or refreshed request ends the failure: the same draft waits, then publishes.
    await draft.settle('pending');
    expect(draft.region.status).toBe('pending');
    expect(document.body.textContent).toBe('Pending');
    await draft.settle('ready');
    expect(draft.region.status).toBe('active');
    expect(document.body.textContent).toBe('Ready');
    expect(draft.creates()).toBe(1);
    draft.region.dispose();
    expect(draft.disposed).toHaveBeenCalledTimes(1);
  });

  it('shows a kept draft again when it failed between insertion and activation', async () => {
    // `check` inserts the ready draft and queues its activation; the request fails before that runs.
    const draft = requestDraft();
    draft.set('ready');
    await Promise.resolve();
    draft.set('error');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(draft.region.status).toBe('error');
    expect(document.body.textContent).toBe('Failed');
    await draft.settle('ready');
    expect(draft.region.status).toBe('active');
    expect(document.body.textContent).toBe('Ready');
    expect(draft.creates()).toBe(1);
    draft.region.dispose();
  });

  it('shows the error of a request that still fails when the one shown recovers', async () => {
    const requests = ['first', 'second'].map((name) => {
      const request = { status: 'pending' as 'pending' | 'error' | 'ready', announce: () => {} };
      const cause = new Error(`${name} failed`);
      const dependency = { key: {}, snapshot: () => ({ status: request.status, error: cause }),
        subscribe(run: () => void) { request.announce = run; return () => {}; } };
      return { request, dependency };
    });
    const region = inRuntime(() => createPreparedRegion(document.body, 'unit', () => {
      const render = () => readPreparationScope('unit', 'read', () => {
        for (const { dependency } of requests) getEntity('unit')!.preparation!.consume(dependency);
      });
      register({ id: 'unit', parent: null, render });
      render();
      return text('Ready');
    }, () => text('Pending'), (error) => text((error as { cause: Error }).cause.message)));
    const settle = async (index: number, status: 'error' | 'ready') => {
      requests[index]!.request.status = status;
      inRuntime(() => requests[index]!.request.announce());
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    await settle(0, 'error');
    await settle(1, 'error');
    expect(document.body.textContent).toBe('first failed');
    await settle(0, 'ready');
    expect(region.status).toBe('error');
    expect(document.body.textContent).toBe('second failed');
    await settle(1, 'ready');
    expect(document.body.textContent).toBe('Ready');
    region.dispose();
  });

  it('releases a kept draft on retry and starts over', async () => {
    const draft = requestDraft();
    await draft.settle('error');
    const attempt = draft.retry();
    await draft.settle('ready');
    await attempt;
    expect(draft.disposed).toHaveBeenCalledTimes(1);
    expect(draft.creates()).toBe(2);
    expect(document.body.textContent).toBe('Ready');
    draft.region.dispose();
  });

  it('remounts an owned committed slot after a render crash without disposing a sibling', async () => {
    let crash = false;
    let creates = 0;
    inRuntime(() => register({ id: 'sibling', parent: null, render() {} }));
    const region = inRuntime(() => createPreparedRegion(document.body, 'unit', () => {
      creates++;
      register({ id: 'unit', parent: null, render() { if (crash) throw new Error('crash'); } });
      return text('Ready');
    }, undefined, () => text('Failed')));
    if ('settled' in region) await region.settled;
    crash = true;
    inRuntime(() => markDirty('unit'));
    expect(region.status).toBe('error');
    expect(document.body.textContent).toBe('Failed');
    expect(inRuntime(() => getEntity('sibling'))).toBeDefined();
    crash = false;
    if ('retry' in region) await region.retry!();
    expect(creates).toBe(2);
    expect(document.body.textContent).toBe('Ready');
    region.dispose();
  });
});
