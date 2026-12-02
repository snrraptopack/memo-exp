import { json } from '@auwla/server';
import { emailConfigured } from '#server/email/resend';
import { authConfigured, getAuth } from '#server/auth/auth';
import { authRequest, isSameOrigin, originRefused, refuse } from './request';
import { verificationDestination } from '#server/auth/verification-links';

/** Creates an account and sends verification. Sign-in becomes available once the address is verified. */
export async function registerMember(request: Request, name: string, email: string, password: string, destination: string) {
  if (!isSameOrigin(request)) {
    return refuse('Sign up from the Triaxis site.', 403);
  }

  if (!authConfigured() || !emailConfigured()) {
    return refuse('Sign-up email is temporarily unavailable.', 503);
  }

  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

  if (cleanName.length < 2 || cleanName.length > 80) {
    return refuse('Enter your name, between 2 and 80 characters.', 400);
  }

  if (cleanEmail.length > 254 || !cleanEmail.includes('@')) {
    return refuse('Enter a valid email address.', 400);
  }

  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    return refuse('Use a password between 12 and 128 characters.', 400);
  }

  const response = await getAuth().handler(authRequest(request, '/api/auth/sign-up/email', {
    name: cleanName,
    email: cleanEmail,
    password,
    callbackURL: verificationDestination(destination),
  }));
  await response.body?.cancel();

  if (response.status === 403) {
    return originRefused(request);
  }

  if (response.status === 429) {
    return refuse('Too many attempts. Try again shortly.', 429);
  }

  if (response.status === 422) {
    // Better Auth's answer for an email that already has an account.
    return refuse('That email already has an account. Sign in instead.', 409);
  }

  if (response.status === 400) {
    return refuse('Check your name, email and password, then try again.', 400);
  }

  if (!response.ok) {
    console.warn(`[triaxis] Better Auth answered sign-up with ${response.status}.`);
    return refuse('Sign-up is temporarily unavailable.', 503);
  }

  return json({ signedUp: true as const });
}
