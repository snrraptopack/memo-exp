/**
 * Cookies are `Secure` by default (`setCookie`), and a browser drops a `Secure` cookie sent over plain
 * HTTP: Safari even on `localhost`, every browser on a phone reaching the dev server by its address.
 * So in development only, a page on plain HTTP gets its cookies without `Secure`. A built server never
 * does this: behind a proxy that ends HTTPS, its requests look like plain HTTP.
 */
export function developmentCookies(request: Request, response: Response): Response {
  if (new URL(request.url).protocol !== 'http:') return response;
  const cookies = response.headers.getSetCookie();
  if (!cookies.some(isSecure)) return response;
  const headers = new Headers(response.headers);
  headers.delete('set-cookie');
  for (const cookie of cookies) headers.append('set-cookie', withoutSecure(cookie));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function isSecure(cookie: string): boolean {
  return cookie.split(';').some(attribute => attribute.trim().toLowerCase() === 'secure');
}

function withoutSecure(cookie: string): string {
  return cookie.split(';').filter(attribute => attribute.trim().toLowerCase() !== 'secure').join(';');
}
