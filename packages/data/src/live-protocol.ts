import { liveDiagnosticsEnabled, reportLiveDiagnostic, observeLiveDiagnostic } from './live-diagnostics';

export interface LiveStamp {
  epoch: string;
  key: string;
  revision: number;
  /**
   * From a server whose app has a bus (several instances): the revisions of other instances whose
   * changes this read includes, by their epoch (`server/live.ts`, `LiveHub.covers`).
   */
  covers?: Readonly<Record<string, number>>;
}

/**
 * How long a read waits, at most, to confirm a change made through another instance of the app. The
 * change reaches this read's instance over the bus within milliseconds; a lost message must not
 * hold the read's later values back for long.
 */
export const OTHER_INSTANCE_WAIT = 3000;

/** The revision of `epoch` that a stamp from another instance says it includes, if any. */
function coveredRevision(stamp: LiveStamp, epoch: string): number | undefined {
  const covered = stamp.covers?.[epoch];
  return typeof covered === 'number' && Number.isSafeInteger(covered) ? covered : undefined;
}
export function liveStamp(value: unknown): LiveStamp | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  return typeof record.epoch === 'string' && typeof record.key === 'string' &&
    typeof record.revision === 'number' && Number.isSafeInteger(record.revision) && record.revision >= 0
    ? record as unknown as LiveStamp : undefined;
}
export function updateStamps(header: string | null): LiveStamp[] {
  if (header === null) return [];
  try {
    const parsed: unknown = JSON.parse(header);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap(value => { const stamp = liveStamp(value); return stamp ? [stamp] : []; });
  } catch { return []; }
}

/** Keys overlap only when one complete segment path contains the other. */
function keysOverlap(left: string, right: string): boolean {
  if (left === right) return true;
  try {
    const a: unknown = JSON.parse(left), b: unknown = JSON.parse(right);
    if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || b.length === 0) return false;
    const length = Math.min(a.length, b.length);
    for (let index = 0; index < length; index++) if (a[index] !== b[index]) return false;
    return true;
  } catch { return false; }
}

/** Protects the whole source, not one optimistic ID; buffers only the newest snapshot. */
export class LiveProtection {
  stamp: LiveStamp | undefined;
  private first = false;
  private readonly required = new Map<string, LiveStamp>();
  private pending = 0;
  private buffered: { value: unknown; stamp: LiveStamp } | undefined;
  private otherInstanceTimer: ReturnType<typeof setTimeout> | undefined;
  private releaseDiagnostic: (() => void) | undefined;
  constructor(
    private readonly apply: (value: unknown) => void,
    private readonly source?: { readonly source: string; readonly method: string; readonly sourceId?: string },
  ) {}
  private report(event: string, details: Record<string, unknown>): void {
    reportLiveDiagnostic(event, { ...this.source, ...details });
  }
  private observe(): void {
    if (!liveDiagnosticsEnabled() || this.releaseDiagnostic) return;
    this.releaseDiagnostic = observeLiveDiagnostic(() => this.report('source-current', {
      ...(this.stamp ? { stamp: this.stamp } : {}), pending: this.pending,
      state: this.buffered ? 'held' : this.pending ? 'protected' : 'applied',
    }));
  }
  receive(value: unknown, stamp: LiveStamp): void {
    this.observe();
    if (this.stamp?.epoch === stamp.epoch && this.stamp.key === stamp.key && this.stamp.revision > stamp.revision) {
      if (liveDiagnosticsEnabled()) this.report('snapshot-rejected', {
        reason: 'older-than-received', stamp, current: this.stamp,
      });
      return;
    }
    // Whether this is the read's first frame: the value the server sends when a page starts
    // following its key, not a change (`snapshot-applied`, for the devtools).
    this.first = this.stamp === undefined;
    this.stamp = stamp;
    // Before the first frame, acknowledgements are retained by mutation key.
    // Once the query key is known, fold overlapping cursors into its boundary.
    const required = [...this.required.values()];
    this.required.clear();
    for (const update of required) this.require(update);
    this.buffered = { value, stamp };
    if (liveDiagnosticsEnabled()) this.report('snapshot-received', { stamp, pending: this.pending });
    this.flush();
  }
  protect(): (updates?: readonly LiveStamp[]) => void {
    this.observe();
    this.pending++;
    if (liveDiagnosticsEnabled()) this.report('protection-started', { key: this.stamp?.key, pending: this.pending });
    let released = false;
    return updates => {
      if (released) return;
      released = true;
      for (const update of updates ?? []) this.require(update);
      this.pending--;
      if (liveDiagnosticsEnabled()) this.report('protection-released', {
        key: this.stamp?.key, pending: this.pending, confirmations: updates ?? [],
      });
      this.flush();
    };
  }
  private require(update: LiveStamp): void {
    if (this.stamp !== undefined && !keysOverlap(this.stamp.key, update.key)) {
      if (liveDiagnosticsEnabled()) this.report('confirmation-ignored', {
        reason: 'unrelated-key', queryKey: this.stamp.key, mutationKey: update.key,
      });
      return;
    }
    const key = this.stamp?.key ?? update.key;
    const required = this.required.get(key);
    if (required === undefined || required.epoch !== update.epoch || required.revision < update.revision) {
      this.required.set(key, update);
    }
  }
  private flush(): void {
    const snapshot = this.buffered;
    if (snapshot === undefined) return;
    if (this.pending > 0) {
      if (liveDiagnosticsEnabled()) this.report('snapshot-held', {
        reason: 'optimistic-pending', stamp: snapshot.stamp, pending: this.pending,
      });
      return;
    }
    // A new server epoch supplies a fresh authoritative snapshot, not replay
    // from the process which acknowledged an earlier mutation.
    const required = this.required.get(snapshot.stamp.key);
    if (required !== undefined && required.epoch === snapshot.stamp.epoch &&
      snapshot.stamp.revision < required.revision) {
      if (liveDiagnosticsEnabled()) this.report('snapshot-held', {
        reason: 'awaiting-mutation-confirmation', stamp: snapshot.stamp, required,
      });
      return;
    }
    // The change was made through another instance of the app than this read's: its stamp compares
    // with what this read says it has taken in from that instance over the bus (FINALIZE L5).
    if (required !== undefined && required.epoch !== snapshot.stamp.epoch && snapshot.stamp.covers !== undefined) {
      const covered = coveredRevision(snapshot.stamp, required.epoch);
      if (covered === undefined || covered < required.revision) {
        this.waitForOtherInstance(snapshot.stamp.key);
        if (liveDiagnosticsEnabled()) this.report('snapshot-held', {
          reason: 'awaiting-other-instance-confirmation', stamp: snapshot.stamp, required,
        });
        return;
      }
      // Confirmed. A later stream to this read (after a reconnect) starts with nothing covered.
      this.required.delete(snapshot.stamp.key);
      this.stopWaiting();
    } else if (required !== undefined && required.epoch !== snapshot.stamp.epoch && liveDiagnosticsEnabled()) {
      this.report('confirmation-epoch-changed', {
        reason: 'confirmation-not-comparable; accepting-new-epoch', stamp: snapshot.stamp, required,
      });
    }
    this.buffered = undefined;
    this.apply(snapshot.value);
    if (liveDiagnosticsEnabled()) this.report('snapshot-applied', { stamp: snapshot.stamp, first: this.first });
  }
  /** A lost bus message mustn't hold the read back: after `OTHER_INSTANCE_WAIT`, the newest value shows. */
  private waitForOtherInstance(key: string): void {
    if (this.otherInstanceTimer !== undefined) return;
    this.otherInstanceTimer = setTimeout(() => {
      this.otherInstanceTimer = undefined;
      this.required.delete(key);
      if (liveDiagnosticsEnabled()) this.report('confirmation-timed-out', { key, waited: OTHER_INSTANCE_WAIT });
      this.flush();
    }, OTHER_INSTANCE_WAIT);
  }
  private stopWaiting(): void {
    if (this.otherInstanceTimer === undefined) return;
    clearTimeout(this.otherInstanceTimer);
    this.otherInstanceTimer = undefined;
  }
  clear(): void {
    this.stopWaiting();
    this.buffered = undefined;
    this.releaseDiagnostic?.(); this.releaseDiagnostic = undefined;
    if (liveDiagnosticsEnabled()) this.report('source-disposed', {});
  }
}
