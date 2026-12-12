/** Render readiness on disposal (`src/render-readiness.ts`). */
import { expect, it } from 'bun:test';
import { createApplicationRuntime, runInApplicationRuntime } from '../src/kernel';
import { collectRenderReadiness, noteRenderReadiness } from '../src/render-readiness';

/** Counts the `DOMException`s `run` builds. */
function exceptionsBuilt(run: () => void): number {
  const Native = globalThis.DOMException;
  let made = 0;
  globalThis.DOMException = class extends Native {
    constructor(...args: ConstructorParameters<typeof DOMException>) {
      super(...args);
      made++;
    }
  } as typeof DOMException;
  try {
    run();
  } finally {
    globalThis.DOMException = Native;
  }
  return made;
}

it('rejects every publication still waiting when its runtime is disposed, with one error', async () => {
  const runtime = createApplicationRuntime();
  const publish = () => runInApplicationRuntime(runtime, () => collectRenderReadiness(() => {
    noteRenderReadiness(new Promise<void>(() => {}));
  }))!;
  const first = publish();
  const second = publish();
  expect(exceptionsBuilt(() => runtime.dispose())).toBe(1);
  const failures = await Promise.all([first, second].map((ready) => ready.then(() => null, (error: unknown) => error)));
  expect(failures[0]).toBeInstanceOf(DOMException);
  expect((failures[0] as DOMException).name).toBe('AbortError');
  expect(failures[1]).toBe(failures[0]);
});

it('builds no abort error when a runtime that published nothing is disposed', () => {
  // Since 2026-12-12 the error is made for a waiting publication only, so a server render that
  // publishes nothing builds none when it ends.
  const runtime = createApplicationRuntime();
  runInApplicationRuntime(runtime, () => collectRenderReadiness(() => {}));
  expect(exceptionsBuilt(() => runtime.dispose())).toBe(0);
});
