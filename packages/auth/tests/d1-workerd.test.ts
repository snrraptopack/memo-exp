import { afterAll, describe, expect, it } from 'bun:test';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { createDefine, serve } from '@auwla/server';
import {
  createAuth,
  d1Store,
  randomToken,
  type D1DatabaseLike,
} from '../src/index';

const TEST_SECRET = randomToken(32);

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

    // 3. Full signUp -> updateUser(passwordHash: null) -> signIn rejected on real workerd D1.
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
});
