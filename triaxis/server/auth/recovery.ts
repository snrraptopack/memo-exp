import { error, json } from '@memoized-dom/server';
import { emailConfigured } from '../email/resend';
import { authConfigured, getAuth } from './auth';
import { passwordResetDestination } from './recovery-links';
import { authRequest, isSameOrigin } from './routes';
import { verificationDestination } from './verification';

const privateHeaders = { 'Cache-Control': 'private, no-store' };

function refuse(message: string, status: number) {
  return error({ message }, { status, headers: privateHeaders });
}

export async function sendPasswordReset(request: Request, email: string, next: string) {
  if (!isSameOrigin(request)) return refuse('Request a reset from the Triaxis site.', 403);
  if (!authConfigured() || !emailConfigured()) return refuse('Password reset email is temporarily unavailable.', 503);

  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    return refuse('Enter a valid email address.', 400);
  }

  const response = await getAuth().handler(authRequest(request, '/api/auth/request-password-reset', {
    email: address,
    redirectTo: passwordResetDestination(next),
  }));
  await response.body?.cancel();

  if (response.status === 429) return refuse('Too many attempts. Try again shortly.', 429);
  if (!response.ok) return refuse('Password reset email is temporarily unavailable.', 503);
  return json({ requested: true as const }, { headers: privateHeaders });
}

export async function finishPasswordReset(request: Request, token: string, password: string, next: string) {
  if (!isSameOrigin(request)) return refuse('Reset your password from the Triaxis site.', 403);
  if (!authConfigured()) return refuse('Password reset is temporarily unavailable.', 503);
  if (typeof token !== 'string' || !/^[\w-]{20,128}$/.test(token)) {
    return refuse('This reset link is invalid. Request a new one.', 400);
  }
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    return refuse('Use a password between 12 and 128 characters.', 400);
  }

  const response = await getAuth().handler(authRequest(request, '/api/auth/reset-password', { token, newPassword: password }));
  await response.body?.cancel();

  if (response.status === 429) return refuse('Too many attempts. Try again shortly.', 429);
  if (response.status >= 500) return refuse('Password reset is temporarily unavailable.', 503);
  if (!response.ok) return refuse('This reset link is invalid or has expired. Request a new one.', 400);
  return json({ next: verificationDestination(next) }, { headers: privateHeaders });
}
