import { describe, expect, it } from 'bun:test';
import { createDefine, serve } from '@auwla/server';
import { createAuth, type AuthUser } from '../src/index';
import {
  betterAuthProvider,
  trustedOrigins,
  type BetterAuthLike,
} from '../src/better-auth';

interface BetterAppUser extends AuthUser {
  readonly role: 'admin' | 'member';
}

function getSetCookies(response: Response): string[] {
  return typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter((v): v is string => Boolean(v));
}

describe('@auwla/auth/better-auth adapter', () => {
  it('computes trustedOrigins with localhost and 127.0.0.1 pairing', () => {
    const origins = trustedOrigins('http://localhost:5173', 'https://app.example.com, https://admin.example.com');
    expect(origins).toContain('http://localhost:5173');
    expect(origins).toContain('http://127.0.0.1:5173');
    expect(origins).toContain('https://app.example.com');
    expect(origins).toContain('https://admin.example.com');
  });

  it('adapts Better Auth sessions, cookies, token stripping, error codes, forward(), and app.auth()', async () => {
    let getSessionCalls = 0;

    const fakeBetterAuth: BetterAuthLike = {
      api: {
        async getSession({ headers }) {
          getSessionCalls += 1;
          const cookie = headers.get('cookie') ?? '';
          if (!cookie.includes('better-auth.session_token=valid')) return null;
          return {
            session: {
              id: 'sess_1',
              userId: 'usr_1',
              token: 'secret-raw-session-token',
              expiresAt: new Date('2030-01-01T00:00:00.000Z'),
            },
            user: {
              id: 'usr_1',
              email: 'admin@example.com',
              name: 'Ada',
              emailVerified: true,
              role: 'admin',
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          };
        },
      },
      async handler(request) {
        const url = new URL(request.url);
        if (url.pathname === '/api/auth/sign-in/email') {
          const body = await request.json() as { email: string; password: string };
          if (body.email === 'rate@example.com') {
            return Response.json(
              { message: 'Too many requests.' },
              { status: 429, headers: { 'retry-after': '42' } },
            );
          }
          if (body.email === 'unverified@example.com') {
            const errRes = Response.json({ code: 'EMAIL_NOT_VERIFIED' }, { status: 403 });
            errRes.headers.append('set-cookie', 'better-auth.pending=1; Path=/; HttpOnly');
            return errRes;
          }
          if (body.email === 'crash@example.com') {
            return Response.json({ message: 'SQLITE_BUSY internal trace' }, { status: 500 });
          }
          const res = Response.json({
            token: 'secret-raw-session-token',
            user: {
              id: 'usr_1',
              email: body.email,
              name: 'Ada',
              emailVerified: true,
              role: 'admin',
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          });
          res.headers.append('set-cookie', 'better-auth.session_token=valid; Path=/; HttpOnly');
          res.headers.append('set-cookie', 'better-auth.session_data=cached; Path=/; HttpOnly');
          return res;
        }

        if (url.pathname === '/api/auth/sign-out') {
          const res = Response.json({ success: true });
          res.headers.append('set-cookie', 'better-auth.session_token=; Path=/; Max-Age=0');
          return res;
        }

        if (url.pathname === '/api/auth/organization/create') {
          const body = await request.json() as { name: string };
          const res = Response.json({ id: 'org_1', name: body.name, token: 'must-be-stripped' });
          res.headers.append('set-cookie', 'better-auth.active_org=org_1; Path=/; HttpOnly');
          return res;
        }

        if (url.pathname === '/api/auth/callback/github') {
          return new Response(null, { status: 302, headers: { location: '/dashboard' } });
        }

        return Response.json({ message: 'Not found' }, { status: 404 });
      },
    };

    const define = createDefine();
    const auth = createAuth(define, {
      provider: betterAuthProvider<BetterAppUser>(() => fakeBetterAuth),
    });

    const app = serve({ define });
    app.auth(auth);

    app.post('/signin', async (ctx) => auth.signIn(ctx, await ctx.request.json()));
    app.post('/signout', async (ctx) => auth.signOut(ctx));
    app.post('/org', async (ctx) => auth.forward(ctx, 'organization/create', await ctx.request.json()));
    app.get(
      '/admin',
      auth.require((session) => session.user.role === 'admin'),
      async (ctx) => {
        const s = await auth.session(ctx);
        return Response.json({ id: s?.id, role: s?.user.role, hasToken: 'token' in (s?.session ?? {}) });
      },
    );

    // 1. Sign-in forwards cookies (multiple Set-Cookie headers) and returns sanitized user
    const signin = await app.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'admin@example.com', password: 'secret' }),
    }));
    expect(signin.status).toBe(200);
    const signinBody = await signin.json() as Record<string, unknown>;
    expect(signinBody.email).toBe('admin@example.com');
    expect('token' in signinBody).toBe(false);
    const setCookies = getSetCookies(signin);
    expect(setCookies).toHaveLength(2);
    expect(setCookies[0]).toContain('better-auth.session_token=valid');
    expect(setCookies[1]).toContain('better-auth.session_data=cached');

    // 2. Session lookup caches per Request and strips raw token from session object
    getSessionCalls = 0;
    const adminRes = await app.fetch(new Request('https://app.test/admin', {
      headers: { cookie: 'better-auth.session_token=valid' },
    }));
    expect(adminRes.status).toBe(200);
    expect(getSessionCalls).toBe(1);
    await expect(adminRes.json()).resolves.toEqual({ id: 'sess_1', role: 'admin', hasToken: false });

    // 3. Error normalization: 429 preserves Retry-After, 403 EMAIL_NOT_VERIFIED, 500 masked
    const rateLimited = await app.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'rate@example.com', password: 'x' }),
    }));
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.headers.get('retry-after')).toBe('42');

    const unverified = await app.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'unverified@example.com', password: 'x' }),
    }));
    expect(unverified.status).toBe(403);
    expect(getSetCookies(unverified)[0]).toContain('better-auth.pending=1');
    await expect(unverified.json()).resolves.toEqual({
      message: 'Please verify your email address before signing in.',
    });

    const serverErr = await app.fetch(new Request('https://app.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ email: 'crash@example.com', password: 'x' }),
    }));
    expect(serverErr.status).toBe(500);
    await expect(serverErr.json()).resolves.toEqual({
      message: 'Authentication service is temporarily unavailable.',
    });

    // 4. forward() strips raw token and copies cookies
    const orgRes = await app.fetch(new Request('https://app.test/org', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test' },
      body: JSON.stringify({ name: 'Acme' }),
    }));
    expect(orgRes.status).toBe(200);
    await expect(orgRes.json()).resolves.toEqual({ id: 'org_1', name: 'Acme' });
    expect(getSetCookies(orgRes)[0]).toContain('better-auth.active_org=org_1');

    // 5. signOut copies clearing cookie
    const signout = await app.fetch(new Request('https://app.test/signout', {
      method: 'POST',
      headers: { origin: 'https://app.test' },
    }));
    expect(signout.status).toBe(200);
    expect(getSetCookies(signout)[0]).toContain('Max-Age=0');

    // 6. app.auth(auth) delegates /api/auth/* to Better Auth's HTTP handler
    const oauthCallback = await app.fetch(new Request('https://app.test/api/auth/callback/github?code=123'));
    expect(oauthCallback.status).toBe(302);
    expect(oauthCallback.headers.get('location')).toBe('/dashboard');
  });
});
