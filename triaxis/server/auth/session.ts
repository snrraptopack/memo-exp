import { json } from '@auwla/server';
import { authConfigured, getAuth, isStaffRole } from '#server/auth/auth'
import { authRequest, copyCookies, isSameOrigin, originRefused, refuse } from '#server/auth/request';

/** The fields needed from both success and error replies. */
async function readBody(response: Response): Promise<{ code?: string; user?: { role?: unknown } } | null> {
  return await response.json().catch(() => null);
}

async function signIn(request: Request) {
  if (!isSameOrigin(request)) {
    return refuse('Sign in from the Triaxis site.', 403);
  }

  if (!authConfigured()) {
    return refuse('Run the local auth setup and restart the dev server to enable sign-in.', 503);
  }

  const response = await getAuth().handler(request);
  const body = await readBody(response);

  if (response.status === 403) {
    if (body?.code === 'EMAIL_NOT_VERIFIED') {
      return refuse('Verify your email address before signing in.', 403);
    }
    return originRefused(request);
  }

  if (response.status === 429) {
    const headers = new Headers();
    const retry = response.headers.get('Retry-After');

    if (retry) {
      headers.set('Retry-After', retry);
    }

    return refuse('Too many attempts. Try signing in again shortly.', 429, headers);
  }

  if (response.status >= 500) {
    return refuse('Sign-in is temporarily unavailable.', 503);
  }

  if (!response.ok) {
    return refuse('The email or password is incorrect.', 401);
  }

  // Forward the cookies while keeping Better Auth's session token out of the JSON payload.
  // The shared form uses the verified account's role to choose the destination.
  const signedIn = json({
    signedIn: true as const,
    staff: isStaffRole(body?.user?.role),
  });

  copyCookies(response, signedIn);
  return signedIn;
}

function validCredentials(email: unknown, password: unknown): email is string {
  return typeof email === 'string' && typeof password === 'string' && email.length <= 254 && password.length <= 128;
}

export function loginMember(request: Request, email: string, password: string) {
  if (!validCredentials(email, password)) {
    return refuse('Enter a valid email and password.', 400);
  }

  return signIn(authRequest(request, '/api/auth/sign-in/email', { email, password }));
}

export async function closeSession(request: Request) {
  if (!isSameOrigin(request)) {
    return refuse('Sign out from the Triaxis site.', 403);
  }

  if (!authConfigured()) {
    return refuse('Sign-out is unavailable.', 503);
  }

  const response = await getAuth().handler(authRequest(request, '/api/auth/sign-out', {}));
  await response.body?.cancel();

  if (!response.ok) {
    const status = response.status >= 400 ? response.status : 502;
    return refuse('Sign-out failed. Try again.', status);
  }

  const signedOut = json({ signedOut: true as const });
  copyCookies(response, signedOut);

  return signedOut;
}
