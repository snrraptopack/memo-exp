/** Optional data transfer producer; browser restoration stays in FetchStore. */
import { isPageContent } from '@auwla/runtime';
import { fetchTransferContract, fetchTransferIdentity } from './request-transfer';
import { isParsedJson } from './request';
import type { FetchStore } from './resource';
import { fetchStoreForRuntime, installFetchTransferIdentity, type CoreDataRuntime } from './runtime-core';
import type { DataRuntime, SerializedSourceRecord, SerializedSourceSnapshot } from './types';
import { serializeServerForm } from './server-form-state';

type FetchEntry = FetchStore['allEntries'] extends Set<infer Entry> ? Entry : never;

/** Transfer values must be plain JSON data; do not invoke authored getters. */
function isJsonTransferValue(
  value: unknown,
  ancestors = new Set<object>(),
  depth = 0,
): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || depth > 100 || ancestors.has(value)) return false;
  try {
    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== null && prototype !== (array ? Array.prototype : Object.prototype)) {
      return false;
    }
    const keys = Reflect.ownKeys(value);
    if (array && (
      keys.length !== value.length + 1 ||
      keys.some((key, index) => index < value.length && key !== String(index))
    )) return false;
    ancestors.add(value);
    for (const key of keys) {
      if (array && key === 'length') continue;
      if (typeof key !== 'string') return false;
      const property = Object.getOwnPropertyDescriptor(value, key);
      if (property === undefined || !('value' in property) ||
        !isJsonTransferValue(property.value, ancestors, depth + 1)) return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    ancestors.delete(value);
  }
}

/**
 * The same question of a value `JSON.parse` made, which a component may have changed since. It has no
 * getters to avoid, so its properties are read, for a tenth of what their descriptors cost.
 */
function staysJson(value: unknown, ancestors: object[]): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || ancestors.length > 100 || ancestors.includes(value)) return false;
  const array = Array.isArray(value);
  if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) return false;
  ancestors.push(value);
  if (array) {
    // One with a gap has an `undefined` item, and one with a property of its own has a key more.
    for (let index = 0; index < value.length; index++) if (!staysJson(value[index], ancestors)) return false;
    if (Object.keys(value).length !== value.length) return false;
  } else {
    for (const key in value) if (!staysJson((value as Record<string, unknown>)[key], ancestors)) return false;
  }
  ancestors.pop();
  return true;
}

/** Omit idle entries and payloads that cannot be transferred without loss. */
function serializeEntry(entry: FetchEntry): SerializedSourceRecord | undefined {
  const transferIdentity = entry.descriptor.transferIdentity;
  if (transferIdentity === null) return undefined;
  const { snapshot } = entry;
  let serialized: SerializedSourceSnapshot;
  // A partial page followed by a terminal transport failure is not a completed
  // success. Preserve the error policy across SSR instead of leaving hydration
  // waiting for a generation which can no longer finish.
  const incompletePageError = snapshot.error && fetchTransferContract(entry.descriptor.schema) === 'aw-fetch/v1:page:1' &&
    isPageContent(snapshot.data) && snapshot.data.progress?.complete === false;
  if (snapshot.status === 'success' && !incompletePageError) {
    if (!(isParsedJson(snapshot.data) ? staysJson(snapshot.data, []) : isJsonTransferValue(snapshot.data))) return undefined;
    serialized = {
      status: 'success',
      data: snapshot.data,
      revalidate: snapshot.refreshing,
    };
  } else if (snapshot.status === 'error' || incompletePageError) {
    const error = snapshot.error;
    serialized = {
      status: 'error',
      error: {
        kind: error?.kind ?? 'network',
        status: error?.status ?? null,
        statusText: error?.statusText ?? null,
        // The message the page shows (a response's own `message`), which the server's HTML
        // already holds, so hydration shows the same text (`wiki/decisions.md`, 2026-11-18).
        message: error?.message ?? 'Request failed',
      },
    };
  } else if (snapshot.pending) {
    serialized = { status: 'pending' };
  } else {
    return undefined;
  }
  return {
    sourceId: transferIdentity,
    contractId: fetchTransferContract(entry.descriptor.schema),
    requestFingerprint: transferIdentity,
    snapshot: serialized,
  };
}


/** Public runtimes expose serialization on their existing ownership boundary. */
export function enableDataSerialization<T extends CoreDataRuntime>(
  runtime: T,
): T & Pick<DataRuntime, 'serializeState'> {
  if ('serializeState' in runtime) return runtime as T & Pick<DataRuntime, 'serializeState'>;
  installFetchTransferIdentity(runtime, fetchTransferIdentity);
  return Object.assign(runtime, {
    serializeState() {
      const sources: SerializedSourceRecord[] = [];
      for (const entry of fetchStoreForRuntime(runtime).allEntries) {
        if (entry.consumers.size === 0) continue;
        const record = serializeEntry(entry);
        if (record !== undefined) sources.push(record);
      }
      const form = serializeServerForm(runtime);
      return { formatVersion: 1 as const, sources, ...(form === undefined ? {} : { form }) };
    },
  });
}
