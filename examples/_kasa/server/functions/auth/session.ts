import { deleteCookie, error, getCookie, json, setCookie } from '@auwla/server';
import { z } from 'zod';
import { define } from '../../define';
import { checkPassword, hashPassword } from '../../helpers/password';
import { publicUser } from '../../store/rows';
import { SESSION_COOKIE, SESSION_MAX_AGE } from '../../session';
import { HANDLE_PATTERN, MAX_NAME_LENGTH, cleanHandle, cleanLine } from '../../../shared/chat';

/** The signed-in person, or `null`. */
export const getMe = define.function({
  async get({ state, services }) {
    if (state.session === undefined) {
      return null;
    }
    const row = await services.kasa.userRow(state.session.userId);
    return row === null ? null : publicUser(row);
  },
});

/** Language and time zone, so times read the same on the server and in the browser. */
export const getPreferences = define.function({
  async get({ request }) {
    let language = request.headers.get('accept-language')?.split(/[,;]/)[0]?.trim() || 'en';
    try {
      Intl.getCanonicalLocales(language);
    } catch {
      // `*`, any language, is no language to write a date in.
      language = 'en';
    }
    const zone = getCookie(request, 'tz');
    let timeZone = 'UTC';
    if (zone !== undefined) {
      try {
        new Intl.DateTimeFormat('en', { timeZone: zone });
        timeZone = zone;
      } catch {
        // An unknown zone keeps UTC.
      }
    }
    return { language, timeZone };
  },
});

const Credentials = z.object({
  handle: z.string().transform(cleanHandle).pipe(
    z.string().regex(HANDLE_PATTERN, 'A username is 3 to 20 letters, numbers or underscores.'),
  ),
  password: z.string().min(6, 'Use at least 6 characters for your password.').max(200),
});

const SignUp = Credentials.extend({
  name: z.string().transform(cleanLine).pipe(
    z.string().min(1, 'Tell people your name.').max(MAX_NAME_LENGTH, `Keep your name under ${MAX_NAME_LENGTH} characters.`),
  ),
});

async function startSession(kasa: { createSession(userId: string): Promise<string> }, userId: string, body: unknown) {
  const id = await kasa.createSession(userId);
  const response = json(body);
  setCookie(response, SESSION_COOKIE, id, { maxAge: SESSION_MAX_AGE });
  return response;
}

export const signUp = define.function({
  input: SignUp,

  async post({ services }, { handle, password, name }) {
    if (await services.kasa.userByHandle(handle) !== null) {
      return error({ message: `@${handle} is taken. Try another username.`, field: 'handle' }, { status: 409 });
    }
    const { hash, salt } = await hashPassword(password);
    const user = await services.kasa.createUser({ handle, name, passwordHash: hash, salt });
    define.invalidate(['people']);
    return startSession(services.kasa, user.id, { id: user.id });
  },
});

export const signIn = define.function({
  input: Credentials,

  async post({ services }, { handle, password }) {
    const user = await services.kasa.userByHandle(handle);
    if (user === null || !await checkPassword(password, user.salt, user.password_hash)) {
      return error({ message: 'That username and password don’t match.' }, { status: 401 });
    }
    return startSession(services.kasa, user.id, { id: user.id });
  },
});

export const signOut = define.function({
  async post({ request, services }) {
    const id = getCookie(request, SESSION_COOKIE);
    if (id !== undefined) {
      await services.kasa.deleteSession(id);
    }
    const response = json({ signedOut: true });
    deleteCookie(response, SESSION_COOKIE);
    return response;
  },
});
