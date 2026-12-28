import { noteActiveProviderRuntime, noteProviderRegistration, releaseActiveProviderRuntime } from './active-runtime';

/** One lifetime and settlement coordinator for the providers used by a runtime. */
export interface DataRuntimeProvider {
  readonly settleTimeoutMs: number;
  /** Its requests under way, and no others: this is asked after each evaluation of a page. */
  pending(): Iterable<Promise<unknown>>;
  /**
   * Set as the provider is registered; it calls this with each request it starts. Who follows the
   * requests then need not look through all of them for the new ones (`followDataRuntimeSources`).
   */
  started?: (work: Promise<unknown>) => void;
  clear(): void;
  /** Start over what is in use, dropping what is cached (`reloadData`). */
  reload?(): void;
}

interface Lifetime {
  providers: Set<DataRuntimeProvider>;
  disposers: Set<() => void>;
  progress: boolean;
  listeners: Set<() => void>;
  /** Told each request a provider starts (`DataRuntimeProvider.started`). */
  followers: Set<(work: Promise<unknown>) => void>;
  counted: boolean;
}

const lifetimes = new WeakMap<object, Lifetime>();

function lifetime(runtime: object): Lifetime {
  let current = lifetimes.get(runtime);
  if (current === undefined) {
    current = { providers: new Set(), disposers: new Set(), progress: false, listeners: new Set(), followers: new Set(), counted: false };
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
  noteProviderRegistration();
  const current = lifetime(runtime);
  if (!current.counted) {
    current.counted = true;
    noteActiveProviderRuntime();
  }
  const { providers, followers } = current;
  providers.add(provider);
  provider.started = (work) => {
    for (const follow of followers) follow(work);
  };
}

export function registerDataRuntimeDisposer(runtime: object, dispose: () => void): void {
  lifetime(runtime).disposers.add(dispose);
}

export function clearDataRuntimeSources(runtime: object): void {
  const current = lifetimes.get(runtime);
  if (current === undefined) return;
  // Include a provider installed by a cancellation callback during clearing.
  for (const provider of current.providers) provider.clear();
  for (const dispose of current.disposers) dispose();
  current.disposers.clear();
  if (current.counted) {
    current.counted = false;
    releaseActiveProviderRuntime();
  }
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
 * others. Each request is listened to once, as it starts, and one timer covers the whole budget: before
 * 2026-12-27 every look went through all the requests still under way, so a page whose requests ended
 * one by one looked at 5,149 for its 100.
 */
export interface DataRuntimeProgress {
  /** `progress` once a request ended, with whatever ended along with it; `idle` when none is left. */
  next(): Promise<'idle' | 'progress' | 'timeout'>;
  end(): void;
}

export function followDataRuntimeSources(runtime: object, timeoutMs: number): DataRuntimeProgress {
  const deadline = performance.now() + timeoutMs;
  const { providers, followers } = lifetime(runtime);
  const known = new WeakSet<Promise<unknown>>();
  /** Of those it was told of, how many have not ended. */
  let running = 0;
  let ended = 0;
  let wake: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const follow = (work: Promise<unknown>): void => {
    if (known.has(work)) return;
    known.add(work);
    running++;
    const over = (): void => {
      running--;
      ended++;
      wake?.();
    };
    work.then(over, over);
  };
  const followAll = (): boolean => {
    let waits = false;
    for (const provider of providers) {
      for (const work of provider.pending()) {
        waits = true;
        follow(work);
      }
    }
    return waits;
  };
  // Those under way already, and from here on each as it starts.
  followAll();
  followers.add(follow);
  /** Whether any request is under way. One that a provider did not tell of is found when no other is left. */
  const look = (): boolean => running > 0 ? dataRuntimeWaits(runtime) : followAll();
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
      followers.delete(follow);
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
