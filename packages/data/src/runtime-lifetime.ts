/** One lifetime and settlement coordinator for the providers used by a runtime. */
export interface DataRuntimeProvider {
  readonly settleTimeoutMs: number;
  pending(): Iterable<Promise<unknown>>;
  clear(): void;
  /** Start over what is in use, dropping what is cached (`reloadData`). */
  reload?(): void;
}

interface Lifetime {
  providers: Set<DataRuntimeProvider>;
  disposers: Set<() => void>;
  progress: boolean;
  listeners: Set<() => void>;
}

const lifetimes = new WeakMap<object, Lifetime>();

function lifetime(runtime: object): Lifetime {
  let current = lifetimes.get(runtime);
  if (current === undefined) {
    current = { providers: new Set(), disposers: new Set(), progress: false, listeners: new Set() };
    lifetimes.set(runtime, current);
  }
  return current;
}

/** A streamed value can advance rendering before its finite request completes. */
export function notifyDataRuntimeProgress(runtime: object): void {
  const current = lifetime(runtime); current.progress = true;
  for (const listener of [...current.listeners]) listener();
}

export function registerDataRuntimeProvider(runtime: object, provider: DataRuntimeProvider): void {
  lifetime(runtime).providers.add(provider);
}

export function registerDataRuntimeDisposer(runtime: object, dispose: () => void): void {
  lifetime(runtime).disposers.add(dispose);
}

export function clearDataRuntimeSources(runtime: object): void {
  const current = lifetime(runtime);
  // Include a provider installed by a cancellation callback during clearing.
  for (const provider of current.providers) provider.clear();
  for (const dispose of current.disposers) dispose();
  current.disposers.clear();
}

/**
 * Every provider starts over what is in use (`reloadData`). Unlike `clear`, which ends a
 * runtime (a server request, a cancelled hydration, a test), the runtime stays in use.
 */
export function reloadDataRuntimeSources(runtime: object): void {
  for (const provider of [...lifetime(runtime).providers]) provider.reload?.();
}

export async function settleDataRuntimeSources(runtime: object, timeoutMs?: number): Promise<boolean> {
  const start = Date.now();
  while (true) {
    // Resource completion and derived callbacks can enqueue another provider.
    await Promise.resolve();
    await Promise.resolve();
    const pending: Promise<unknown>[] = [];
    let remaining = Infinity;
    for (const provider of lifetime(runtime).providers) {
      let hasWork = false;
      for (const work of provider.pending()) {
        hasWork = true;
        pending.push(work);
      }
      if (!hasWork) continue;
      const budget = (timeoutMs ?? provider.settleTimeoutMs) - (Date.now() - start);
      if (budget <= 0) return false;
      remaining = Math.min(remaining, budget);
    }
    if (pending.length === 0) return true;
    let left = pending.length;
    let done: (() => void) | undefined;
    const settled = (): void => { if (--left === 0) done?.(); };
    for (const work of pending) work.then(settled, settled);
    // What comes from memory is here before the host does anything else, and needs no timer.
    for (let turn = 0; turn < TURNS_WITHOUT_TIMER && left > 0; turn++) await null;
    if (left === 0) continue;
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, remaining);
      done = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}

/** Whether any request is under way: a page written as text looks after each evaluation. */
export function dataRuntimeWaits(runtime: object): boolean {
  for (const provider of lifetime(runtime).providers) {
    for (const _work of provider.pending()) return true;
  }
  return false;
}

/** A server function that waits for nothing answers its page in about ten. */
const TURNS_WITHOUT_TIMER = 32;

/**
 * Wait for the next settled unit of provider work. Streaming SSR publishes
 * after each one instead of once the runtime is quiescent.
 */
export async function nextDataRuntimeSettlement(
  runtime: object,
  budgetMs: number,
): Promise<'idle' | 'progress' | 'timeout'> {
  // Resource completion and derived callbacks can enqueue another provider.
  await Promise.resolve();
  await Promise.resolve();
  const pending = [...lifetime(runtime).providers].flatMap(provider => [...provider.pending()]);
  if (pending.length === 0) return 'idle';
  const current = lifetime(runtime);
  if (current.progress) { current.progress = false; return 'progress'; }
  if (budgetMs <= 0) return 'timeout';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let progress: (() => void) | undefined;
  try {
    return await Promise.race([
      ...pending.map(work => work.then(() => 'progress' as const, () => 'progress' as const)),
      new Promise<'progress'>(resolve => {
        progress = () => { current.progress = false; resolve('progress'); };
        current.listeners.add(progress);
      }),
      new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), budgetMs); }),
    ]);
  } finally {
    clearTimeout(timer);
    if (progress) current.listeners.delete(progress);
  }
}
