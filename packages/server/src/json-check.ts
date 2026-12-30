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

const HOST_PRODUCTION = Symbol.for('auwla:host-production');
const IS_HOST_PRODUCTION = Reflect.get(globalThis, HOST_PRODUCTION) === true;

/** Whether the server runs in development (`NODE_ENV=development`, as Vite's dev server sets it). */
export function inDevelopment(): boolean {
  if (IS_HOST_PRODUCTION) return false;
  return typeof process !== 'undefined' && process.env.NODE_ENV === 'development';
}

/**
 * Whether responses carry their text. On Node a `Response`'s body is a stream to be read back piece
 * by piece, so a short answer left in several chunked writes. A response made here carries its text,
 * and a Node host (`@auwla/adapters`, `sendNodeResponse`) sends that in one write with its length.
 * Bun and Workers do as much themselves, and get an ordinary response.
 *
 * The text belongs to this one object: a middleware that makes a new response from it, with another
 * body or not, gets one that is read as a stream. One that only changes its headers keeps it.
 *
 * Here rather than in `json.ts`, which only `json()`'s callers import: `json()` brings no renderer
 * with it (`tests/optional-package-capabilities.test.ts`).
 */
const CARRIES_TEXT = Reflect.get(globalThis, 'Bun') === undefined
  && typeof process !== 'undefined' && process.versions?.node !== undefined;

const BODY_TEXT = Symbol.for('auwla:body-text');

/**
 * How the host a build writes for Node makes a response from a text, while it runs: one that is no more
 * than the text, its status and its headers until something asks for more (`@auwla/adapters`,
 * `node-response.ts`). `defaults` are headers it has unless `init` names them.
 */
type MakeTextResponse = (text: string, defaults: HeaderValues, init?: ResponseInit) => Response;
const TEXT_RESPONSE = Symbol.for('auwla:text-response');

/** Names in lower case. */
export type HeaderValues = Record<string, string>;

function hostResponse(): MakeTextResponse | undefined {
  return CARRIES_TEXT ? Reflect.get(globalThis, TEXT_RESPONSE) as MakeTextResponse | undefined : undefined;
}

const JSON_TYPE: HeaderValues = { 'content-type': 'application/json' };

/** A response made from a text whose headers the framework chose, where the host has its own way to make one. */
export function hostText(text: string, headers: HeaderValues, init?: ResponseInit): Response | undefined {
  return hostResponse()?.(text, headers, init);
}

/** The same for JSON. A value that isn't one (a function, a symbol) is left to `Response.json`, which says why. */
export function hostJson(value: unknown, headers: HeaderValues): Response | undefined {
  const make = hostResponse();
  if (make === undefined) return undefined;
  const text = JSON.stringify(value) as string | undefined;
  return text === undefined ? undefined : make(text, headers);
}

export function textResponse(text: string, init?: ResponseInit): Response {
  const response = new Response(text, init);
  if (CARRIES_TEXT) Object.defineProperty(response, BODY_TEXT, { value: text });
  return response;
}

export function jsonResponse(value: unknown, init?: ResponseInit): Response {
  if (!CARRIES_TEXT) return Response.json(value, init);
  const text = JSON.stringify(value) as string | undefined;
  // A function or a symbol: `Response.json` says why it can't be sent.
  if (text === undefined) return Response.json(value, init);
  const make = hostResponse();
  if (make !== undefined) return make(text, JSON_TYPE, init);
  const headers = new Headers(init?.headers);
  if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  return textResponse(text, { ...init, headers });
}
