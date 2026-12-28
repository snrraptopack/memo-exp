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

/** Where a checked context keeps the one it was made from. Not private fields: see `RequestContext` (`http-router.ts`). */
const FROM = Symbol('auwla:checked-from');

/**
 * What a route with schemas gives its handler: its context with the checked parts beside the rest. A
 * class whose fields are all there from the start: an object spread together for each request, with
 * getters of its own, was a large part of what a short validated write cost (`bench/server`).
 */
class CheckedContext {
  readonly [FROM]: ServerContext<object, unknown, object>;
  readonly request: Request;
  params: unknown;
  query: unknown = undefined;
  body: unknown = undefined;
  readonly state: object;
  readonly platform: unknown;
  readonly services: object;

  constructor(context: ServerContext<object, unknown, object>) {
    this[FROM] = context;
    this.request = context.request;
    this.params = context.params;
    this.state = context.state;
    this.platform = context.platform;
    this.services = context.services;
  }

  // Both are made when first read.
  get url(): URL { return this[FROM].url; }
  get requestId(): string { return this[FROM].requestId; }
}

type Validate = StandardSchemaV1['~standard']['validate'];
type Checked = Awaited<ReturnType<Validate>>;

/** The handler, run with its request's checked parts beside the rest of its context. */
export function withRouteInput<TLocals extends object, TPlatform, TServices extends object>(
  schemas: RouteSchemas,
  handler: ServerHandler<TLocals, TPlatform, TServices>,
): ServerHandler<TLocals, TPlatform, TServices> {
  const parts = PARTS.flatMap((name) => {
    const standard = schemas[name]?.['~standard'];
    return standard === undefined ? [] : [{ name, validate: ((sent) => standard.validate(sent)) as Validate }];
  });

  /**
   * Checks the parts from `index` on, then runs the handler. Only what has to be waited for is: the
   * body, and a schema whose own check waits. So a write waits once, for its body, and is checked,
   * handled and answered in that one step. An `async` function for each made five promises of it.
   */
  const run = (context: CheckedContext, index: number): unknown => {
    for (let at = index; at < parts.length; at++) {
      const { name, validate } = parts[at]!;
      if (name === 'body') {
        return readBody(context.request, (sent) => next(context, at, validate(sent)));
      }
      const checked = validate(name === 'query' ? queryValues(context.request) : context.params);
      if (isWaiting(checked)) return next(context, at, checked);
      if (checked.issues !== undefined) return refusal(name, checked.issues);
      context[name] = checked.value;
    }
    // As the context itself is: assigning to it is a mistake, and fails.
    return handler(Object.freeze(context) as never);
  };

  const next = (context: CheckedContext, at: number, checked: Checked | PromiseLike<Checked>): unknown => {
    if (isWaiting(checked)) return Promise.resolve(checked).then((result) => next(context, at, result));
    const { name } = parts[at]!;
    if (checked.issues !== undefined) return refusal(name, checked.issues);
    context[name] = checked.value;
    return run(context, at + 1);
  };

  return ((context: ServerContext<object, unknown, object>) => run(new CheckedContext(context), 0)) as unknown as typeof handler;
}

function isWaiting<TValue>(value: TValue | PromiseLike<TValue>): value is PromiseLike<TValue> {
  return typeof (value as { readonly then?: unknown } | null)?.then === 'function';
}

/** The 400 that says what is wrong with a part of the request. */
function refusal(part: RoutePart, issues: NonNullable<Checked['issues']>): Response {
  return jsonResponse({
    error: 'invalid_request',
    message: `The request's ${part} is not valid`,
    in: part,
    issues: issues.map(({ message, path }) => ({ message, ...(path === undefined ? {} : { path: path.map(pathKey) }) })),
  }, { status: 400 });
}

/** Gives `use` the body's value, which may be anything JSON says, or answers the 400 for a body that can't be read. */
function readBody(request: Request, use: (value: unknown) => unknown): Promise<unknown> {
  const form = isFormRequest(request);
  const unreadable = (error: unknown): Response => {
    if (error instanceof BodyTooLargeError) throw error;
    return jsonResponse({
      error: 'invalid_request',
      message: form ? 'The request\'s body is not a valid form' : 'The request\'s body is not valid JSON',
      in: 'body',
    }, { status: 400 });
  };
  // `use` is not what `unreadable` answers for: the handler's own failure is the application's.
  return form
    ? request.formData().then((fields) => use(formFields(fields)), unreadable)
    : request.json().then(use, unreadable);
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
