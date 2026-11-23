import { checkoutQuery, checkoutUrl } from '../../src/members/subscribe/checkout-query';

export function verificationDestination(value: unknown): string {
  if (typeof value !== 'string' || value.length > 256) return '/sign-in';
  if (value === '/desk/sign-in' || /^\/analyst-invite\/[A-Za-z0-9_-]{43}$/.test(value)) return value;

  const [path, search] = value.split('?');
  if (path !== '/sign-in') return '/sign-in';
  return checkoutUrl('/sign-in', checkoutQuery(new URLSearchParams(search)));
}

/** Opening the link shows the confirmation page. An explicit submit verifies the address. */
export function verificationLink(authUrl: string, token: string): string {
  const source = new URL(authUrl);
  const url = new URL('/verify-email', source);
  url.searchParams.set('token', token);
  url.searchParams.set('next', verificationDestination(source.searchParams.get('callbackURL')));
  return url.toString();
}
