/**
 * `queueMicrotask` on Lynx's main thread (`lynx/web-platform/microtasks.ts`): Lynx runs every waiting promise job as a
 * callback of its own ends, in the middle of the function that asked an element something.
 */
import { expect, it } from 'bun:test';
import { webMicrotasks } from '../../lynx/web-platform/microtasks';

/** A Lynx that answers right there and then runs the promise jobs, which only stand in for the engine's. */
function lynx() {
  const jobs: (() => void)[] = [];
  const own = Promise.resolve;
  const runJobs = (): void => {
    for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) job();
  };
  const during = (body: () => void): void => {
    Promise.resolve = (() => ({ then: (run: () => void) => { jobs.push(run); } })) as never;
    try {
      body();
    } finally {
      Promise.resolve = own;
    }
  };
  const ask = (answered: (width: number) => void): string => {
    answered(320);
    runJobs();
    return 'asked';
  };
  return { ask, runJobs, during };
}

it('runs what is queued after the code that asks an element something, not in the middle of it', () => {
  const engine = lynx();
  engine.during(() => {
    const page = webMicrotasks(engine.ask as never) as unknown as { queueMicrotask: typeof queueMicrotask; ask: typeof engine.ask };
    const order: string[] = [];
    page.queueMicrotask(() => order.push('first'));
    page.queueMicrotask(() => order.push('second'));
    order.push(page.ask((width) => { order.push(`${width}`); }));
    order.push(page.ask(() => { page.queueMicrotask(() => order.push('third')); }));
    order.push('end of the turn');
    engine.runJobs();
    expect(order).toEqual(['320', 'asked', 'asked', 'end of the turn', 'first', 'second', 'third']);
  });
});

it('waits for the outermost question, also where one throws', () => {
  const engine = lynx();
  engine.during(() => {
    const page = webMicrotasks(engine.ask as never) as unknown as { queueMicrotask: typeof queueMicrotask; ask: typeof engine.ask };
    const order: string[] = [];
    page.queueMicrotask(() => order.push('queued'));
    expect(() => page.ask(() => {
      page.ask(() => order.push('within'));
      order.push('after within');
      throw new Error('no answer');
    })).toThrow('no answer');
    order.push('end of the turn');
    engine.runJobs();
    expect(order).toEqual(['within', 'after within', 'end of the turn', 'queued']);
  });
});
