import { describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createDefine, serve } from '@auwla/server';
import {
  authSchema,
  authSchemaStatements,
  createAuth,
  d1AuthSchema,
  d1Store,
  hashPassword,
  memoryStore,
  randomToken,
  signValue,
  verifyPassword,
  verifySignedValue,
  type AuthUser,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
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

/** Wrap real SQLite (`bun:sqlite`) in Cloudflare D1's async `.prepare().bind().first()/.run()` shape. */
function createSqliteD1(): D1DatabaseLike {
  const sqlite = new Database(':memory:');
  const wrap = (query: string, params: unknown[]): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return wrap(query, values);
    },
    async first<T = Record<string, unknown>>() {
      // Yield a microtask to mirror async D1 RPC boundaries under concurrency tests.
      await Promise.resolve();
      const row = sqlite.query(query).get(...(params as never[])) as T | null | undefined;
      return row ?? null;
    },
    async run() {
      await Promise.resolve();
      const info = sqlite.query(query).run(...(params as never[]));
      return { success: true, meta: { changes: info.changes } };
    },
  });
  return {
    prepare(query: string) {
      return wrap(query, []);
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

    const unauth = await app.fetch(new Request('https://app.test/me'));
    expect(unauth.status).toBe(401);
    await expect(unauth.json()).resolves.toEqual({ message: 'Sign in to continue.' });

    const weak = await app.fetch(new Request('https://app.test/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'short' }),
    }));
    expect(weak.status).toBe(400);

    const crossOrigin = await app.fetch(new Request('https://app.test/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.test' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'strong-password-1' }),
    }));
    expect(crossOrigin.status).toBe(403);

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

    const duplicate = await app.fetch(new Request('https://app.test/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://trusted.example.com' },
      body: JSON.stringify({ email: 'ALICE@example.com', password: 'another-password-1' }),
    }));
    expect(duplicate.status).toBe(409);

    getSessionCalls = 0;
    const me = await app.fetch(new Request('https://app.test/me', { headers: { cookie } }));
    expect(me.status).toBe(200);
    expect(getSessionCalls).toBe(1);
    const meJson = await me.json() as { user: { email: string } };
    expect(meJson.user.email).toBe('alice@example.com');

    const adminDenied = await app.fetch(new Request('https://app.test/admin', { headers: { cookie } }));
    expect(adminDenied.status).toBe(403);
    await expect(adminDenied.json()).resolves.toEqual({ message: 'Admins only.' });

    const signout = await app.fetch(new Request('https://app.test/auth/signout', {
      method: 'POST',
      headers: { cookie, origin: 'https://app.test' },
    }));
    expect(signout.status).toBe(200);
    expect(getSetCookies(signout)[0]).toContain('Max-Age=0');

    const afterSignout = await app.fetch(new Request('https://app.test/me', { headers: { cookie } }));
    expect(afterSignout.status).toBe(401);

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

    const blockedSignin = await app.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'bob@example.com', password: 'initial-password' }),
    }));
    expect(blockedSignin.status).toBe(403);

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

    const replayVerify = await app.fetch(new Request('https://app.test/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentVerify[0]!.token }),
    }));
    expect(replayVerify.status).toBe(400);

    const forgotUnknown = await app.fetch(new Request('https://app.test/forgot', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'unknown@example.com' }),
    }));
    expect(forgotUnknown.status).toBe(200);
    await flushMicrotasks();
    expect(sentReset).toHaveLength(0);

    const forgotKnown = await app.fetch(new Request('https://app.test/forgot', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'bob@example.com' }),
    }));
    expect(forgotKnown.status).toBe(200);
    await flushMicrotasks();
    expect(sentReset).toHaveLength(1);

    const resetRes = await app.fetch(new Request('https://app.test/reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentReset[0]!.token, password: 'new-strong-password' }),
    }));
    expect(resetRes.status).toBe(200);

    const oldSessionCheck = await app.fetch(new Request('https://app.test/me', {
      headers: { cookie: sessionCookie },
    }));
    expect(oldSessionCheck.status).toBe(401);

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

    const replayMagic = await app.fetch(new Request('https://app.test/magic/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentMagic[0]!.token }),
    }));
    expect(replayMagic.status).toBe(400);
  });

  it('prevents pre-hijacking: magic-link and OAuth verification disable unverified passwords and revoke unverified sessions', async () => {
    const sentMagic: Array<{ email: string; token: string }> = [];
    const mockFetch: typeof globalThis.fetch = (async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://github.com/login/oauth/access_token') {
        return Response.json({ access_token: 'gh_token_prehijack' });
      }
      if (url === 'https://api.github.com/user') {
        return Response.json({ id: 999, name: 'Victim', avatar_url: null });
      }
      if (url === 'https://api.github.com/user/emails') {
        return Response.json([{ email: 'oauth-victim@example.com', primary: true, verified: true }]);
      }
      return new Response('not found', { status: 404 });
    }) as typeof globalThis.fetch;

    const define = createDefine();
    const auth = createAuth(define, {
      store: memoryStore(),
      secret: TEST_SECRET,
      requireEmailVerification: true,
      email: {
        sendMagicLink({ email, token }) {
          sentMagic.push({ email, token });
        },
      },
      oauth: {
        github: { clientId: 'gh_id', clientSecret: 'gh_secret' },
        fetch: mockFetch,
      },
    });

    const app = serve({ define });
    app.auth(auth);
    app.post('/signup', async (ctx) => auth.signUp(ctx, await ctx.request.json()));
    app.post('/signin', async (ctx) => auth.signIn(ctx, await ctx.request.json()));
    app.post('/magic/send', async (ctx) => {
      const { email } = await ctx.request.json() as { email: string };
      return auth.sendMagicLink(ctx, email);
    });
    app.post('/magic/verify', async (ctx) => {
      const { token } = await ctx.request.json() as { token: string };
      return auth.verifyMagicLink(ctx, token);
    });

    // 1. Magic-link pre-hijacking test:
    // Attacker pre-registers victim@example.com with attacker's password (unverified).
    const preSignup = await app.fetch(new Request('https://app.test/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'victim@example.com', password: 'attacker-password-1' }),
    }));
    expect(preSignup.status).toBe(201);

    // Password is rejected before verification (403).
    const beforeMagic = await app.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'victim@example.com', password: 'attacker-password-1' }),
    }));
    expect(beforeMagic.status).toBe(403);

    // Real owner signs in via magic link.
    await app.fetch(new Request('https://app.test/magic/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'victim@example.com' }),
    }));
    await flushMicrotasks();
    const magicOk = await app.fetch(new Request('https://app.test/magic/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentMagic[0]!.token }),
    }));
    expect(magicOk.status).toBe(200);
    expect((await magicOk.json() as AuthUser).emailVerified).toBe(true);

    // Attacker's unverified password MUST remain disabled (401) after magic-link sign-in!
    const afterMagic = await app.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'victim@example.com', password: 'attacker-password-1' }),
    }));
    expect(afterMagic.status).toBe(401);

    // 2. OAuth pre-hijacking test:
    // Attacker pre-registers oauth-victim@example.com with attacker's password (unverified).
    const preOAuthSignup = await app.fetch(new Request('https://app.test/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'oauth-victim@example.com', password: 'attacker-password-2' }),
    }));
    expect(preOAuthSignup.status).toBe(201);

    // Real owner signs in via GitHub OAuth.
    const start = await app.fetch(new Request('https://app.test/api/auth/oauth/github'));
    const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
    const oauthCookie = extractCookieHeader(start);
    const cb = await app.fetch(
      new Request(`https://app.test/api/auth/oauth/github/callback?code=c&state=${encodeURIComponent(state)}`, {
        headers: { cookie: oauthCookie },
      }),
    );
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toBe('/');

    // Attacker's pre-planted password MUST remain disabled (401) after OAuth sign-in!
    const afterOAuth = await app.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'oauth-victim@example.com', password: 'attacker-password-2' }),
    }));
    expect(afterOAuth.status).toBe(401);

    // 3. When requireEmailVerification is false, an unverified session opened by an attacker
    //    is revoked when the real owner claims the account via magic link, while an already-
    //    verified user keeps their password across magic-link sign-ins.
    const sentMagic2: Array<{ email: string; token: string }> = [];
    const sentVerify2: Array<{ email: string; token: string }> = [];
    const define2 = createDefine();
    const auth2 = createAuth(define2, {
      store: memoryStore(),
      secret: TEST_SECRET,
      requireEmailVerification: false,
      email: {
        sendVerification({ user, token }) {
          sentVerify2.push({ email: user.email, token });
        },
        sendMagicLink({ email, token }) {
          sentMagic2.push({ email, token });
        },
      },
    });
    const app2 = serve({ define: define2 });
    app2.post('/signup', async (ctx) => auth2.signUp(ctx, await ctx.request.json()));
    app2.post('/signin', async (ctx) => auth2.signIn(ctx, await ctx.request.json()));
    app2.post('/verify', async (ctx) => auth2.verifyEmail(ctx, (await ctx.request.json() as { token: string }).token));
    app2.post('/magic/send', async (ctx) => auth2.sendMagicLink(ctx, (await ctx.request.json() as { email: string }).email));
    app2.post('/magic/verify', async (ctx) => auth2.verifyMagicLink(ctx, (await ctx.request.json() as { token: string }).token));
    app2.get('/me', auth2.require(), async (ctx) => Response.json((await auth2.session(ctx))?.user));

    const attackerSignup = await app2.fetch(new Request('https://app.test/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'takeover@example.com', password: 'attacker-password-3' }),
    }));
    const attackerCookie = extractCookieHeader(attackerSignup);
    expect((await app2.fetch(new Request('https://app.test/me', { headers: { cookie: attackerCookie } }))).status).toBe(200);

    await app2.fetch(new Request('https://app.test/magic/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'takeover@example.com' }),
    }));
    await flushMicrotasks();
    await app2.fetch(new Request('https://app.test/magic/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentMagic2[0]!.token }),
    }));
    // Attacker's unverified session AND password are both dead.
    expect((await app2.fetch(new Request('https://app.test/me', { headers: { cookie: attackerCookie } }))).status).toBe(401);
    expect((await app2.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'takeover@example.com', password: 'attacker-password-3' }),
    }))).status).toBe(401);

    // Legitimate verified user keeps their password after a magic-link sign-in.
    await app2.fetch(new Request('https://app.test/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'legit@example.com', password: 'legit-password-1' }),
    }));
    await flushMicrotasks();
    await app2.fetch(new Request('https://app.test/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentVerify2[1]!.token }),
    }));
    await app2.fetch(new Request('https://app.test/magic/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'legit@example.com' }),
    }));
    await flushMicrotasks();
    await app2.fetch(new Request('https://app.test/magic/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ token: sentMagic2[1]!.token }),
    }));
    expect((await app2.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'legit@example.com', password: 'legit-password-1' }),
    }))).status).toBe(200);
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

    const startRes = await app.fetch(new Request('https://app.test/api/auth/oauth/github?redirectTo=/projects'));
    expect(startRes.status).toBe(302);
    const location = new URL(startRes.headers.get('location')!);
    expect(location.origin).toBe('https://github.com');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('code_challenge')).toBeTruthy();
    const state = location.searchParams.get('state')!;
    const oauthCookie = extractCookieHeader(startRes);
    expect(oauthCookie).toContain('auwla_session_oauth=');

    const tampered = await app.fetch(
      new Request('https://app.test/api/auth/oauth/github/callback?code=abc&state=wrong', {
        headers: { cookie: oauthCookie },
      }),
    );
    expect(tampered.status).toBe(302);
    expect(tampered.headers.get('location')).toBe('/sign-in?authError=invalid_oauth_state');
    expect(getSetCookies(tampered)[0]).toContain('Max-Age=0');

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

    // Custom OAuth provider using the shared OAuthProviderDefinition interface
    const customAuth = createAuth(define, {
      store: memoryStore(),
      secret: TEST_SECRET,
      oauth: {
        custom: [
          {
            clientId: 'discord_id',
            clientSecret: 'discord_secret',
            provider: {
              id: 'discord',
              defaultScopes: ['identify', 'email'],
              authorizeEndpoint: 'https://discord.com/oauth2/authorize',
              tokenEndpoint: 'https://discord.com/api/oauth2/token',
              authorizeParams: { response_type: 'code' },
              async fetchProfile(_fetch, token) {
                if (token !== 'discord_token_1') return null;
                return {
                  providerUserId: 'disc_7',
                  email: 'gamer@example.com',
                  emailVerified: true,
                  name: 'Gamer',
                  image: null,
                };
              },
            },
          },
        ],
        redirectTo: '/lobby',
        fetch: (async (input) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url === 'https://discord.com/api/oauth2/token') {
            return Response.json({ access_token: 'discord_token_1' });
          }
          return new Response('not found', { status: 404 });
        }) as typeof globalThis.fetch,
      },
    });
    const customApp = serve({ define });
    customApp.auth(customAuth);
    customApp.get('/me', async (ctx) => Response.json({ user: (await customAuth.session(ctx))?.user ?? null }));

    const dStart = await customApp.fetch(new Request('https://app.test/api/auth/oauth/discord'));
    expect(dStart.status).toBe(302);
    const dLoc = new URL(dStart.headers.get('location')!);
    expect(dLoc.origin).toBe('https://discord.com');
    const dState = dLoc.searchParams.get('state')!;
    const dCookie = extractCookieHeader(dStart);
    const dCb = await customApp.fetch(
      new Request(`https://app.test/api/auth/oauth/discord/callback?code=dc&state=${encodeURIComponent(dState)}`, {
        headers: { cookie: dCookie },
      }),
    );
    expect(dCb.status).toBe(302);
    expect(dCb.headers.get('location')).toBe('/lobby');
    const dSessionCookie = getSetCookies(dCb).find((c) => c.startsWith('auwla_session='))!.split(';')[0]!;
    const dMe = await customApp.fetch(new Request('https://app.test/me', { headers: { cookie: dSessionCookie } }));
    await expect(dMe.json()).resolves.toMatchObject({ user: { email: 'gamer@example.com', name: 'Gamer' } });
  });

  it('supports Cloudflare Workers D1 via d1Store() with atomic single-use tokens and race-free session revocation', async () => {
    interface WorkerPlatform {
      readonly env: {
        readonly DB: D1DatabaseLike;
        readonly AUTH_SECRET: string;
      };
    }

    const db = createSqliteD1();
    const store = d1Store(db);
    await store.migrate();

    // Schema helpers produce valid DDL for SQLite/D1, Postgres, and MySQL and reject unsafe prefixes
    expect(d1AuthSchema()).toBe(authSchema('sqlite'));
    expect(d1AuthSchema()).toContain('CREATE TABLE IF NOT EXISTS auwla_auth_users');
    expect(authSchema('postgres', { prefix: 'app_' })).toContain('CREATE TABLE IF NOT EXISTS app_users');
    expect(authSchema('postgres')).toContain('BOOLEAN NOT NULL DEFAULT FALSE');
    expect(authSchema('postgres')).toContain('REFERENCES auwla_auth_users(id) ON DELETE CASCADE');
    expect(authSchema('mysql')).toContain('VARCHAR(255) NOT NULL UNIQUE');
    expect(authSchemaStatements('mysql')).toHaveLength(4);
    expect(() => d1AuthSchema({ prefix: 'bad; DROP TABLE users;' })).toThrow(TypeError);

    // 1. Atomic single-use token consumption under concurrency:
    await store.createToken({
      purpose: 'reset',
      tokenHash: 'hash_atomic_1',
      email: 'worker@example.com',
      userId: 'usr_1',
      expiresAt: Date.now() + 60_000,
    });
    const [firstConsume, secondConsume] = await Promise.all([
      store.consumeToken('reset', 'hash_atomic_1'),
      store.consumeToken('reset', 'hash_atomic_1'),
    ]);
    const successes = [firstConsume, secondConsume].filter((r) => r !== null);
    expect(successes).toHaveLength(1);
    expect(successes[0]!.email).toBe('worker@example.com');

    // A reset ends every link of its kind for that address, and no other.
    const link = { email: 'worker@example.com', expiresAt: Date.now() + 60_000 };
    await store.createToken({ ...link, purpose: 'reset', tokenHash: 'older_1' });
    await store.createToken({ ...link, purpose: 'reset', tokenHash: 'older_2' });
    await store.createToken({ ...link, purpose: 'verify', tokenHash: 'other_purpose' });
    await store.createToken({ ...link, purpose: 'reset', tokenHash: 'other_person', email: 'else@example.com' });
    await store.deleteTokens!('reset', 'worker@example.com');
    expect(await store.consumeToken('reset', 'older_1')).toBeNull();
    expect(await store.consumeToken('reset', 'older_2')).toBeNull();
    expect(await store.consumeToken('verify', 'other_purpose')).not.toBeNull();
    expect(await store.consumeToken('reset', 'other_person')).not.toBeNull();

    // 2. Concurrent session writes are ALL revoked by deleteUserSessions():
    const expiresAt = Date.now() + 60_000;
    await Promise.all([
      store.createSession({ id: 'sess_a', userId: 'usr_concurrent', expiresAt }),
      store.createSession({ id: 'sess_b', userId: 'usr_concurrent', expiresAt }),
      store.createSession({ id: 'sess_c', userId: 'usr_concurrent', expiresAt }),
    ]);
    await store.deleteUserSessions('usr_concurrent');
    expect(await store.getSession('sess_a')).toBeNull();
    expect(await store.getSession('sess_b')).toBeNull();
    expect(await store.getSession('sess_c')).toBeNull();

    // 3. Full end-to-end Cloudflare Workers lazy platform.env flow with d1Store():
    const define = createDefine<Record<string, never>, WorkerPlatform>();
    const auth = createAuth(define, {
      resolve: (ctx) => ({
        store: d1Store(ctx.platform!.env.DB),
        secret: ctx.platform!.env.AUTH_SECRET,
      }),
    });

    const app = serve({
      define,
      platform: () => ({
        env: { DB: db, AUTH_SECRET: TEST_SECRET },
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

    // Fail-closed runtime check: a JavaScript store whose createSession() returns undefined
    // (instead of explicit `true`) must NOT cause a session cookie to be issued.
    const jsBase = memoryStore();
    const voidStore = {
      ...jsBase,
      async createSession(session: Parameters<typeof jsBase.createSession>[0]) {
        await jsBase.createSession(session);
        return undefined as unknown as boolean;
      },
    };
    const defineJs = createDefine();
    const jsAuth = createAuth(defineJs, { store: voidStore, secret: TEST_SECRET });
    const jsApp = serve({ define: defineJs });
    jsApp.post('/signup', async (ctx) => jsAuth.signUp(ctx, await ctx.request.json()));
    jsApp.post('/signin', async (ctx) => jsAuth.signIn(ctx, await ctx.request.json()));

    const jsSignup = await jsApp.fetch(new Request('https://js.test/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://js.test' },
      body: JSON.stringify({ email: 'js-void@example.com', password: 'strong-password-1' }),
    }));
    expect(jsSignup.status).toBe(401);
    expect(getSetCookies(jsSignup)).toHaveLength(0);

    const jsSignin = await jsApp.fetch(new Request('https://js.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://js.test' },
      body: JSON.stringify({ email: 'js-void@example.com', password: 'strong-password-1' }),
    }));
    expect(jsSignin.status).toBe(401);
    expect(getSetCookies(jsSignin)).toHaveLength(0);
  });
});
