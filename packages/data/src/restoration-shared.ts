/** Shared restoration helpers and interfaces (imported one-way by both static and streaming restoration). */
import { RequestError, type RequestErrorKind } from './errors';
import { fetchTransferContract } from './request-transfer';
import type { FetchStore, FetchRestoration } from './resource';
import type { SerializedDataState, SerializedSourceRecord } from './types';

export type FetchEntry = FetchStore['allEntries'] extends Set<infer Entry> ? Entry : never;

export const awaitingDelivery = (record: SerializedSourceRecord): boolean =>
  record.snapshot.status !== 'error' && record.snapshot.streamed === true;

/**
 * Apply a restored record to a freshly acquired entry. Success restores as
 * committed (no duplicate request), error restores its local Error branch,
 * pending resumes after the hydration handoff (RFC §16.6.6–16.6.8).
 */
export function seedEntryFromRecord(entry: FetchEntry, record: SerializedSourceRecord): Promise<unknown> | undefined {
  const { snapshot } = record;
  if (snapshot.status === 'success') {
    let data = snapshot.data;
    if (fetchTransferContract(entry.descriptor.schema) === 'aw-fetch/v1:page:1') {
      const validated = entry.descriptor.schema!['~standard'].validate(data);
      const unwrap = (v: Awaited<typeof validated>) => {
        if (v.issues) throw new RequestError('Invalid restored server page', { kind: 'validation', issues: v.issues });
        return v.value;
      };
      if (validated instanceof Promise) return entry.restoreValidated(validated.then(unwrap), snapshot.revalidate, snapshot.streamed);
      data = unwrap(validated);
    }
    entry.snapshot = {
      data, error: null, status: 'success', pending: false, refreshing: snapshot.revalidate,
      ...(snapshot.streamed ? { streaming: true } : {}),
    };
    entry.hasData = true;
    return;
  }
  entry.snapshot = snapshot.status === 'error'
    ? {
      data: undefined,
      error: new RequestError(snapshot.error.message, {
        kind: snapshot.error.kind as RequestErrorKind,
        status: snapshot.error.status ?? undefined,
        statusText: snapshot.error.statusText ?? undefined,
      }),
      status: 'error', pending: false, refreshing: false,
    }
    : { data: undefined, error: null, status: 'pending', pending: true, refreshing: false };
}

export interface StreamRestorationHandler {
  deliverStreamedState(state: SerializedDataState): void;
  endStream(): void;
  retire(identity: string): void;
  clear(): void;
}

export interface RestoredFetchStoreInternal extends FetchRestoration {
  readonly store: FetchStore;
  readonly restoreRecords: Map<string, SerializedSourceRecord>;
  /** Incremented whenever hydration is cancelled or cleared so queued async stream deliveries drop cleanly. */
  readonly generation: number;
  streamWaiters: Map<string, Set<FetchEntry>> | undefined;
  streamHandler: StreamRestorationHandler | undefined;
  records(state: SerializedDataState): SerializedSourceRecord[];
  scheduleStart(entry: FetchEntry): void;
}
