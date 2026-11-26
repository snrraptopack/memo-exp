/**
 * The scheduled checks of a live function's `refresh`, shared: readers with one identity
 * (`live-refresh-identity.ts`) wait on one timer, one of them runs the read, and all of them
 * get its result. The read after a change is shared in the same way (`LiveRefreshPool.read`).
 */
import type { LiveHub, LiveQueryValue } from './live';

export interface RefreshValue {
  readonly kind: 'value';
  readonly frame: LiveQueryValue;
  readonly json: string | undefined;
  readonly interval: number | undefined;
}

/** `retry`: nothing to deliver this time. `separate`: the result answers only one reader. */
export type RefreshSample = RefreshValue | { readonly kind: 'retry' } | { readonly kind: 'separate' };

export interface LiveRefreshReader {
  identity(): string | undefined;
  check(signal: AbortSignal): Promise<RefreshSample>;
  receive(value: RefreshValue): void;
  fail(error: unknown): void;
  /** The group can't answer this reader any more. `checked` is its own result, if it ran the check. */
  separate(checked?: RefreshValue): void;
}

export interface LiveRefreshScope {
  readonly pool: LiveRefreshPool;
  readonly identity: () => string | undefined;
  /** Runs a check whose result goes to every reader of the group. */
  run<T>(work: () => T): T;
}

interface SharedRead {
  readonly controller: AbortController;
  readonly promise: Promise<unknown>;
  waiters: number;
}

/** One pool per generated function, with separate groups within each live hub. */
export class LiveRefreshPool {
  private readonly hubs = new WeakMap<LiveHub, Map<string, LiveRefreshGroup>>();
  private readonly reads = new WeakMap<LiveHub, Map<string, SharedRead>>();

  /**
   * The read after a change, shared by the readers with one identity that ask for the same
   * revision: the first starts it, the others wait for its result. It stops when none still waits.
   */
  read(hub: LiveHub, identity: string, revision: number, start: (signal: AbortSignal) => Promise<unknown>, signal: AbortSignal): Promise<unknown> {
    let reads = this.reads.get(hub);
    if (reads === undefined) {
      reads = new Map();
      this.reads.set(hub, reads);
    }
    const owned = reads;
    const key = `${revision}\n${identity}`;
    let shared = owned.get(key);
    if (shared === undefined || shared.controller.signal.aborted) {
      const controller = new AbortController();
      const entry: SharedRead = {
        controller,
        waiters: 0,
        promise: Promise.resolve().then(() => start(controller.signal)).finally(() => {
          if (owned.get(key) === entry) owned.delete(key);
        }),
      };
      entry.promise.catch(() => {});
      owned.set(key, entry);
      shared = entry;
    }
    const joined = shared;
    joined.waiters++;
    const leave = (): void => {
      if (--joined.waiters > 0) return;
      joined.controller.abort(signal.reason);
      if (owned.get(key) === joined) owned.delete(key);
    };
    signal.addEventListener('abort', leave, { once: true });
    return joined.promise.finally(() => signal.removeEventListener('abort', leave));
  }

  join(hub: LiveHub, identity: string, interval: number | undefined, reader: LiveRefreshReader): () => void {
    let groups = this.hubs.get(hub);
    if (groups === undefined) {
      groups = new Map();
      this.hubs.set(hub, groups);
    }
    let group = groups.get(identity);
    if (group === undefined) {
      const ownedGroups = groups;
      group = new LiveRefreshGroup(identity, () => { ownedGroups.delete(identity); });
      groups.set(identity, group);
    }
    return group.join(reader, interval);
  }
}

class LiveRefreshGroup {
  private readonly readers = new Set<LiveRefreshReader>();
  private interval: number | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: AbortController | undefined;
  private joinedInterval: number | undefined;

  constructor(private readonly identity: string, private readonly release: () => void) {}

  join(reader: LiveRefreshReader, interval: number | undefined): () => void {
    this.readers.add(reader);
    // A new subscription must not push the next scheduled check further away.
    if (this.interval === undefined) this.interval = interval;
    if (this.running !== undefined && interval !== undefined) this.joinedInterval = interval;
    this.arm();
    return () => this.remove(reader);
  }

  private remove(reader: LiveRefreshReader): void {
    if (!this.readers.delete(reader) || this.readers.size > 0) return;
    clearTimeout(this.timer);
    this.running?.abort();
    this.release();
  }

  private arm(): void {
    if (this.readers.size === 0 || this.interval === undefined || this.timer !== undefined || this.running !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.check();
    }, this.interval);
  }

  private matching(reader: LiveRefreshReader): boolean {
    if (!this.readers.has(reader)) return false;
    if (reader.identity() === this.identity) return true;
    this.remove(reader);
    reader.separate();
    return false;
  }

  private async check(): Promise<void> {
    // A middleware or handler may change request-local data during the stream.
    const readers = [...this.readers].filter(reader => this.matching(reader));
    const owner = readers[0];
    if (owner === undefined) return;

    const running = new AbortController();
    this.running = running;
    try {
      const sample = await owner.check(running.signal);
      if (running.signal.aborted || sample.kind === 'retry') return;

      const ownerMatches = owner.identity() === this.identity;
      if (sample.kind === 'separate' || !ownerMatches) {
        for (const reader of [...this.readers]) {
          this.remove(reader);
          // The selected handler can always answer its own reader.
          if (reader === owner && sample.kind === 'value') {
            reader.receive(sample);
            reader.separate(sample);
          } else {
            reader.separate();
          }
        }
        return;
      }

      this.interval = sample.interval ?? this.joinedInterval;
      // Readers that joined during the check already have their own initial
      // result. Sending them an older in-flight result would roll it back.
      for (const reader of readers) {
        if (this.matching(reader)) reader.receive(sample);
      }
    } catch (error) {
      if (running.signal.aborted) return;
      for (const reader of readers) {
        if (!this.matching(reader)) continue;
        this.remove(reader);
        reader.fail(error);
      }
    } finally {
      this.running = undefined;
      this.joinedInterval = undefined;
      this.arm();
    }
  }
}
