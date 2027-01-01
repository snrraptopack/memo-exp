/** Optional transfer consumer and hydration handoff on the existing fetch store. */
import { getActiveEnvironment } from '@auwla/runtime';
import type { RequestErrorKind } from './errors';
import { fetchTransferContract, fetchTransferIdentity } from './request-transfer';
import { restoreServerForm } from './server-form-store';
import type { FetchStore } from './resource';
import { fetchStoreForRuntime, fetchRestorationForRuntime, installFetchTransferIdentity, type CoreDataRuntime } from './runtime-core';
import {
  awaitingDelivery,
  seedEntryFromRecord,
  type FetchEntry,
  type RestoredFetchStoreInternal,
  type StreamRestorationHandler,
} from './restoration-shared';
import type { DataRuntime, SerializedDataState, SerializedSourceRecord, SerializedSourceSnapshot } from './types';

export type { FetchEntry, RestoredFetchStoreInternal, StreamRestorationHandler } from './restoration-shared';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const TRANSFER_ERROR_KINDS = new Set<RequestErrorKind>(['network', 'http', 'decode', 'validation']);

function isSerializedSnapshot(v: unknown): v is SerializedSourceSnapshot {
  if (!isRecord(v)) return false;
  if (v.status === 'pending') return true;
  if (v.status === 'success') return typeof v.revalidate === 'boolean' && Object.hasOwn(v, 'data');
  if (v.status !== 'error' || !isRecord(v.error)) return false;
  const e = v.error;
  return typeof e.kind === 'string' && TRANSFER_ERROR_KINDS.has(e.kind as RequestErrorKind) &&
    (e.status === null || typeof e.status === 'number') &&
    (e.statusText === null || typeof e.statusText === 'string') &&
    typeof e.message === 'string';
}

function isSerializedSourceRecord(v: unknown): v is SerializedSourceRecord {
  return isRecord(v) && typeof v.sourceId === 'string' && v.sourceId.length > 0 &&
    typeof v.contractId === 'string' && v.contractId.startsWith('aw-fetch/v1:') &&
    v.requestFingerprint === v.sourceId && isSerializedSnapshot(v.snapshot);
}

class RestoredFetchStore implements RestoredFetchStoreInternal {
  readonly restoreRecords = new Map<string, SerializedSourceRecord>();
  generation = 0;
  streamWaiters: Map<string, Set<FetchEntry>> | undefined;
  streamHandler: StreamRestorationHandler | undefined;
  private hydrationBlocked = false;
  private readonly deferredStarts = new Set<FetchEntry>();

  constructor(readonly store: FetchStore) {}

  install(state: SerializedDataState): void {
    for (const record of this.records(state)) this.restoreRecords.set(record.sourceId, record);
  }

  records(state: SerializedDataState): SerializedSourceRecord[] {
    if (!isRecord(state)) throw new TypeError('Serialized data state must be an object');
    if (state.formatVersion !== 1) throw new TypeError(`Unsupported serialized data state format: ${String(state.formatVersion)}`);
    if (!Array.isArray(state.sources)) throw new TypeError('Serialized data state sources must be an array');
    return state.sources.filter(isSerializedSourceRecord);
  }

  scheduleStart(entry: FetchEntry): void {
    if (this.hydrationBlocked) {
      entry.deferStart();
      this.deferredStarts.add(entry);
    } else {
      entry.start(true).catch(() => {});
    }
  }

  deliverStreamedState(state: SerializedDataState): void {
    this.streamHandler?.deliverStreamedState(state);
  }

  endStream(): void {
    this.streamHandler?.endStream();
  }

  private takeRestoreRecord(identity: string | null, contractId: string): SerializedSourceRecord | undefined {
    if (identity === null) return undefined;
    const record = this.restoreRecords.get(identity);
    if (record === undefined || record.contractId !== contractId) return undefined;
    if (!awaitingDelivery(record)) this.restoreRecords.delete(identity);
    return record;
  }

  start(entry: FetchEntry, force: boolean): void {
    const descriptor = entry.descriptor;
    const restored = this.takeRestoreRecord(descriptor.transferIdentity, fetchTransferContract(descriptor.schema));
    const awaitingStream = restored !== undefined && awaitingDelivery(restored);
    if (restored !== undefined) {
      const restoring = seedEntryFromRecord(entry, restored);
      if (awaitingStream) {
        this.streamWaiters ??= new Map();
        let waiters = this.streamWaiters.get(restored.sourceId);
        if (waiters === undefined) this.streamWaiters.set(restored.sourceId, waiters = new Set());
        waiters.add(entry);
      }
      entry.emit();
      if (restoring) {
        void restoring.then(() => {
          if (this.store.allEntries.has(entry) && (force || (!awaitingStream && restored.snapshot.status === 'success' && (restored.snapshot.revalidate || descriptor.stream === 'live')))) {
            this.scheduleStart(entry);
          }
        }, () => {});
        return;
      }
    }
    // Ordinary seeded entries resume only through an explicit refresh — a restored
    // success must not re-issue its request (RFC §16.6.6) and a restored
    // error retries only through its restored source handle (§16.6.8).
    // Shell pending entries fetch after adoption. Streamed entries, answered or
    // not, wait for delivery or the end of parsing, which ask again where that
    // is wanted; explicit refresh takes ownership. Live queries open their
    // ongoing subscription after the snapshot is adopted.
    const shouldStart = force ||
      (restored === undefined && (entry.snapshot.status === 'idle' || entry.snapshot.status === 'error')) ||
      (restored !== undefined && !awaitingStream &&
        (restored.snapshot.status === 'pending' || (restored.snapshot.status === 'success' && restored.snapshot.revalidate)));
    const reconnectLive = !awaitingStream && restored?.snapshot.status === 'success' && descriptor.stream === 'live';
    if (getActiveEnvironment().mode === 'hydrate') {
      this.hydrationBlocked = true;
      if (shouldStart || reconnectLive) {
        entry.deferStart();
        this.deferredStarts.add(entry);
      }
    } else if (shouldStart || reconnectLive) {
      // What was restored is asked again even though an answer, or a part of a page, is already there.
      entry.start(force || restored !== undefined || descriptor.stream === 'page').catch(() => {});
    }
  }

  resumeHydration(): void {
    if (!this.hydrationBlocked) return;
    this.hydrationBlocked = false;
    for (const entry of [...this.deferredStarts]) {
      this.deferredStarts.delete(entry);
      if (entry.request === null) entry.start(true).catch(() => {});
    }
  }

  cancelHydration(): void {
    this.generation++;
    this.hydrationBlocked = false;
    for (const entry of [...this.deferredStarts]) entry.cancelDeferredStart();
  }

  release(entry: FetchEntry): void {
    this.deferredStarts.delete(entry);
    if (this.streamWaiters === undefined) return;
    for (const [identity, waiters] of this.streamWaiters) {
      if (waiters.delete(entry) && waiters.size === 0) {
        this.streamWaiters.delete(identity);
        this.restoreRecords.delete(identity);
        this.streamHandler?.retire(identity);
      }
    }
  }

  clear(): void {
    this.generation++;
    this.restoreRecords.clear();
    this.streamWaiters?.clear();
    this.streamHandler?.clear();
    this.deferredStarts.clear();
    this.hydrationBlocked = false;
  }
}

/** Attach restoration directly onto `store` (used by both `enableDataRestoration` and lazy `ServerDataRuntime`). */
export function attachDataRestoration(runtime: CoreDataRuntime, store: FetchStore): (state: SerializedDataState) => void {
  const restoration = (store.restoration as RestoredFetchStore | undefined) ?? new RestoredFetchStore(store);
  store.restoration = restoration;
  return (state: SerializedDataState): void => {
    if (state.form !== undefined) restoreServerForm(runtime, state.form);
    restoration.install(state);
  };
}

/** Public or SSR delivery enables transfer on the same runtime/cache boundary. */
export function enableDataRestoration<T extends CoreDataRuntime>(runtime: T): T & Pick<DataRuntime, 'restoreState'> {
  if ('restoreState' in runtime) return runtime as T & Pick<DataRuntime, 'restoreState'>;
  installFetchTransferIdentity(runtime, fetchTransferIdentity);
  const store = fetchStoreForRuntime(runtime);
  const restoreState = attachDataRestoration(runtime, store);
  return Object.assign(runtime, { restoreState });
}

export function resumeDataHydration(runtime: CoreDataRuntime): void {
  fetchRestorationForRuntime(runtime)?.resumeHydration();
}
export function cancelDataHydration(runtime: CoreDataRuntime): void {
  fetchRestorationForRuntime(runtime)?.cancelHydration();
}
