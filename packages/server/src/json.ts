import type { PageContent } from '@auwla/runtime';
import { assertNothingLost, inDevelopment, jsonResponse } from './json-check';

/** Type-only marker for JSON body inference in generated client declarations. */
declare const jsonBodyType: unique symbol;

export type JsonResponse<T> = Response & {
  readonly [jsonBodyType]: T;
};

/** A native Response; the extra type information only helps client inference. */
export function json<T>(data: T, init?: ResponseInit): JsonResponse<T> {
  if (inDevelopment()) assertNothingLost(data, 'json()');
  return jsonResponse(data, init) as JsonResponse<T>;
}

type JsonPrimitive = string | number | boolean | null;
type Dropped = undefined | symbol | ((...args: never[]) => unknown);

/**
 * What a server function's value is in the browser: what JSON makes of it. A `Date`, or anything
 * with `toJSON`, becomes what that returns (a string); a `Map` or a `Set` becomes `{}`; functions
 * and symbols leave an object, and become `null` in an array; a `BigInt` can't be sent. A page
 * stays a page.
 */
export type Jsonified<T> =
  0 extends (1 & T) ? T
  : unknown extends T ? T
  : T extends PageContent ? T
  : T extends { toJSON(...args: never[]): infer R } ? Jsonified<R>
  : T extends JsonPrimitive ? T
  : T extends bigint ? never
  : T extends Dropped ? undefined
  : T extends ReadonlyMap<unknown, unknown> | ReadonlySet<unknown> | WeakMap<object, unknown> | WeakSet<object> ? Record<string, never>
  : T extends readonly unknown[] ? { -readonly [K in keyof T]: T[K] extends Dropped ? null : Jsonified<T[K]> }
  : T extends object ? { -readonly [K in keyof T as K extends symbol ? never : T[K] extends Exclude<Dropped, undefined> ? never : K]: Jsonified<T[K]> }
  : T;
