import { json } from '@auwla/server';
import { emailConfigured } from '#server/email/resend';
import { authConfigured, getAuth } from '#server/auth/auth';
import { authRequest, refuse } from '#server/auth/request';
import { verificationDestination } from '#server/auth/verification-links';

export async function resendVerification(request: Request, email: string, destination: string) {
  if (!authConfigured() || !emailConfigured()) {
    return refuse('Verification email is temporarily unavailable.', 503);
  }

  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return refuse('Enter a valid email address.', 400);
  }

  const response = await getAuth().handler(authRequest(request, '/api/auth/send-verification-email', {
    email: cleanEmail,
    callbackURL: verificationDestination(destination),
  }));
  await response.body?.cancel();

  if (response.status === 429) {
    return refuse('Too many attempts. Try again shortly.', 429);
  }

  if (response.status >= 500) {
    return refuse('Verification email is temporarily unavailable.', 503);
  }

  return json({ requested: true as const });
}

export async function confirmVerification(request: Request, token: string, destination: string) {
  if (!authConfigured()) {
    return refuse('Email verification is temporarily unavailable.', 503);
  }

  if (typeof token !== 'string' || token.length > 2_048 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) {
    return refuse('This verification link is invalid. Request a new one.', 400);
  }

  const url = new URL('/api/auth/verify-email', request.url);
  url.searchParams.set('token', token);

  const headers = new Headers(request.headers);
  headers.delete('content-length');
  headers.delete('content-type');

  const response = await getAuth().handler(new Request(url, { headers }));
  await response.body?.cancel();

  if (response.status === 429) {
    return refuse('Too many attempts. Try again shortly.', 429);
  }

  if (!response.ok) {
    return refuse('This verification link is invalid or has expired. Request a new one.', 400);
  }

  return json({ next: verificationDestination(destination) });
}
