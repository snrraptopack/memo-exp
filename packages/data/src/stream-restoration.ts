/**
 * Opt-in / lazy-loaded streaming SSR data restoration (`deliverStreamedDataState`, `endDataStream`).
 *
 * Ordinary static SSR pages never need streaming waiter tracking or late chunk delivery; compiled
 * apps lazy-load this module only when a streamed SSR payload actually arrives, or callers can
 * install it synchronously via `enableStreamingRestoration(runtime)`.
 */
import { fetchTransferContract } from './request-transfer';
import { getActiveDataRuntime } from './active-runtime';
import { fetchRestorationForRuntime, fetchStoreForRuntime, type CoreDataRuntime } from './runtime-core';
import { enableDataRestoration } from './restoration';
import {
  awaitingDelivery,
  seedEntryFromRecord,
  type RestoredFetchStoreInternal,
} from './restoration-shared';
import type { SerializedDataState } from './types';

function createStreamHandler(restoration: RestoredFetchStoreInternal) {
  const retiredStreams = new Set<string>();

  return {
    deliverStreamedState(state: SerializedDataState): void {
      for (const record of restoration.records(state)) {
        if (record.snapshot.status === 'pending' || retiredStreams.has(record.sourceId)) continue;
        const waiters = restoration.streamWaiters?.get(record.sourceId);
        if (waiters === undefined) {
          restoration.restoreRecords.set(record.sourceId, record);
          continue;
        }
        const awaiting = awaitingDelivery(record);
        for (const entry of [...waiters]) {
          if (!restoration.store.allEntries.has(entry) || record.contractId !== fetchTransferContract(entry.descriptor.schema)) continue;
          waiters.delete(entry);
          const restoring = seedEntryFromRecord(entry, record);
          if (awaiting) waiters.add(entry);
          entry.emit();
          const followUp = () => {
            if (!awaiting && restoration.store.allEntries.has(entry) && record.snapshot.status === 'success' &&
              (record.snapshot.revalidate || entry.descriptor.stream === 'live')) {
              restoration.scheduleStart(entry);
            }
          };
          if (restoring) void restoring.then(followUp, () => {});
          else followUp();
        }
        if (waiters.size === 0) {
          restoration.streamWaiters!.delete(record.sourceId);
          restoration.restoreRecords.delete(record.sourceId);
          retiredStreams.add(record.sourceId);
        }
      }
    },

    endStream(): void {
      const waiting = restoration.streamWaiters === undefined
        ? []
        : [...restoration.streamWaiters.values()].flatMap(entries => [...entries]);
      for (const entry of waiting) {
        restoration.release(entry);
        if (restoration.store.allEntries.has(entry) && entry.request === null) restoration.scheduleStart(entry);
      }
      for (const [identity, record] of restoration.restoreRecords) {
        if (record.snapshot.status === 'pending' && record.snapshot.streamed) {
          restoration.restoreRecords.set(identity, { ...record, snapshot: { status: 'pending' } });
        } else if (record.snapshot.status === 'success' && record.snapshot.streamed) {
          restoration.restoreRecords.set(identity, { ...record, snapshot: { ...record.snapshot, streamed: false, revalidate: true } });
        }
      }
    },

    retire(identity: string): void {
      retiredStreams.add(identity);
    },

    clear(): void {
      retiredStreams.clear();
    },
  };
}

/** Opt-in plugin: attach streaming SSR data restoration synchronously on `runtime`. */
export function enableStreamingRestoration<T extends CoreDataRuntime>(runtime: T = getActiveDataRuntime() as T): T {
  enableDataRestoration(runtime);
  const restoration = fetchRestorationForRuntime(runtime) as RestoredFetchStoreInternal | undefined;
  if (restoration !== undefined && restoration.streamHandler === undefined) {
    restoration.streamHandler = createStreamHandler(restoration);
  }
  return runtime;
}

export function deliverStreamedDataState(runtime: CoreDataRuntime, state: SerializedDataState): void {
  const existing = fetchStoreForRuntime(runtime).restoration as RestoredFetchStoreInternal | undefined;
  if (existing === undefined) return;
  existing.streamHandler ??= createStreamHandler(existing);
  existing.streamHandler.deliverStreamedState(state);
}

export function endDataStream(runtime: CoreDataRuntime): void {
  const existing = fetchStoreForRuntime(runtime).restoration as RestoredFetchStoreInternal | undefined;
  if (existing === undefined) return;
  existing.streamHandler ??= createStreamHandler(existing);
  existing.streamHandler.endStream();
}
