import { afterAll, describe, expect, it } from 'bun:test';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { createDefine, serve } from '@auwla/server';
import {
  createAuth,
  d1Store,
  hashPassword,
  randomToken,
  type AuthStore,
  type AuthUser,
  type D1DatabaseLike,
} from '../src/index';

const TEST_SECRET = randomToken(32);

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 15));
}

describe('@auwla/auth d1Store in real workerd (Miniflare D1)', () => {
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: 'export default { fetch() { return new Response("ok"); } }',
    d1Databases: { DB: 'auwla-auth-test-db' },
  }));

  afterAll(async () => {
    await mf.dispose();
  });

  it('enforces atomic single-use tokens, full session revocation, and full auth lifecycle on workerd D1', async () => {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    const store = d1Store(db);
    await store.migrate();

    // 1. Concurrent consumeToken against real workerd D1: strictly ONE wins.
    await store.createToken({
      purpose: 'reset',
      tokenHash: 'workerd_hash_1',
      email: 'workerd@example.com',
      userId: 'usr_w1',
      expiresAt: Date.now() + 60_000,
    });
    const [a, b, c] = await Promise.all([
      store.consumeToken('reset', 'workerd_hash_1'),
      store.consumeToken('reset', 'workerd_hash_1'),
      store.consumeToken('reset', 'workerd_hash_1'),
    ]);
    const winners = [a, b, c].filter((entry) => entry !== null);
    expect(winners).toHaveLength(1);
    expect(winners[0]!.email).toBe('workerd@example.com');

    // 2. Concurrent createSession writes followed by deleteUserSessions: ZERO survive.
    const expiresAt = Date.now() + 60_000;
    await Promise.all([
      store.createSession({ id: 'ws_1', userId: 'usr_w_sessions', expiresAt }),
      store.createSession({ id: 'ws_2', userId: 'usr_w_sessions', expiresAt }),
      store.createSession({ id: 'ws_3', userId: 'usr_w_sessions', expiresAt }),
    ]);
    await store.deleteUserSessions('usr_w_sessions');
    expect(await store.getSession('ws_1')).toBeNull();
    expect(await store.getSession('ws_2')).toBeNull();
    expect(await store.getSession('ws_3')).toBeNull();

    // 3. Full signUp -> session -> signOut on real workerd D1.
    const define = createDefine<Record<string, never>, { readonly env: { readonly DB: D1DatabaseLike } }>();
    const auth = createAuth(define, {
      resolve: (ctx) => ({
        store: d1Store(ctx.platform!.env.DB),
        secret: TEST_SECRET,
      }),
    });
    const app = serve({
      define,
      platform: () => ({ env: { DB: db } }),
    });
    app.post('/signup', async (ctx) => auth.signUp(ctx, await ctx.request.json()));
    app.get('/me', auth.require(), async (ctx) => Response.json((await auth.session(ctx))?.user));

    const signup = await app.fetch(new Request('https://worker.test/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ name: 'Cloudflare User', email: 'cf@example.com', password: 'cf-password-123' }),
    }));
    expect(signup.status).toBe(201);
    const cookie = (signup.headers.getSetCookie?.() ?? [])[0]!.split(';')[0]!;

    const me = await app.fetch(new Request('https://worker.test/me', { headers: { cookie } }));
    expect(me.status).toBe(200);
    await expect(me.json()).resolves.toMatchObject({ email: 'cf@example.com', name: 'Cloudflare User' });
  });

  it('rejects a paused old-password sign-in when password reset completes concurrently on workerd D1', async () => {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    const baseStore = d1Store(db);
    await baseStore.migrate();

    let pauseNextConditionalSession = false;
    let notifyPaused!: () => void;
    const paused = new Promise<void>((resolve) => {
      notifyPaused = resolve;
    });
    let resumeSignIn!: () => void;
    const gate = new Promise<void>((resolve) => {
      resumeSignIn = resolve;
    });

    const instrumentedStore: AuthStore<AuthUser> = {
      ...baseStore,
      async createSession(session) {
        if (pauseNextConditionalSession && session.sessionVersion !== undefined) {
          pauseNextConditionalSession = false;
          notifyPaused();
          await gate;
        }
        return baseStore.createSession(session);
      },
    };

    const resetTokens: string[] = [];
    const define = createDefine();
    const auth = createAuth(define, {
      store: instrumentedStore,
      secret: TEST_SECRET,
      email: {
        sendPasswordReset({ token }) {
          resetTokens.push(token);
        },
      },
    });
    const app = serve({ define });
    app.post('/signup', async (ctx) => auth.signUp(ctx, await ctx.request.json()));
    app.post('/signin', async (ctx) => auth.signIn(ctx, await ctx.request.json()));
    app.post('/forgot', async (ctx) => auth.requestPasswordReset(ctx, (await ctx.request.json() as { email: string }).email));
    app.post('/reset', async (ctx) => auth.resetPassword(ctx, await ctx.request.json()));
    app.get('/me', auth.require(), async (ctx) => Response.json((await auth.session(ctx))?.user));

    const signup = await app.fetch(new Request('https://worker.test/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'race-reset@example.com', password: 'old-password-123' }),
    }));
    expect(signup.status).toBe(201);
    const originalCookie = (signup.headers.getSetCookie?.() ?? [])[0]!.split(';')[0]!;

    // Start sign-in with the old password and pause right after PBKDF2 succeeds, before session insert.
    pauseNextConditionalSession = true;
    const pendingSignIn = app.fetch(new Request('https://worker.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'race-reset@example.com', password: 'old-password-123' }),
    }));
    await paused;

    // While sign-in is paused, complete a full password reset.
    await app.fetch(new Request('https://worker.test/forgot', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'race-reset@example.com' }),
    }));
    await flushMicrotasks();
    const resetRes = await app.fetch(new Request('https://worker.test/reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ token: resetTokens[0]!, password: 'new-password-456' }),
    }));
    expect(resetRes.status).toBe(200);

    // Resume the paused sign-in — it MUST fail with 401 and issue NO session cookie.
    resumeSignIn();
    const staleSignIn = await pendingSignIn;
    expect(staleSignIn.status).toBe(401);
    expect(staleSignIn.headers.getSetCookie?.() ?? []).toHaveLength(0);

    // Original session is revoked.
    const oldCheck = await app.fetch(new Request('https://worker.test/me', {
      headers: { cookie: originalCookie },
    }));
    expect(oldCheck.status).toBe(401);

    // New password signs in cleanly and accesses /me.
    const freshSignIn = await app.fetch(new Request('https://worker.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'race-reset@example.com', password: 'new-password-456' }),
    }));
    expect(freshSignIn.status).toBe(200);
    const freshCookie = (freshSignIn.headers.getSetCookie?.() ?? [])[0]!.split(';')[0]!;
    expect((await app.fetch(new Request('https://worker.test/me', { headers: { cookie: freshCookie } }))).status).toBe(200);
  });

  it('handles two concurrent first-time magic links for the same new email without 500 on workerd D1', async () => {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    const baseStore = d1Store(db);
    await baseStore.migrate();

    // Synchronize both concurrent redemptions right after getUserByEmail() returns null so both
    // race into createUser() against D1's UNIQUE(email) constraint.
    let waitingCount = 0;
    let releaseBoth!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });
    let barrierArmed = false;

    const racedStore: AuthStore<AuthUser> = {
      ...baseStore,
      async getUserByEmail(email) {
        const result = await baseStore.getUserByEmail(email);
        if (barrierArmed && result === null && email === 'race-magic@example.com') {
          waitingCount += 1;
          if (waitingCount === 2) {
            barrierArmed = false;
            releaseBoth();
          } else {
            await barrier;
          }
        }
        return result;
      },
    };

    const magicTokens: string[] = [];
    const define = createDefine();
    const auth = createAuth(define, {
      store: racedStore,
      secret: TEST_SECRET,
      email: {
        sendMagicLink({ token }) {
          magicTokens.push(token);
        },
      },
    });
    const app = serve({ define });
    app.post('/magic/send', async (ctx) => auth.sendMagicLink(ctx, (await ctx.request.json() as { email: string }).email));
    app.post('/magic/verify', async (ctx) => auth.verifyMagicLink(ctx, (await ctx.request.json() as { token: string }).token));
    app.get('/me', auth.require(), async (ctx) => Response.json((await auth.session(ctx))?.user));

    await app.fetch(new Request('https://worker.test/magic/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'race-magic@example.com' }),
    }));
    await app.fetch(new Request('https://worker.test/magic/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'race-magic@example.com' }),
    }));
    await flushMicrotasks();
    expect(magicTokens).toHaveLength(2);

    barrierArmed = true;
    const [res1, res2] = await Promise.all([
      app.fetch(new Request('https://worker.test/magic/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
        body: JSON.stringify({ token: magicTokens[0]! }),
      })),
      app.fetch(new Request('https://worker.test/magic/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
        body: JSON.stringify({ token: magicTokens[1]! }),
      })),
    ]);

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    const u1 = await res1.json() as AuthUser;
    const u2 = await res2.json() as AuthUser;
    expect(u1.id).toBe(u2.id);
    expect(u1.email).toBe('race-magic@example.com');

    const c1 = (res1.headers.getSetCookie?.() ?? [])[0]!.split(';')[0]!;
    const c2 = (res2.headers.getSetCookie?.() ?? [])[0]!.split(';')[0]!;
    expect((await app.fetch(new Request('https://worker.test/me', { headers: { cookie: c1 } }))).status).toBe(200);
    expect((await app.fetch(new Request('https://worker.test/me', { headers: { cookie: c2 } }))).status).toBe(200);
  });

  it('rejects a paused sign-up session when magic-link verification claims the unverified account on workerd D1', async () => {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    const baseStore = d1Store(db);
    await baseStore.migrate();

    let pauseSignUpSession = true;
    let notifyPaused!: () => void;
    const paused = new Promise<void>((resolve) => {
      notifyPaused = resolve;
    });
    let resumeSignUp!: () => void;
    const gate = new Promise<void>((resolve) => {
      resumeSignUp = resolve;
    });

    const instrumentedStore: AuthStore<AuthUser> = {
      ...baseStore,
      async createSession(session) {
        if (pauseSignUpSession) {
          pauseSignUpSession = false;
          notifyPaused();
          await gate;
        }
        return baseStore.createSession(session);
      },
    };

    const magicTokens: string[] = [];
    const define = createDefine();
    const auth = createAuth(define, {
      store: instrumentedStore,
      secret: TEST_SECRET,
      requireEmailVerification: false,
      email: {
        sendMagicLink({ token }) {
          magicTokens.push(token);
        },
      },
    });
    const app = serve({ define });
    app.post('/signup', async (ctx) => auth.signUp(ctx, await ctx.request.json()));
    app.post('/signin', async (ctx) => auth.signIn(ctx, await ctx.request.json()));
    app.post('/magic/send', async (ctx) => auth.sendMagicLink(ctx, (await ctx.request.json() as { email: string }).email));
    app.post('/magic/verify', async (ctx) => auth.verifyMagicLink(ctx, (await ctx.request.json() as { token: string }).token));
    app.get('/me', auth.require(), async (ctx) => Response.json((await auth.session(ctx))?.user));

    // Attacker starts sign-up and pauses right after createUser(), before createSession().
    const pendingSignUp = app.fetch(new Request('https://worker.test/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'paused-signup@example.com', password: 'attacker-password-1' }),
    }));
    await paused;

    // Real owner claims the unverified account via magic link (clears password & bumps session_version).
    await app.fetch(new Request('https://worker.test/magic/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'paused-signup@example.com' }),
    }));
    await flushMicrotasks();
    const magicRes = await app.fetch(new Request('https://worker.test/magic/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ token: magicTokens[0]! }),
    }));
    expect(magicRes.status).toBe(200);
    const ownerCookie = (magicRes.headers.getSetCookie?.() ?? [])[0]!.split(';')[0]!;

    // Resume the paused sign-up — it MUST NOT issue a usable session cookie.
    resumeSignUp();
    const staleSignUp = await pendingSignUp;
    expect(staleSignUp.status).toBe(401);
    expect(staleSignUp.headers.getSetCookie?.() ?? []).toHaveLength(0);

    // Owner's session works, and attacker's unverified password remains disabled.
    expect((await app.fetch(new Request('https://worker.test/me', { headers: { cookie: ownerCookie } }))).status).toBe(200);
    const attackerSignIn = await app.fetch(new Request('https://worker.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'paused-signup@example.com', password: 'attacker-password-1' }),
    }));
    expect(attackerSignIn.status).toBe(401);
  });

  it('upgrades existing D1 databases missing session_version idempotently via migrate()', async () => {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;

    // Create tables with the previous schema (no session_version column on users or sessions).
    await db.prepare(`CREATE TABLE IF NOT EXISTS legacy_auth_users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT,
      email_verified INTEGER NOT NULL DEFAULT 0,
      image TEXT,
      created_at TEXT NOT NULL,
      password_hash TEXT
    )`).run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS legacy_auth_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    )`).run();

    const existingHash = await hashPassword('legacy-password-1');
    await db
      .prepare(`INSERT INTO legacy_auth_users (id, email, name, email_verified, image, created_at, password_hash)
        VALUES (?, ?, ?, 1, NULL, ?, ?)`)
      .bind('usr_legacy_1', 'legacy@example.com', 'Legacy', new Date().toISOString(), existingHash)
      .run();

    const store = d1Store(db, { prefix: 'legacy_auth_' });
    // Running migrate() upgrades both tables and is safe to run repeatedly.
    await store.migrate();
    await store.migrate();

    const define = createDefine();
    const auth = createAuth(define, { store, secret: TEST_SECRET });
    const app = serve({ define });
    app.post('/signin', async (ctx) => auth.signIn(ctx, await ctx.request.json()));
    app.get('/me', auth.require(), async (ctx) => Response.json((await auth.session(ctx))?.user));

    const signin = await app.fetch(new Request('https://worker.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'legacy@example.com', password: 'legacy-password-1' }),
    }));
    expect(signin.status).toBe(200);
    const cookie = (signin.headers.getSetCookie?.() ?? [])[0]!.split(';')[0]!;
    const me = await app.fetch(new Request('https://worker.test/me', { headers: { cookie } }));
    expect(me.status).toBe(200);
    await expect(me.json()).resolves.toMatchObject({ email: 'legacy@example.com', name: 'Legacy' });
  });

  it('keeps both device sessions alive when two magic links concurrently claim an unverified account on workerd D1', async () => {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    const baseStore = d1Store(db);
    await baseStore.migrate();

    // Force BOTH concurrent magic-link redemptions to read the unverified user before either updates it,
    // AND delay the winner's stale-session cleanup until the second device has already inserted its session.
    let unverifiedReads = 0;
    let releaseReads!: () => void;
    const readBarrier = new Promise<void>((resolve) => {
      releaseReads = resolve;
    });
    let barrierArmed = false;

    let releaseCleanup!: () => void;
    const cleanupGate = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    let cleanupWaiting = false;

    const racedStore: AuthStore<AuthUser> = {
      ...baseStore,
      async getUserById(id) {
        const result = await baseStore.getUserById(id);
        if (barrierArmed && result && !result.user.emailVerified) {
          unverifiedReads += 1;
          if (unverifiedReads === 2) {
            barrierArmed = false;
            releaseReads();
          } else {
            await readBarrier;
          }
        }
        return result;
      },
      async deleteUserSessions(userId, options) {
        if (options?.beforeVersion !== undefined) {
          cleanupWaiting = true;
          await cleanupGate;
        }
        return baseStore.deleteUserSessions(userId, options);
      },
      async createSession(session) {
        const ok = await baseStore.createSession(session);
        if (cleanupWaiting) {
          cleanupWaiting = false;
          releaseCleanup();
        }
        return ok;
      },
    };

    const magicTokens: string[] = [];
    const define = createDefine();
    const auth = createAuth(define, {
      store: racedStore,
      secret: TEST_SECRET,
      requireEmailVerification: false,
      email: {
        sendMagicLink({ token }) {
          magicTokens.push(token);
        },
      },
    });
    const app = serve({ define });
    app.post('/signup', async (ctx) => auth.signUp(ctx, await ctx.request.json()));
    app.post('/signin', async (ctx) => auth.signIn(ctx, await ctx.request.json()));
    app.post('/magic/send', async (ctx) => auth.sendMagicLink(ctx, (await ctx.request.json() as { email: string }).email));
    app.post('/magic/verify', async (ctx) => auth.verifyMagicLink(ctx, (await ctx.request.json() as { token: string }).token));
    app.get('/me', auth.require(), async (ctx) => Response.json((await auth.session(ctx))?.user));

    // Create an unverified account with an active pre-claim session.
    const signup = await app.fetch(new Request('https://worker.test/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'two-devices@example.com', password: 'unverified-password-1' }),
    }));
    expect(signup.status).toBe(201);
    const attackerCookie = (signup.headers.getSetCookie?.() ?? [])[0]!.split(';')[0]!;

    // Issue two distinct magic links for two devices.
    await app.fetch(new Request('https://worker.test/magic/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'two-devices@example.com' }),
    }));
    await app.fetch(new Request('https://worker.test/magic/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'two-devices@example.com' }),
    }));
    await flushMicrotasks();
    expect(magicTokens).toHaveLength(2);

    // Redeem both magic links concurrently.
    barrierArmed = true;
    const [device1, device2] = await Promise.all([
      app.fetch(new Request('https://worker.test/magic/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
        body: JSON.stringify({ token: magicTokens[0]! }),
      })),
      app.fetch(new Request('https://worker.test/magic/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
        body: JSON.stringify({ token: magicTokens[1]! }),
      })),
    ]);

    expect(device1.status).toBe(200);
    expect(device2.status).toBe(200);
    const cookie1 = (device1.headers.getSetCookie?.() ?? [])[0]!.split(';')[0]!;
    const cookie2 = (device2.headers.getSetCookie?.() ?? [])[0]!.split(';')[0]!;

    // BOTH verified device cookies stay valid, while the pre-claim session and unverified password are dead.
    expect((await app.fetch(new Request('https://worker.test/me', { headers: { cookie: cookie1 } }))).status).toBe(200);
    expect((await app.fetch(new Request('https://worker.test/me', { headers: { cookie: cookie2 } }))).status).toBe(200);
    expect((await app.fetch(new Request('https://worker.test/me', { headers: { cookie: attackerCookie } }))).status).toBe(401);
    const oldPw = await app.fetch(new Request('https://worker.test/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify({ email: 'two-devices@example.com', password: 'unverified-password-1' }),
    }));
    expect(oldPw.status).toBe(401);
  });

  it('keeps the first device signed in when a second magic link that also read the account unverified finishes after it', async () => {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    const baseStore = d1Store(db);
    await baseStore.migrate();

    // Both redemptions read the account unverified; the first then finishes, cookie and all,
    // before the second goes on to claim it.
    let armed = false;
    let unverifiedReads = 0;
    let releaseFirst!: () => void;
    const bothRead = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let releaseSecond!: () => void;
    const firstSignedIn = new Promise<void>((resolve) => { releaseSecond = resolve; });
    let sessionsMade = 0;

    const store: AuthStore<AuthUser> = {
      ...baseStore,
      async getUserById(id) {
        const result = await baseStore.getUserById(id);
        if (armed && result && !result.user.emailVerified) {
          unverifiedReads += 1;
          if (unverifiedReads === 1) {
            await bothRead;
          } else {
            armed = false;
            releaseFirst();
            await firstSignedIn;
          }
        }
        return result;
      },
      async createSession(session) {
        const ok = await baseStore.createSession(session);
        if (armed || unverifiedReads === 2) {
          sessionsMade += 1;
          if (sessionsMade === 1) releaseSecond();
        }
        return ok;
      },
    };

    const magicTokens: string[] = [];
    const define = createDefine();
    const auth = createAuth(define, {
      store,
      secret: TEST_SECRET,
      requireEmailVerification: false,
      email: { sendMagicLink({ token }) { magicTokens.push(token); } },
    });
    const app = serve({ define });
    const post = (path: string, body: unknown) => app.fetch(new Request(`https://worker.test${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://worker.test' },
      body: JSON.stringify(body),
    }));
    app.post('/signup', async (ctx) => auth.signUp(ctx, await ctx.request.json()));
    app.post('/magic/send', async (ctx) => auth.sendMagicLink(ctx, (await ctx.request.json() as { email: string }).email));
    app.post('/magic/verify', async (ctx) => auth.verifyMagicLink(ctx, (await ctx.request.json() as { token: string }).token));
    app.get('/me', auth.require(), async (ctx) => Response.json((await auth.session(ctx))?.user));
    const me = async (cookie: string) => (await app.fetch(new Request('https://worker.test/me', { headers: { cookie } }))).status;

    expect((await post('/signup', { email: 'in-turn@example.com', password: 'unverified-password-1' })).status).toBe(201);
    await post('/magic/send', { email: 'in-turn@example.com' });
    await post('/magic/send', { email: 'in-turn@example.com' });
    await flushMicrotasks();
    expect(magicTokens).toHaveLength(2);

    armed = true;
    const [first, second] = await Promise.all([
      post('/magic/verify', { token: magicTokens[0]! }),
      post('/magic/verify', { token: magicTokens[1]! }),
    ]);
    expect(unverifiedReads).toBe(2);
    expect([first.status, second.status]).toEqual([200, 200]);
    const cookies = [first, second].map((response) => (response.headers.getSetCookie?.() ?? [])[0]!.split(';')[0]!);
    expect(await me(cookies[0]!)).toBe(200);
    expect(await me(cookies[1]!)).toBe(200);
  });
});
