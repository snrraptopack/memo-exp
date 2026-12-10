import { describe, expect, it } from 'bun:test';
import { createDefine, serve } from '@auwla/server';
import {
  createAuth,
  hashPassword,
  kvStore,
  memoryStore,
  randomToken,
  signValue,
  verifyPassword,
  verifySignedValue,
  type AuthUser,
  type KVNamespaceLike,
} from '../src/index';

const TEST_SECRET = randomToken(32);

function extractCookieHeader(response: Response): string {
  const cookies = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter((v): v is string => Boolean(v));
  return cookies.map((entry) => entry.split(';')[0]!).join('; ');
}

function getSetCookies(response: Response): string[] {
  return typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter((v): v is string => Boolean(v));
}

function createMockKv(): KVNamespaceLike & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    async get(key) {
      return map.get(key) ?? null;
    },
    async put(key, value) {
      map.set(key, value);
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 15));
}

describe('@auwla/auth crypto primitives', () => {
  it('hashes and verifies passwords with unique salts and rejects invalid passwords', async () => {
    const h1 = await hashPassword('correct-horse-battery');
    const h2 = await hashPassword('correct-horse-battery');

    expect(h1).not.toBe(h2);
    expect(h1.startsWith('pbkdf2:sha256:100000:')).toBe(true);
    expect(await verifyPassword('correct-horse-battery', h1)).toBe(true);
    expect(await verifyPassword('wrong-password', h1)).toBe(false);
    expect(await verifyPassword('correct-horse-battery', 'malformed')).toBe(false);
  });

  it('signs and verifies HMAC values and rejects tampering or wrong secrets', async () => {
    const signed = await signValue('{"state":"abc"}', TEST_SECRET);
    expect(await verifySignedValue(signed, TEST_SECRET)).toBe('{"state":"abc"}');
    expect(await verifySignedValue(signed, 'wrong-secret')).toBeNull();
    expect(await verifySignedValue(`${signed}x`, TEST_SECRET)).toBeNull();
  });
});

describe('@auwla/auth built-in mode', () => {
  it('handles sign-up, session caching, require() guards, sign-out, sign-in, and CSRF checks', async () => {
    interface AppUser extends AuthUser {
      readonly role?: 'admin' | 'member';
    }

    const baseStore = memoryStore<AppUser>();
    let getSessionCalls = 0;
    const spiedStore = {
      ...baseStore,
      async getSession(id: string) {
        getSessionCalls += 1;
        return baseStore.getSession(id);
      },
    };

    const define = createDefine();
    const auth = createAuth(define, {
      store: spiedStore,
      secret: TEST_SECRET,
      trustedOrigins: ['https://trusted.example.com'],
    });

    const app = serve({ define });
    app.auth(auth);

    app.post('/auth/signup', async (ctx) => {
      const body = await ctx.request.json() as { name?: string; email: string; password: string };
      return auth.signUp(ctx, body);
    });
    app.post('/auth/signin', async (ctx) => {
      const body = await ctx.request.json() as { email: string; password: string };
      return auth.signIn(ctx, body);
    });
    app.post('/auth/signout', async (ctx) => auth.signOut(ctx));
    app.get('/me', auth.require(), async (ctx) => {
      // Call auth.session(ctx) twice more in the same request to verify WeakMap caching.
      const s1 = await auth.session(ctx);
      const s2 = await auth.session(ctx);
      expect(s1).toEqual(s2);
      return Response.json({ user: s1?.user ?? null });
    });
    app.get(
      '/admin',
      auth.require(async (session) => session.user.role === 'admin' || session.user.email === 'admin@example.com', {
        forbidden: 'Admins only.',
      }),
      async () => Response.json({ ok: true }),
    );

    // 1. Unauthenticated /me returns 401 with { message }
    const unauth = await app.fetch(new Request('https://app.test/me'));
    expect(unauth.status).toBe(401);
    await expect(unauth.json()).resolves.toEqual({ message: 'Sign in to continue.' });

    // 2. Weak password rejected with 400
    const weak = await app.fetch(new Request('https://app.test/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'short' }),
    }));
    expect(weak.status).toBe(400);

    // 3. Cross-origin signup rejected with 403
    const crossOrigin = await app.fetch(new Request('https://app.test/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.test' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'strong-password-1' }),
    }));
    expect(crossOrigin.status).toBe(403);

    // 4. Valid signup returns 201, strips passwordHash, sets Secure HttpOnly cookie over HTTPS
    const signup = await app.fetch(new Request('https://app.test/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ name: 'Alice', email: 'Alice@Example.com', password: 'strong-password-1' }),
    }));
    expect(signup.status).toBe(201);
    const createdUser = await signup.json() as Record<string, unknown>;
    expect(createdUser.email).toBe('alice@example.com');
    expect(createdUser.name).toBe('Alice');
    expect('passwordHash' in createdUser).toBe(false);

    const signupCookies = getSetCookies(signup);
    expect(signupCookies[0]).toContain('auwla_session=');
    expect(signupCookies[0]).toContain('HttpOnly');
    expect(signupCookies[0]).toContain('Secure');
    expect(signupCookies[0]).toContain('SameSite=Lax');

    const cookie = extractCookieHeader(signup);

    // 5. Duplicate email (case-insensitive) returns 409
    const duplicate = await app.fetch(new Request('https://app.test/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://trusted.example.com' },
      body: JSON.stringify({ email: 'ALICE@example.com', password: 'another-password-1' }),
    }));
    expect(duplicate.status).toBe(409);

    // 6. Authenticated /me hits store.getSession exactly ONCE across require() + two handler calls
    getSessionCalls = 0;
    const me = await app.fetch(new Request('https://app.test/me', { headers: { cookie } }));
    expect(me.status).toBe(200);
    expect(getSessionCalls).toBe(1);
    const meJson = await me.json() as { user: { email: string } };
    expect(meJson.user.email).toBe('alice@example.com');

    // 7. Predicate failure on /admin returns 403 with custom message
    const adminDenied = await app.fetch(new Request('https://app.test/admin', { headers: { cookie } }));
    expect(adminDenied.status).toBe(403);
    await expect(adminDenied.json()).resolves.toEqual({ message: 'Admins only.' });

    // 8. Sign-out revokes session and clears cookie
    const signout = await app.fetch(new Request('https://app.test/auth/signout', {
      method: 'POST',
      headers: { cookie, origin: 'https://app.test' },
    }));
    expect(signout.status).toBe(200);
    expect(getSetCookies(signout)[0]).toContain('Max-Age=0');

    const afterSignout = await app.fetch(new Request('https://app.test/me', { headers: { cookie } }));
    expect(afterSignout.status).toBe(401);

    // 9. Sign-in with wrong password or unknown email returns identical generic 401
    const badPw = await app.fetch(new Request('http://localhost:5173/auth/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5173' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'wrong-password' }),
    }));
    expect(badPw.status).toBe(401);
    await expect(badPw.json()).resolves.toEqual({ message: 'Invalid email or password.' });

    const badEmail = await app.fetch(new Request('http://localhost:5173/auth/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong-password' }),
    }));
    expect(badEmail.status).toBe(401);
    await expect(badEmail.json()).resolves.toEqual({ message: 'Invalid email or password.' });

    // 10. Valid sign-in over plain HTTP omits Secure flag so local dev cookies work
    const signinHttp = await app.fetch(new Request('http://localhost:5173/auth/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5173' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'strong-password-1' }),
    }));
    expect(signinHttp.status).toBe(200);
    expect(getSetCookies(signinHttp)[0]).not.toContain('Secure');
  });

  it('enforces email verification, password reset (revoking all sessions), and magic links', async () => {
    const sentVerify: Array<{ email: string; token: string; url: string }> = [];
    const sentReset: Array<{ email: string; token: string; url: string }> = [];
    const sentMagic: Array<{ email: string; token: string; url: string; existed: boolean }> = [];

    const define = createDefine();
    const auth = createAuth(define, {
      store: memoryStore(),
      secret: TEST_SECRET,
      requireEmailVerification: true,
      email: {
        sendVerification({ user, token, url }) {
          sentVerify.push({ email: user.email, token, url });
        },
        sendPasswordReset({ user, token, url }) {
          sentReset.push({ email: user.email, token, url });
        },
        sendMagicLink({ email, user, token, url }) {
          sentMagic.push({ email, token, url, existed: user !== null });
        },
      },
    });

    const app = serve({ define });
    app.post('/signup', async (ctx) => auth.signUp(ctx, await ctx.request.json()));
    app.post('/signin', async (ctx) => auth.signIn(ctx, await ctx.request.json()));
    app.post('/verify', async (ctx) => {
      const { token } = await ctx.request.json() as { token: string };
      return auth.verifyEmail(ctx, token);
    });
    app.post('/forgot', async (ctx) => {
      const { email } = await ctx.request.json() as { email: string };
      return auth.requestPasswordReset(ctx, email);
    });
    app.post('/reset', async (ctx) => auth.resetPassword(ctx, await ctx.request.json()));
    app.post('/magic/send', async (ctx) => {
      const { email } = await ctx.request.json() as { email: string };
      return auth.sendMagicLink(ctx, email);
    });
    app.post('/magic/verify', async (ctx) => {
      const { token } = await ctx.request.json() as { token: string };
      return auth.verifyMagicLink(ctx, token);
    });
    app.get('/me', auth.require(), async (ctx) => Response.json((await auth.session(ctx))?.user));

    // Sign up with requireEmailVerification: true -> no session cookie yet, verification email sent via after()
    const signup = await app.fetch(new Request('https://app.test/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ name: 'Bob', email: 'bob@example.com', password: 'initial-password' }),
    }));
    expect(signup.status).toBe(201);
    expect(getSetCookies(signup)).toHaveLength(0);
    await flushMicrotasks();
    expect(sentVerify).toHaveLength(1);
    expect(sentVerify[0]!.url).toContain('https://app.test/verify-email?token=');

    // Sign-in before verification returns 403
    const blockedSignin = await app.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'bob@example.com', password: 'initial-password' }),
    }));
    expect(blockedSignin.status).toBe(403);

    // Verify email consumes token once and signs user in
    const verifyRes = await app.fetch(new Request('https://app.test/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentVerify[0]!.token }),
    }));
    expect(verifyRes.status).toBe(200);
    const verifiedUser = await verifyRes.json() as AuthUser;
    expect(verifiedUser.emailVerified).toBe(true);
    const sessionCookie = extractCookieHeader(verifyRes);
    expect(sessionCookie).toContain('auwla_session=');

    // Reusing verification token fails with 400
    const replayVerify = await app.fetch(new Request('https://app.test/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentVerify[0]!.token }),
    }));
    expect(replayVerify.status).toBe(400);

    // Unknown email password reset returns 200 without sending email
    const forgotUnknown = await app.fetch(new Request('https://app.test/forgot', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'unknown@example.com' }),
    }));
    expect(forgotUnknown.status).toBe(200);
    await flushMicrotasks();
    expect(sentReset).toHaveLength(0);

    // Known email password reset sends token
    const forgotKnown = await app.fetch(new Request('https://app.test/forgot', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'bob@example.com' }),
    }));
    expect(forgotKnown.status).toBe(200);
    await flushMicrotasks();
    expect(sentReset).toHaveLength(1);

    // Completing password reset revokes existing sessions and updates password
    const resetRes = await app.fetch(new Request('https://app.test/reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentReset[0]!.token, password: 'new-strong-password' }),
    }));
    expect(resetRes.status).toBe(200);

    // Previous session is revoked
    const oldSessionCheck = await app.fetch(new Request('https://app.test/me', {
      headers: { cookie: sessionCookie },
    }));
    expect(oldSessionCheck.status).toBe(401);

    // Old password fails, new password succeeds
    const oldPw = await app.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'bob@example.com', password: 'initial-password' }),
    }));
    expect(oldPw.status).toBe(401);

    const newPw = await app.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'bob@example.com', password: 'new-strong-password' }),
    }));
    expect(newPw.status).toBe(200);

    // Magic link for brand-new passwordless user
    const sendMagic = await app.fetch(new Request('https://app.test/magic/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'carol@example.com' }),
    }));
    expect(sendMagic.status).toBe(200);
    await flushMicrotasks();
    expect(sentMagic).toHaveLength(1);
    expect(sentMagic[0]!.existed).toBe(false);

    const verifyMagic = await app.fetch(new Request('https://app.test/magic/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentMagic[0]!.token }),
    }));
    expect(verifyMagic.status).toBe(200);
    const carol = await verifyMagic.json() as AuthUser;
    expect(carol.email).toBe('carol@example.com');
    expect(carol.emailVerified).toBe(true);
    const carolCookie = extractCookieHeader(verifyMagic);

    const carolMe = await app.fetch(new Request('https://app.test/me', {
      headers: { cookie: carolCookie },
    }));
    expect(carolMe.status).toBe(200);

    // Reusing magic link fails
    const replayMagic = await app.fetch(new Request('https://app.test/magic/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentMagic[0]!.token }),
    }));
    expect(replayMagic.status).toBe(400);
  });

  it('runs GitHub & Google OAuth 2.0 + PKCE through app.auth() and prevents open redirects & tampered state', async () => {
    let seenCodeVerifier: string | null = null;
    const mockFetch: typeof globalThis.fetch = (async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://github.com/login/oauth/access_token') {
        const params = new URLSearchParams(String(init?.body ?? ''));
        seenCodeVerifier = params.get('code_verifier');
        return Response.json({ access_token: 'gh_token_123' });
      }
      if (url === 'https://api.github.com/user') {
        return Response.json({ id: 42, name: 'Octocat', avatar_url: 'https://github.com/octo.png' });
      }
      if (url === 'https://api.github.com/user/emails') {
        return Response.json([
          { email: 'octo@github.com', primary: true, verified: true },
        ]);
      }
      if (url === 'https://oauth2.googleapis.com/token') {
        return Response.json({ access_token: 'google_token_123' });
      }
      if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
        return Response.json({ sub: 'g-1', email: 'unverified@gmail.com', email_verified: false });
      }
      return new Response('not found', { status: 404 });
    }) as typeof globalThis.fetch;

    const define = createDefine();
    const auth = createAuth(define, {
      store: memoryStore(),
      secret: TEST_SECRET,
      oauth: {
        github: { clientId: 'gh_id', clientSecret: 'gh_secret' },
        google: { clientId: 'gg_id', clientSecret: 'gg_secret' },
        redirectTo: '/dashboard',
        fetch: mockFetch,
      },
    });

    const app = serve({ define });
    app.auth(auth);
    app.get('/me', async (ctx) => Response.json({ user: (await auth.session(ctx))?.user ?? null }));

    // 1. Start GitHub OAuth with safe redirectTo
    const startRes = await app.fetch(new Request('https://app.test/api/auth/oauth/github?redirectTo=/projects'));
    expect(startRes.status).toBe(302);
    const location = new URL(startRes.headers.get('location')!);
    expect(location.origin).toBe('https://github.com');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('code_challenge')).toBeTruthy();
    const state = location.searchParams.get('state')!;
    const oauthCookie = extractCookieHeader(startRes);
    expect(oauthCookie).toContain('auwla_session_oauth=');

    // 2. Callback with tampered state fails safely and clears state cookie
    const tampered = await app.fetch(
      new Request(`https://app.test/api/auth/oauth/github/callback?code=abc&state=wrong`, {
        headers: { cookie: oauthCookie },
      }),
    );
    expect(tampered.status).toBe(302);
    expect(tampered.headers.get('location')).toBe('/sign-in?authError=invalid_oauth_state');
    expect(getSetCookies(tampered)[0]).toContain('Max-Age=0');

    // 3. Valid callback exchanges PKCE verifier, creates user, sets session cookie, redirects to /projects
    const callback = await app.fetch(
      new Request(`https://app.test/api/auth/oauth/github/callback?code=gh_code&state=${encodeURIComponent(state)}`, {
        headers: { cookie: oauthCookie },
      }),
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('/projects');
    expect(seenCodeVerifier).toBeTruthy();

    const sessionCookie = getSetCookies(callback)
      .find((c) => c.startsWith('auwla_session='))!
      .split(';')[0]!;
    const meRes = await app.fetch(new Request('https://app.test/me', { headers: { cookie: sessionCookie } }));
    const me = await meRes.json() as { user: AuthUser };
    expect(me.user.email).toBe('octo@github.com');
    expect(me.user.emailVerified).toBe(true);

    // 4. Open redirect attempt (?redirectTo=//evil.com) falls back to configured default (/dashboard)
    const openRedirectStart = await app.fetch(
      new Request('https://app.test/api/auth/oauth/github?redirectTo=//evil.com'),
    );
    const st2 = new URL(openRedirectStart.headers.get('location')!).searchParams.get('state')!;
    const cookie2 = extractCookieHeader(openRedirectStart);
    const cb2 = await app.fetch(
      new Request(`https://app.test/api/auth/oauth/github/callback?code=gh_code&state=${encodeURIComponent(st2)}`, {
        headers: { cookie: cookie2 },
      }),
    );
    expect(cb2.headers.get('location')).toBe('/dashboard');

    // 5. Google callback rejects unverified email
    const gStart = await app.fetch(new Request('https://app.test/api/auth/oauth/google'));
    const gState = new URL(gStart.headers.get('location')!).searchParams.get('state')!;
    const gCookie = extractCookieHeader(gStart);
    const gCb = await app.fetch(
      new Request(`https://app.test/api/auth/oauth/google/callback?code=g_code&state=${encodeURIComponent(gState)}`, {
        headers: { cookie: gCookie },
      }),
    );
    expect(gCb.status).toBe(302);
    expect(gCb.headers.get('location')).toBe('/sign-in?authError=oauth_email_unverified');
  });

  it('supports Cloudflare Workers lazy platform.env resolution with kvStore()', async () => {
    interface WorkerPlatform {
      readonly env: {
        readonly SESSIONS: KVNamespaceLike;
        readonly AUTH_SECRET: string;
      };
    }

    const kv = createMockKv();
    const define = createDefine<Record<string, never>, WorkerPlatform>();
    const auth = createAuth(define, {
      resolve: (ctx) => ({
        store: kvStore(ctx.platform!.env.SESSIONS),
        secret: ctx.platform!.env.AUTH_SECRET,
      }),
    });

    const app = serve({
      define,
      platform: () => ({
        env: { SESSIONS: kv, AUTH_SECRET: TEST_SECRET },
      }),
    });
    app.auth(auth);
    app.post('/signup', async (ctx) => auth.signUp(ctx, await ctx.request.json()));
    app.get('/me', auth.require(), async (ctx) => Response.json((await auth.session(ctx))?.user));
    app.post('/signout', async (ctx) => auth.signOut(ctx));

    const signup = await app.fetch(new Request('https://worker.test/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ name: 'Worker User', email: 'worker@example.com', password: 'worker-password-1' }),
    }));
    expect(signup.status).toBe(201);
    const cookie = extractCookieHeader(signup);

    const me = await app.fetch(new Request('https://worker.test/me', { headers: { cookie } }));
    expect(me.status).toBe(200);
    await expect(me.json()).resolves.toMatchObject({ email: 'worker@example.com', name: 'Worker User' });

    const signout = await app.fetch(new Request('https://worker.test/signout', {
      method: 'POST',
      headers: { cookie, origin: 'https://worker.test' },
    }));
    expect(signout.status).toBe(200);

    const afterOut = await app.fetch(new Request('https://worker.test/me', { headers: { cookie } }));
    expect(afterOut.status).toBe(401);
  });
});
