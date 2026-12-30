/**
 * A server function's arguments, from the HTTP request that carries them: a GET's in the query,
 * one scalar type each (`queryKind`); any other method's as a JSON object in the body; a
 * WebSocket's as JSON in the `args` query parameter; and a function with an `input` schema's as
 * one JSON value, which the schema checks. Malformed input is the client's mistake: a 400 that
 * says what was wrong, never a server failure.
 */
import type { RequestQuery } from './request-path';
import type { StandardSchemaV1 } from '@auwla/data';
import type { ServerFunctionRouteParameter } from './http-router';
import { BodyTooLargeError } from './request-body';

const MULTIPART_HEADER = 'x-aw-multipart';
const MULTIPART_JSON_FIELD = '__aw_json';
const MULTIPART_FILE_PREFIX = '__aw_f_';
const MULTIPART_FILE_MARKER = '__aw_f';
const MULTIPART_TYPE_MARKER = '__aw_t';
const MULTIPART_ESCAPE_MARKER = '__aw_e';
const MAX_MULTIPART_DEPTH = 32;

/** Input the client sent wrong: answered with a 400 (`serverFunctionError`). */
export class ServerFunctionInputError extends Error {}

function serverFunctionInputError(message: string): never {
  throw new ServerFunctionInputError(message);
}

/** The 400 answer for input the client sent wrong. */
export function serverFunctionError(error: ServerFunctionInputError): Response {
  return Response.json({
    error: 'invalid_server_function_input',
    message: error.message,
  }, { status: 400 });
}

function scalarQueryValue(
  name: string,
  value: string,
  kind: 'string' | 'number' | 'boolean',
): string | number | boolean {
  if (kind === 'string') return value;
  if (kind === 'number') {
    const number = Number(value);
    if (value.trim() === '' || !Number.isFinite(number)) {
      return serverFunctionInputError(`Query parameter '${name}' must be a finite number`);
    }
    return number;
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  return serverFunctionInputError(`Query parameter '${name}' must be 'true' or 'false'`);
}

const EMPTY_DIRECT_ARGS: unknown[] = [];

/**
 * Fast GET argument extraction for direct in-process SSR server-function calls.
 * Avoids `URLSearchParams` allocation for 0-param and plain single-param queries while staying
 * 100% identical to `queryArguments` / `querySchemaInput` for every edge case.
 */
export function extractDirectGetArguments(
  rawQuery: string,
  parameters: readonly ServerFunctionRouteParameter[],
  schemaInput: boolean,
  input: StandardSchemaV1 | undefined,
): unknown[] | Response | Promise<unknown[] | Response> {
  if (schemaInput) {
    return validateServerFunctionArguments(input!, querySchemaInput(new URLSearchParams(rawQuery)));
  }
  const paramCount = parameters.length;
  if (paramCount === 0) {
    if (rawQuery === '') return EMPTY_DIRECT_ARGS;
    return queryArguments(new URLSearchParams(rawQuery), parameters);
  }
  if (paramCount === 1) {
    const p = parameters[0]!;
    const kind = p.queryKind ?? 'string';
    if (rawQuery === '') {
      if (p.optional) return [undefined];
      return serverFunctionInputError(`Missing query parameter '${p.name}'`);
    }
    if (!kind.endsWith('[]') && rawQuery.indexOf('&') === -1) {
      const eq = rawQuery.indexOf('=');
      if (eq === p.name.length && rawQuery.startsWith(p.name)) {
        const rawVal = rawQuery.slice(eq + 1);
        if (rawVal.indexOf('%') === -1 && rawVal.indexOf('+') === -1) {
          return [scalarQueryValue(p.name, rawVal, kind as 'string' | 'number' | 'boolean')];
        }
      }
    }
  }
  return queryArguments(new URLSearchParams(rawQuery), parameters);
}

/** A GET's arguments, by name from the query, each read as its declared type. */
export function queryArguments(
  query: RequestQuery,
  parameters: readonly ServerFunctionRouteParameter[],
): unknown[] {
  const paramCount = parameters.length;
  for (const name of query.keys()) {
    let known = false;
    for (let i = 0; i < paramCount; i++) {
      if (parameters[i]!.name === name) {
        known = true;
        break;
      }
    }
    if (!known) {
      serverFunctionInputError(`Unknown query parameter '${name}'`);
    }
  }
  const result = new Array<unknown>(paramCount);
  for (let i = 0; i < paramCount; i++) {
    const parameter = parameters[i]!;
    const kind = parameter.queryKind ?? 'string';
    const values = query.getAll(parameter.name);
    if (values.length === 0) {
      if (parameter.optional) {
        result[i] = undefined;
        continue;
      }
      return serverFunctionInputError(`Missing query parameter '${parameter.name}'`);
    }
    if (kind.endsWith('[]')) {
      const scalarKind = kind.slice(0, -2) as 'string' | 'number' | 'boolean';
      const arr = new Array<string | number | boolean>(values.length);
      for (let j = 0; j < values.length; j++) arr[j] = scalarQueryValue(parameter.name, values[j]!, scalarKind);
      result[i] = arr;
      continue;
    }
    if (values.length !== 1) {
      return serverFunctionInputError(`Query parameter '${parameter.name}' must appear once`);
    }
    result[i] = scalarQueryValue(parameter.name, values[0]!, kind as 'string' | 'number' | 'boolean');
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Any other method's arguments, by name from a JSON object body. */
export function bodyArguments(text: string, parameters: readonly ServerFunctionRouteParameter[]): unknown[] {
  return parameters.length === 0 && text.trim() === '' ? [] : namedArguments(parseBody(text), parameters);
}

/** A body's JSON: a schema's input, or the arguments by name. */
export function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return unreadableBody();
  }
}

/** For a body that isn't JSON, or didn't all arrive. */
export function unreadableBody(): never {
  return serverFunctionInputError('Request body must be valid JSON');
}

function namedArguments(value: unknown, parameters: readonly ServerFunctionRouteParameter[]): unknown[] {
  const body = value;
  if (!isRecord(body)) {
    return serverFunctionInputError('Request body must be a JSON object');
  }
  const known = new Set(parameters.map(parameter => parameter.name));
  for (const name of Object.keys(body)) {
    if (!known.has(name)) {
      serverFunctionInputError(`Unknown request body field '${name}'`);
    }
  }
  return parameters.map((parameter) => {
    if (!Object.hasOwn(body, parameter.name)) {
      if (parameter.optional) return undefined;
      return serverFunctionInputError(`Missing request body field '${parameter.name}'`);
    }
    return body[parameter.name];
  });
}

/** A WebSocket connection's arguments, from JSON in its one `args` query parameter. */
export function socketArguments(url: URL, parameters: readonly ServerFunctionRouteParameter[]): unknown[] {
  const values = url.searchParams.getAll('args');
  if (values.length !== 1 || [...url.searchParams.keys()].some(name => name !== 'args')) {
    return serverFunctionInputError("WebSocket connection arguments must appear once as 'args'");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(values[0]!);
  } catch {
    return serverFunctionInputError('WebSocket connection arguments must be valid JSON');
  }
  return namedArguments(parsed, parameters);
}

/** Check a schema-owned input: the handler's one argument, or the schema's 400 answer. */
export function validateServerFunctionArguments(
  schema: StandardSchemaV1,
  input: unknown,
): unknown[] | Response | Promise<unknown[] | Response> {
  const result = schema['~standard'].validate(input);
  return 'then' in result ? result.then(validatedArguments) : validatedArguments(result);
}

function validatedArguments(result: Awaited<ReturnType<StandardSchemaV1['~standard']['validate']>>): unknown[] | Response {
  if (result.issues !== undefined) {
    return Response.json({
      error: 'invalid_server_function_input',
      message: 'Input validation failed',
      issues: result.issues,
    }, { status: 400 });
  }
  return [result.value];
}

/** A schema-owned GET input: JSON in its one `input` query parameter. */
export function querySchemaInput(query: RequestQuery): unknown {
  for (const name of query.keys()) {
    if (name !== 'input') serverFunctionInputError(`Unknown query parameter '${name}'`);
  }
  const values = query.getAll('input');
  if (values.length !== 1) {
    return serverFunctionInputError("Validated GET input must appear once as query parameter 'input'");
  }
  try {
    return JSON.parse(values[0]!);
  } catch {
    return serverFunctionInputError('Validated GET input must be valid JSON');
  }
}

/** Whether `request` carries an Auwla multipart server-function envelope (`File`/`Blob` arguments). */
export function isMultipartServerFunction(request: Request): boolean {
  if (request.headers.get(MULTIPART_HEADER) !== '1') {
    return false;
  }
  const type = request.headers.get('content-type')?.toLowerCase() ?? '';
  return type.includes('multipart/form-data');
}

/**
 * Decode an Auwla multipart server-function envelope: `__aw_json` holds the JSON tree with
 * `{ __aw_f: index }` placeholders, each rehydrated from `__aw_f_<index>` as a `File`/`Blob`.
 */
export async function multipartPayload(request: Request): Promise<unknown> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    if (error instanceof BodyTooLargeError) throw error;
    return serverFunctionInputError('Request body must be valid multipart form data');
  }

  const raw = form.get(MULTIPART_JSON_FIELD);
  if (typeof raw !== 'string') {
    return serverFunctionInputError('Multipart server function payload is missing');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return serverFunctionInputError('Multipart server function payload must be valid JSON');
  }

  return rehydrateMultipartValue(parsed, form, 0);
}

/** Decode positional arguments from an Auwla multipart server-function envelope. */
export async function multipartArguments(
  request: Request,
  parameters: readonly ServerFunctionRouteParameter[],
): Promise<unknown[]> {
  return namedArguments(await multipartPayload(request), parameters);
}

function setOwnProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  } else {
    target[key] = value;
  }
}

function rehydrateMultipartValue(value: unknown, form: FormData, depth: number): unknown {
  if (depth > MAX_MULTIPART_DEPTH) {
    return serverFunctionInputError('Multipart server function payload is too deeply nested');
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rehydrateMultipartValue(item, form, depth + 1));
  }

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 1 && keys[0] === MULTIPART_ESCAPE_MARKER) {
    const inner = record[MULTIPART_ESCAPE_MARKER];
    if (inner === null || typeof inner !== 'object' || Array.isArray(inner)) {
      return serverFunctionInputError('Invalid escaped object in multipart server function payload');
    }
    const innerRecord = inner as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(innerRecord)) {
      setOwnProperty(out, key, rehydrateMultipartValue(innerRecord[key], form, depth + 1));
    }
    return out;
  }
  const isMarker = (keys.length === 1 && keys[0] === MULTIPART_FILE_MARKER)
    || (keys.length === 2 && Object.hasOwn(record, MULTIPART_FILE_MARKER) && Object.hasOwn(record, MULTIPART_TYPE_MARKER));
  if (isMarker) {
    const index = record[MULTIPART_FILE_MARKER];
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
      return serverFunctionInputError('Invalid file reference in multipart server function payload');
    }
    const part = form.get(`${MULTIPART_FILE_PREFIX}${index}`);
    if (part === null || typeof part === 'string') {
      return serverFunctionInputError(`Missing file part '${MULTIPART_FILE_PREFIX}${index}'`);
    }
    const declaredType = record[MULTIPART_TYPE_MARKER];
    if (typeof declaredType === 'string' && declaredType !== '' && part.type === '') {
      return typeof File !== 'undefined' && part instanceof File
        ? new File([part], part.name, { type: declaredType, lastModified: part.lastModified })
        : new Blob([part], { type: declaredType });
    }
    return part;
  }

  const out: Record<string, unknown> = {};
  for (const key of keys) {
    setOwnProperty(out, key, rehydrateMultipartValue(record[key], form, depth + 1));
  }
  return out;
}
