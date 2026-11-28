/** Native form navigation over the same endpoints used by enhanced submissions. */
import { formActionField, formInstanceField } from '@auwla/runtime';
import { formIssueErrors, type ServerFormState } from '@auwla/data/internal';
import { fromAnotherOrigin } from './request-origin';

export function isFormRequest(request: Request): boolean {
  const type = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  return type === 'application/x-www-form-urlencoded' || type === 'multipart/form-data';
}

/** Browser values stay strings or files. Repeated field names produce an array. */
export function formFields(fields: FormData): Record<string, FormDataEntryValue | FormDataEntryValue[]> {
  const result: Record<string, FormDataEntryValue | FormDataEntryValue[]> = Object.create(null);
  for (const [name, value] of fields) {
    const previous = result[name];
    if (Array.isArray(previous)) previous.push(value);
    else result[name] = previous === undefined ? value : [previous, value];
  }
  return result;
}

interface FormRender {
  readonly state: ServerFormState;
  readonly fields: FormData;
  readonly status: number;
  readonly cookies: readonly string[];
}

/** Fetch follows redirects itself. An enhanced form needs its document to follow instead. */
export async function enhancedFormResponse(request: Request, response: Response): Promise<Response> {
  if (request.headers.get('x-aw-form-action') !== '1' || response.status < 300 || response.status >= 400) {
    return response;
  }

  const location = response.headers.get('location');
  const destination = location === null ? null : URL.parse(location, request.url);
  if (destination === null) return response;
  await response.body?.cancel();

  const headers = new Headers({ 'cache-control': 'no-store' });
  for (const cookie of response.headers.getSetCookie()) headers.append('set-cookie', cookie);
  return Response.json({ error: 'server_form_redirect', location: destination.href }, {
    status: 409,
    headers,
  });
}

export async function submitNativeForm(
  request: Request,
  paths: ReadonlySet<string>,
  dispatch: (request: Request) => Promise<Response>,
  trustedOrigins?: ReadonlySet<string>,
): Promise<Response | FormRender | undefined> {
  if (!isFormRequest(request)) return undefined;
  if (fromAnotherOrigin(request, trustedOrigins)) return new Response('Cross-origin form submission', { status: 403 });
  const fields = await request.formData().catch(() => undefined);
  if (fields === undefined) return new Response('Invalid form body', { status: 400 });

  const path = fields.get(formActionField);
  if (path === null) return undefined;
  if (typeof path !== 'string' || !paths.has(path) || fields.getAll(formActionField).length !== 1) {
    return new Response('Unknown form action', { status: 400 });
  }
  const key = fields.get(formInstanceField);
  const instance = typeof key === 'string' && /^\d+$/.test(key) ? Number(key) : undefined;
  if (key !== null && (instance === undefined || !Number.isSafeInteger(instance) || fields.getAll(formInstanceField).length !== 1)) {
    return new Response('Invalid form instance', { status: 400 });
  }

  fields.delete(formActionField);
  fields.delete(formInstanceField);
  const headers = new Headers(request.headers);
  headers.delete('content-type');
  headers.delete('content-length');
  headers.delete('x-aw-stream');
  const result = await dispatch(new Request(new URL(path, request.url), {
    method: 'POST',
    headers,
    body: fields,
    signal: request.signal,
  }));
  if (result.status >= 300 && result.status < 400 && result.headers.has('location')) {
    return result;
  }

  const cookies = result.headers.getSetCookie();
  if (instance === undefined && result.ok) {
    await result.body?.cancel();
    const destination = new URL(request.url);
    const redirectHeaders = new Headers({
      location: destination.href,
      'cache-control': 'no-store',
    });
    for (const cookie of cookies) redirectHeaders.append('set-cookie', cookie);
    return new Response(null, { status: 303, headers: redirectHeaders });
  }

  const json = result.headers.get('content-type')?.includes('json');
  const body = result.body === null ? undefined : json
    ? await result.json().catch(() => undefined)
    : await result.text();
  const issues = formIssueErrors(body);
  const message = typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string'
    ? body.message
    : `Request failed with status ${result.status}`;
  // The body of an `error()` goes with it, as it does when the browser submits (`@auwla/data` forms).
  const errors = result.ok ? [] : issues?.length ? issues : [{ kind: 'submit' as const, message, status: result.status, data: body }];
  if (instance === undefined) {
    const errorHeaders = new Headers({
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    });
    for (const cookie of cookies) errorHeaders.append('set-cookie', cookie);
    return new Response(errors.map(error => error.message).join('\n'), {
      status: result.status,
      headers: errorHeaders,
    });
  }
  return {
    state: { path, instance, errors, hasResult: result.ok, ...(result.ok ? { result: body } : {}) },
    fields,
    status: result.ok ? 200 : result.status,
    cookies,
  };
}
