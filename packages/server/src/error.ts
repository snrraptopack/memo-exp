import { jsonResponse } from './json-check';

/** Type-only marker: an HTTP failure is not a successful client result. It carries its body's type. */
declare const errorResponseType: unique symbol;

export type ErrorResponse<TData = unknown> = Response & {
  readonly [errorResponseType]: TData;
};

/**
 * Return an expected HTTP failure. Use `return error(...)` in handlers. Its body reaches the browser
 * typed: a form shows it in `form.errors`, as `data` (`#server-functions`, FINALIZE N2).
 */
export function error<TData>(data: TData, init: ResponseInit & { status: number }): ErrorResponse<TData> {
  const status = init?.status;
  if (!Number.isInteger(status) || status < 400 || status > 599) {
    throw new RangeError('error() requires an HTTP status between 400 and 599');
  }
  return jsonResponse(data, init) as ErrorResponse<TData>;
}
