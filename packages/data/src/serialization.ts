/** Optional data transfer producer; browser restoration stays in FetchStore. */
import { isPageContent } from '@auwla/runtime';
import { fetchTransferContract, fetchTransferIdentity } from './request-transfer';
import type { FetchStore } from './resource';
import { fetchStoreForRuntime, installFetchTransferIdentity, type CoreDataRuntime } from './runtime-core';
import type { DataRuntime, SerializedSourceRecord, SerializedSourceSnapshot } from './types';
import { serializeServerForm } from './server-form-store';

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

/**
 * The text each answer was read from. The page's payload carries that and not the data as the render
 * left it: the browser runs the same components, so what one does to its data in place
 * (`got.rows.push(last)`) is done there again. Sent as changed, it was done twice before 2026-12-27.
 */
const answers = new WeakMap<object, string>();
const ANSWER = Symbol.for('auwla:answer');

async function readAnswerText(response: Response): Promise<unknown> {
  const text = await response.text();
  const data: unknown = JSON.parse(text);
  if (data !== null && typeof data === 'object') answers.set(data, text);
  return data;
}

/** `data` was read from `text`, by one that keeps answers itself: it is sent on as that, and not gone through for it. */
export function rememberAnswer(data: unknown, text: string): void {
  if (data !== null && typeof data === 'object') answers.set(data, text);
}

interface AnsweredResponse {
  [ANSWER]?: { readonly data: object; readonly text: string };
}

/** `response.json()`, keeping the text. A stand-in for a response, as a test's `fetch` gives, may only have `json`. */
export function readAnswer(response: Response): unknown {
  if (typeof response.text !== 'function') return response.json();
  // The page's own server function answered in the process, with the value as JSON carries it
  // (`answerToPage`, `server/src/handler-results.ts`). Returning it synchronously skips two
  // unnecessary microtask hops on every in-process SSR `$fetch`. Clear via assignment rather than
  // `delete` so `PageResponse` never transitions into V8 dictionary mode.
  const carried = response as unknown as AnsweredResponse;
  const own = carried[ANSWER];
  if (own !== undefined && !response.bodyUsed) {
    carried[ANSWER] = undefined;
    answers.set(own.data, own.text);
    return own.data;
  }
  return readAnswerText(response);
}

const SPACED = /^\s*[[{]?\s|^\s*\{"[^"]*":\s/;

/**
 * Whether a text starts as one written for people does: with space after its first bracket or name. Only its start is given to
 * the expression: Lynx's engine makes a copy of the whole of what it looks at, 5 ms for a chat of 200 messages.
 */
function isSpaced(text: string): boolean {
  return SPACED.test(text.slice(0, 200));
}

const texts = new WeakMap<SerializedSourceSnapshot, string>();

/** The JSON a snapshot's data is written as, where it is known without the data. */
export function answerText(snapshot: SerializedSourceSnapshot): string | undefined {
  return texts.get(snapshot);
}

function answeredSnapshot(text: string, revalidate: boolean): SerializedSourceSnapshot {
  let parsed = false;
  let data: unknown;
  const snapshot: SerializedSourceSnapshot = {
    status: 'success',
    // Read only by who wants the payload as an object: a page writes the text.
    get data() {
      if (!parsed) {
        data = JSON.parse(text);
        parsed = true;
      }
      return data;
    },
    revalidate,
  };
  texts.set(snapshot, text);
  return snapshot;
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
    const { data, refreshing } = snapshot;
    if (entry.directAnswerText !== null && entry.directAnswerData === data) {
      // Direct in-process SSR server function already produced compact JSON.stringify text.
      serialized = answeredSnapshot(entry.directAnswerText, refreshing);
    } else {
      const text = data !== null && typeof data === 'object' ? answers.get(data) : undefined;
      if (text !== undefined && !isSpaced(text)) serialized = answeredSnapshot(text, refreshing);
      else {
        // One written for people is sent without its spaces.
        const sent = text === undefined ? data : JSON.parse(text) as unknown;
        if (!isJsonTransferValue(sent)) return undefined;
        serialized = { status: 'success', data: sent, revalidate: refreshing };
      }
    }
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


/** Serialize all active entries on `store` directly without a runtime→store WeakMap lookup. */
export function serializeStoreState(runtime: CoreDataRuntime, store: FetchStore): import('./types').SerializedDataState {
  const sources: SerializedSourceRecord[] = [];
  for (const entry of store.allEntries) {
    if (entry.consumers.size === 0) continue;
    const record = serializeEntry(entry);
    if (record !== undefined) sources.push(record);
  }
  const form = serializeServerForm(runtime);
  return { formatVersion: 1 as const, sources, ...(form === undefined ? {} : { form }) };
}

/** Public runtimes expose serialization on their existing ownership boundary. */
export function enableDataSerialization<T extends CoreDataRuntime>(
  runtime: T,
): T & Pick<DataRuntime, 'serializeState'> {
  if ('serializeState' in runtime) return runtime as T & Pick<DataRuntime, 'serializeState'>;
  installFetchTransferIdentity(runtime, fetchTransferIdentity, readAnswer);
  const store = fetchStoreForRuntime(runtime);
  return Object.assign(runtime, {
    serializeState() {
      return serializeStoreState(runtime, store);
    },
  });
}
