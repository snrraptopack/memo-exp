import { verificationDestination } from '#server/auth/verification-links';

export function passwordResetDestination(next: string) {
  const query = new URLSearchParams({ next: verificationDestination(next) });
  return `/reset-password?${query}`;
}

/** Keep the reset token on the Triaxis page until the user submits a new password. */
export function passwordResetLink(authUrl: string, token: string) {
  const source = new URL(authUrl);
  const callback = new URL(source.searchParams.get('callbackURL') || '/reset-password', source);
  const target = new URL(passwordResetDestination(callback.searchParams.get('next') ?? ''), source);
  target.searchParams.set('token', token);
  return target.toString();
}
