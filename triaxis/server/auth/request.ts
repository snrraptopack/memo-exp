import { error } from '@memoized-dom/server';

/** A refusal with `message` for the form to show. */
export function refuse(message: string, status: number, headers?: HeadersInit) {
  return error({ message }, { status, headers });
}

export function isSameOrigin(request: Request) {
  return request.headers.get('origin') === new URL(request.url).origin;
}

export function authRequest(request: Request, path: string, body?: Record<string, string>) {
  const headers = new Headers(request.headers);
  headers.delete('content-length');

  if (body) {
    headers.set('content-type', 'application/json');
  }

  return new Request(new URL(path, request.url), {
    method: 'POST',
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

export function copyCookies(from: Response, to: Response) {
  for (const cookie of from.headers.getSetCookie()) {
    to.headers.append('Set-Cookie', cookie);
  }
}

/**
 * Better Auth answers 403 when the page's address is not one it trusts (`trustedOrigins` in
 * auth.ts). That is a setup problem, not a wrong password, so it says so, and the server log
 * names the address and the setting that fixes it.
 */
export function originRefused(request: Request) {
  console.warn(
    `[triaxis] Better Auth refused a request from ${request.headers.get('origin') ?? 'an unknown origin'}. `
    + 'Open the site at BETTER_AUTH_URL, or add this address to BETTER_AUTH_TRUSTED_ORIGINS.',
  );
  return refuse('Sign-in is not set up for this address of the site. Try the address in the setup guide.', 403);
}
