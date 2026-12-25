/**
 * What an application's own route is sent, checked before its handler runs:
 * `app.post('/notes', { body: NoteInput }, ({ body }) => …)`. A server function's `input` does the
 * same for a call from the app's pages (`server-function-arguments.ts`); a route answers other
 * programs too, so each part of its request has a schema of its own.
 *
 * A schema is any Standard Schema (Zod, Valibot, ArkType). The handler gets what it made of the
 * value, typed. Middleware runs first, so a caller who isn't let in learns nothing of the input.
 */
import type { StandardSchemaV1 } from '@auwla/data';
import type { ServerContext, ServerHandler } from './http-router';
import { formFields, isFormRequest } from './native-forms';
import { BodyTooLargeError } from './request-body';
import { requestQuery } from './request-path';
import { jsonResponse } from './json-check';

export interface RouteSchemas {
  /** The body: JSON, or a form's fields. A repeated field is an array. */
  readonly body?: StandardSchemaV1;
  /** The query's names and values, as text: use a coercing schema for a number. A repeated name is an array. */
  readonly query?: StandardSchemaV1;
  /** The path's parameters, as text. */
  readonly params?: StandardSchemaV1;
}

type RoutePart = keyof RouteSchemas;
const PARTS: readonly RoutePart[] = ['params', 'query', 'body'];

/** Whether a route's first argument is its schemas, not a middleware or its handler. */
export function isRouteSchemas(value: unknown): value is RouteSchemas {
  return typeof value === 'object' && value !== null;
}

/** Fail as the route is registered, not on its first request. */
export function checkRouteSchemas(method: string, path: string, schemas: RouteSchemas): void {
  const route = `${method} route '${path}'`;
  for (const [name, schema] of Object.entries(schemas)) {
    if (!PARTS.includes(name as RoutePart)) {
      throw new TypeError(`auwla: ${route} has an option '${name}'. It takes schemas for \`body\`, \`query\` and \`params\``);
    }
    if (schema !== undefined && typeof (schema as StandardSchemaV1)?.['~standard']?.validate !== 'function') {
      throw new TypeError(`auwla: the \`${name}\` of ${route} must be a Standard Schema, such as Zod's \`z.object({ … })\``);
    }
  }
  if (schemas.body !== undefined && (method === 'GET' || method === 'HEAD')) {
    throw new TypeError(`auwla: ${route} has a \`body\` schema, but a ${method} request has no body. Use \`query\``);
  }
}

/** The handler, run with its request's checked parts beside the rest of its context. */
export function withRouteInput<TLocals extends object, TPlatform, TServices extends object>(
  schemas: RouteSchemas,
  handler: ServerHandler<TLocals, TPlatform, TServices>,
): ServerHandler<TLocals, TPlatform, TServices> {
  return async (context) => {
    const input = await readRouteInput(context, schemas);
    if (input instanceof Response) return input;
    // Spelled out rather than spread, which would read `url` and `requestId` and so make them.
    return handler(Object.freeze({
      request: context.request,
      get url() { return context.url; },
      params: context.params,
      state: context.state,
      platform: context.platform,
      services: context.services,
      get requestId() { return context.requestId; },
      ...input,
    }) as typeof context);
  };
}

/** The checked parts of a request, or the 400 that says what is wrong with it. */
async function readRouteInput(
  context: ServerContext<object, unknown, object>,
  schemas: RouteSchemas,
): Promise<Partial<Record<RoutePart, unknown>> | Response> {
  const input: Partial<Record<RoutePart, unknown>> = {};
  for (const part of PARTS) {
    const schema = schemas[part];
    if (schema === undefined) continue;
    let sent: unknown;
    if (part === 'body') {
      const body = await readBody(context.request);
      if (body instanceof Response) return body;
      sent = body.value;
    } else {
      sent = part === 'query' ? queryValues(context.request) : context.params;
    }
    const checked = await schema['~standard'].validate(sent);
    if (checked.issues !== undefined) {
      return jsonResponse({
        error: 'invalid_request',
        message: `The request's ${part} is not valid`,
        in: part,
        issues: checked.issues.map(({ message, path }) => ({ message, ...(path === undefined ? {} : { path: path.map(pathKey) }) })),
      }, { status: 400 });
    }
    input[part] = checked.value;
  }
  return input;
}

/** The body's value, in an object of its own, since the value itself may be anything JSON says. */
async function readBody(request: Request): Promise<{ readonly value: unknown } | Response> {
  const form = isFormRequest(request);
  try {
    return { value: form ? formFields(await request.formData()) : await request.json() };
  } catch (error) {
    if (error instanceof BodyTooLargeError) throw error;
    return jsonResponse({
      error: 'invalid_request',
      message: form ? 'The request\'s body is not a valid form' : 'The request\'s body is not valid JSON',
      in: 'body',
    }, { status: 400 });
  }
}

function queryValues(request: Request): Record<string, string | string[]> {
  const values = Object.create(null) as Record<string, string | string[]>;
  for (const [name, value] of requestQuery(request)) {
    const known = values[name];
    if (known === undefined) values[name] = value;
    else if (Array.isArray(known)) known.push(value);
    else values[name] = [known, value];
  }
  return values;
}

/** A schema may give a path's step as a key, or as an object holding it. */
function pathKey(step: PropertyKey | { readonly key: PropertyKey }): string | number {
  const key = typeof step === 'object' ? step.key : step;
  return typeof key === 'symbol' ? String(key) : key;
}
