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

/** How many accounts a browser is remembered for, the latest ones: a cookie has little room. */
const ACCOUNTS = 10;

const cookieNameOf = (config: { readonly cookieName?: string }): string => `${config.cookieName ?? 'auwla_session'}_device`;

interface Device {
  readonly device: string;
  /** The accounts it used, latest first. A family shares a browser, and one person has two accounts. */
  readonly users: readonly string[];
}

/** What the cookie says, if this app signed it. */
async function deviceOf<TUser extends AuthUser>(request: Request, config: DeviceConfig<TUser>): Promise<Device | null> {
  const cookie = getCookie(request, cookieNameOf(config));
  if (!cookie || !config.secret) return null;
  const signed = await verifySignedValue(cookie, config.secret);
  if (signed === null) return null;
  try {
    // The same secret signs the OAuth state, which has neither field.
    const { device, users } = JSON.parse(signed) as Partial<Device>;
    return typeof device === 'string' && Array.isArray(users) ? { device, users } : null;
  } catch {
    return null;
  }
}

/** The id of this browser if it used `userId`'s account before, or `null`. */
export async function knownDevice<TUser extends AuthUser>(
  request: Request,
  config: DeviceConfig<TUser>,
  userId: string,
): Promise<string | null> {
  const known = await deviceOf(request, config);
  return known?.users.includes(userId) ? known.device : null;
}

/** Makes this browser one that used `userId`'s account, beside the others it used. */
export async function rememberDevice<TUser extends AuthUser>(
  request: Request,
  response: Response,
  config: DeviceConfig<TUser>,
  userId: string,
): Promise<void> {
  if (!config.secret) return;
  const known = await deviceOf(request, config);
  if (known?.users[0] === userId) return;
  const next: Device = {
    device: known?.device ?? randomToken(12),
    users: [userId, ...(known?.users ?? []).filter((user) => user !== userId)].slice(0, ACCOUNTS),
  };
  setCookie(response, cookieNameOf(config), await signValue(JSON.stringify(next), config.secret), {
    httpOnly: true,
    secure: isHttpsRequest(request),
    sameSite: 'lax',
    path: '/',
    maxAge: YEAR,
    ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
  });
}
