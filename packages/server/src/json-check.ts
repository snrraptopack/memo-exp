/**
 * The development check that a value reaches the browser whole (`wiki/compiler/server.md`, "What
 * JSON can't carry"). It stands apart from `handler-results.ts`, which renders pages, so a server
 * that only answers `json()` loads nothing of rendering or of the runtime
 * (`tests/optional-package-capabilities.test.ts`): only this and `jsonLoss`, from data's own entry
 * for it. Data's `internal` entry is one file that imports the runtime.
 */
import { jsonLoss } from '@auwla/data/json-loss';

/**
 * In development, a value JSON would send without part of it fails, naming the place and what to
 * send instead (`jsonLoss`); in production it is sent as JSON makes it. A response and a stream are
 * sent as they are. A page needs no test of its own: it is plain JSON, so nothing of it is lost.
 * Asking `@auwla/runtime` would load its server entry, and with it `node:async_hooks`.
 */
export function assertNothingLost(value: unknown, source: string): void {
  if (value instanceof Response || value instanceof ReadableStream
    || (value !== null && typeof value === 'object' && Symbol.asyncIterator in value)) return;
  const loss = jsonLoss(value);
  if (loss === undefined) return;
  throw new TypeError(
    `auwla: ${source} returned ${loss.kind} at ${loss.path}, which JSON can't send whole. Send ${loss.instead}.`,
  );
}

/** Whether the server runs in development (`NODE_ENV=development`, as Vite's dev server sets it). */
export function inDevelopment(): boolean {
  return typeof process !== 'undefined' && process.env.NODE_ENV === 'development';
}
