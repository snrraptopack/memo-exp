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

/**
 * The requests of a runtime as they end, for a page written as text: it is evaluated again once some
 * have, which can show more of it and start the requests that part makes, without waiting for the
 * others. Each request is listened to once, and one timer covers the whole budget.
 */
export interface DataRuntimeProgress {
  /** `progress` once a request ended, with whatever ended along with it; `idle` when none is left. */
  next(): Promise<'idle' | 'progress' | 'timeout'>;
  end(): void;
}

export function followDataRuntimeSources(runtime: object, timeoutMs: number): DataRuntimeProgress {
  const deadline = performance.now() + timeoutMs;
  /** Each request heard of, and whether it ended. */
  const known = new Map<Promise<unknown>, boolean>();
  let running = 0;
  let ended = 0;
  let wake: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Whether any request is under way. Those new since the last look are followed from here on. */
  const look = (): boolean => {
    let waits = false;
    for (const provider of lifetime(runtime).providers) {
      for (const work of provider.pending()) {
        waits = true;
        if (known.has(work)) continue;
        known.set(work, false);
        running++;
        const over = (): void => {
          known.set(work, true);
          running--;
          ended++;
          wake?.();
        };
        work.then(over, over);
      }
    }
    return waits;
  };
  /** What comes from memory is here before the host does anything else, and needs no timer. */
  const turns = async (): Promise<void> => {
    for (let turn = 0; turn < TURNS_WITHOUT_TIMER && running > 0; turn++) await null;
  };

  return {
    async next() {
      for (;;) {
        // Resource completion and derived callbacks can enqueue another request.
        await Promise.resolve();
        await Promise.resolve();
        if (!look()) {
          if (ended === 0) return 'idle';
          ended = 0;
          return 'progress';
        }
        await turns();
        if (ended === 0 && running > 0) {
          const left = deadline - performance.now();
          if (left <= 0) return 'timeout';
          await new Promise<void>((resolve) => {
            wake = resolve;
            timer ??= setTimeout(() => wake?.(), left);
          });
          wake = null;
          if (ended === 0) return 'timeout';
          // Others can end in the same turn of the host, and one evaluation shows them all.
          await turns();
        }
        if (ended > 0) {
          ended = 0;
          return 'progress';
        }
      }
    },
    end() {
      wake = null;
      clearTimeout(timer);
    },
  };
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
