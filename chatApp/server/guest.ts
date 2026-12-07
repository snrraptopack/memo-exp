import { getCookie, setCookie } from '@auwla/server';
import { define } from './define';

const COOKIE = 'ember_guest';
const MAX_AGE = 60 * 60 * 24 * 30;
const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const identifyGuest = define.middleware(async (context, next) => {
  const cookie = getCookie(context.request, COOKIE);
  const existing = cookie !== undefined && TOKEN.test(cookie);
  const token = existing ? cookie : crypto.randomUUID();

  // Messages expose a stable public ID while the cookie token stays with its browser.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  context.state.guestId = Array.from(new Uint8Array(digest).slice(0, 12), (byte) => byte.toString(16).padStart(2, '0')).join('');

  const response = await next();
  if (!existing) {
    setCookie(response, COOKIE, token, { maxAge: MAX_AGE });
  }

  return response;
});
