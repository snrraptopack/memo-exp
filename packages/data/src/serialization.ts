/** Optional data transfer producer; browser restoration stays in FetchStore. */
import { isPageContent } from '@auwla/runtime';
import { fetchTransferContract, fetchTransferIdentity } from './request-transfer';
import type { FetchStore } from './resource';
import { fetchStoreForRuntime, installFetchTransferIdentity, type CoreDataRuntime } from './runtime-core';
import type { DataRuntime, SerializedSourceRecord, SerializedSourceSnapshot } from './types';
import { serializeServerForm } from './server-form-state';

type FetchEntry = FetchStore['allEntries'] extends Set<infer Entry> ? Entry : never;

/** Transfer values must be plain JSON data; do not invoke authored getters. */
function isJsonTransferValue(value: unknown): boolean {
  try {
    return isPlainJson(value, []);
  } catch {
    // A proxy's own code.
    return false;
  }
}

/** The getter a property has, if any, without the object a property descriptor would make for each. */
const getterOf = (Object.prototype as unknown as { __lookupGetter__(this: object, key: PropertyKey): unknown }).__lookupGetter__;

function isPlainJson(value: unknown, ancestors: object[]): boolean {
  switch (typeof value) {
    case 'string': case 'boolean': return true;
    case 'number': return Number.isFinite(value);
    case 'object': return value === null || holdsPlainJson(value, ancestors);
    default: return false;
  }
}

/**
 * `ancestors` are the objects `value` is in. No property is read before it is known to have no
 * getter, whatever the value came from: a component may have put one, a symbol or a hidden property
 * into data that `JSON.parse` made. Not looking there was faster, and wrong (2026-12-26).
 */
function holdsPlainJson(value: object, ancestors: object[]): boolean {
  if (ancestors.length > 100 || ancestors.includes(value)) return false;
  const array = Array.isArray(value);
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== (array ? Array.prototype : Object.prototype)) return false;

  ancestors.push(value);
  let names = 0;
  if (array) {
    // A gap reads as `undefined`, which isn't JSON.
    for (; names < value.length; names++) {
      if (getterOf.call(value, names) !== undefined || !isPlainJson(value[names], ancestors)) return false;
    }
    names++; // `length`
  } else {
    for (const key in value) {
      names++;
      if (getterOf.call(value, key) !== undefined || !isPlainJson((value as Record<string, unknown>)[key], ancestors)) return false;
    }
  }
  ancestors.pop();
  // Anything besides those would be lost: a hidden property, a symbol, an array's own field.
  return Object.getOwnPropertyNames(value).length === names && Object.getOwnPropertySymbols(value).length === 0;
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
    if (!isJsonTransferValue(snapshot.data)) return undefined;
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
