/**
 * How a value leaves the server as JSON: the development check that it reaches the browser whole
 * (`wiki/compiler/server.md`, "What JSON can't carry"), and the response made of it. It
 * stands apart from `handler-results.ts`, which renders pages, so a server that only answers
 * `json()` loads nothing of rendering or of the runtime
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

/**
 * Whether responses carry their text. On Node a `Response`'s body is a stream to be read back piece
 * by piece, so a short answer left in several chunked writes. A response made here carries its text,
 * and the Node host (`@auwla/adapters`, `sendNodeResponse`) sends that in one write with its length.
 * Bun and Workers do as much themselves, and get an ordinary response.
 *
 * The text belongs to this one object: a middleware that makes a new response from it, with another
 * body or not, gets one that is read as a stream. One that only changes its headers keeps it.
 *
 * Here rather than in `json.ts`, which only `json()`'s callers import: `json()` brings no renderer
 * with it (`tests/optional-package-capabilities.test.ts`).
 */
function carriesText(): boolean {
  return Reflect.get(globalThis, 'Bun') === undefined
    && typeof process !== 'undefined' && process.versions?.node !== undefined;
}

export function textResponse(text: string, init?: ResponseInit): Response {
  const response = new Response(text, init);
  if (carriesText()) Object.defineProperty(response, Symbol.for('auwla:body-text'), { value: text });
  return response;
}

export function jsonResponse(value: unknown, init?: ResponseInit): Response {
  if (!carriesText()) return Response.json(value, init);
  const text = JSON.stringify(value) as string | undefined;
  // A function or a symbol: `Response.json` says why it can't be sent.
  if (text === undefined) return Response.json(value, init);
  const headers = new Headers(init?.headers);
  if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  return textResponse(text, { ...init, headers });
}
