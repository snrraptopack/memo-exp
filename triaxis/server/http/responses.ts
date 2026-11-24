import { define } from '../define';

const sensitivePages = new Set(['/verify-email', '/reset-password', '/forgot-password']);

export function privateResponse(response: Response, noReferrer = false) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  if (noReferrer) {
    headers.set('Referrer-Policy', 'no-referrer');
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** SSR and Auwla's navigation endpoint can carry session data, including on public pages. */
export const protectPageResponses = define.middleware(async ({ url }, next) => {
  const response = await next();

  const path = url.pathname;
  const sensitive = sensitivePages.has(path) || path.startsWith('/analyst-invite/');
  const html = response.headers.get('Content-Type')?.includes('text/html');
  const redirect = response.status >= 300 && response.status < 400 && response.headers.has('Location');
  if (sensitive || html || redirect || path === '/_memoized/routed') {
    return privateResponse(response, sensitive);
  }

  return response;
});
