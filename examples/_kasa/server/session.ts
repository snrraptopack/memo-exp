import { getCookie } from '@auwla/server';
import { define } from './define';

export const SESSION_COOKIE = 'kasa_session';
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

/** Reads the session cookie once per request and keeps the result in `state.session`. */
export const readSession = define.middleware(async (context, next) => {
  const id = getCookie(context.request, SESSION_COOKIE);
  if (id !== undefined) {
    const userId = await context.services.kasa.sessionUserId(id);
    if (userId !== null) {
      context.state.session = { id, userId };
    }
  }
  return next();
});
