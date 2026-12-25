/**
 * A cookie that says a browser signed up for, or signed in to, an account before. It opens nothing.
 * It tells the owner's browser from a stranger's in two places:
 *
 * - Wrong passwords are counted apart for it, so a stranger who uses up an account's attempts
 *   doesn't lock its owner out.
 * - With `requirePasswordToVerify`, a verification link opened in it needs no password.
 */
import { getCookie, setCookie } from '@auwla/server';
import type { AuthUser, BuiltInAuthConfig } from '../types';
import { randomToken, signValue, verifySignedValue } from './crypto';
import { isHttpsRequest } from './http';

const YEAR = 60 * 60 * 24 * 365;

type DeviceConfig<TUser extends AuthUser> = Pick<BuiltInAuthConfig<TUser>, 'cookieName' | 'cookieDomain' | 'secret'>;

const cookieNameOf = (config: { readonly cookieName?: string }): string => `${config.cookieName ?? 'auwla_session'}_device`;

/** The id of this browser if it used `userId`'s account before, or `null`. */
export async function knownDevice<TUser extends AuthUser>(
  request: Request,
  config: DeviceConfig<TUser>,
  userId: string,
): Promise<string | null> {
  const cookie = getCookie(request, cookieNameOf(config));
  if (!cookie || !config.secret) return null;
  // `device:` sets it apart from the OAuth state, which the same secret signs.
  const [kind, id, ...user] = (await verifySignedValue(cookie, config.secret))?.split(':') ?? [];
  return kind === 'device' && id !== undefined && user.join(':') === userId ? id : null;
}

/** Makes this browser one that used `userId`'s account. */
export async function rememberDevice<TUser extends AuthUser>(
  request: Request,
  response: Response,
  config: DeviceConfig<TUser>,
  userId: string,
): Promise<void> {
  if (!config.secret || await knownDevice(request, config, userId) !== null) return;
  setCookie(response, cookieNameOf(config), await signValue(`device:${randomToken(12)}:${userId}`, config.secret), {
    httpOnly: true,
    secure: isHttpsRequest(request),
    sameSite: 'lax',
    path: '/',
    maxAge: YEAR,
    ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
  });
}
