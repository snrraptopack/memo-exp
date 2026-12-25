/** What someone who isn't the account's owner may try. */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { createDefine, error, serve } from '@auwla/server';
import { createServerFunctionRoutes } from '@auwla/server/router';
import { createAuth, memoryStore, type AuthStore, type BuiltInAuthConfig } from '../src/index';
import { safeRedirectPath } from '../src/core/http';

const errors = spyOn(console, 'error').mockImplementation(() => {});
const mode = process.env.NODE_ENV;
afterEach(() => {
  errors.mockClear();
  process.env.NODE_ENV = mode;
});

interface Mail { kind: string; email: string; url: string }

function application(config: Partial<BuiltInAuthConfig> = {}, store: AuthStore = memoryStore()) {
  const mails: Mail[] = [];
  const define = createDefine();
  const auth = createAuth(define, {
    store,
    secret: 'a secret of more than sixteen characters',
    email: {
      sendVerification: ({ user, url }) => { mails.push({ kind: 'verify', email: user.email, url }); },
      sendPasswordReset: ({ user, url }) => { mails.push({ kind: 'reset', email: user.email, url }); },
      sendMagicLink: ({ email, url }) => { mails.push({ kind: 'magic', email, url }); },
    },
    oauth: {
      github: { clientId: 'id', clientSecret: 'secret' },
      redirectTo: '/home',
      fetch: (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('access_token')) return Response.json({ access_token: 'token' });
        if (url.endsWith('/emails')) return Response.json([{ email: 'octo@example.com', primary: true, verified: true }]);
        return Response.json({ id: 1, login: 'octo' });
      }) as typeof fetch,
    },
    ...config,
  });
  const app = serve({ define });
  app.auth(auth);
  const body = async <TBody>(request: Request) => await request.json() as TBody;
  app.post('/up', async (ctx) => auth.signUp(ctx, await body(ctx.request)));
  app.post('/in', async (ctx) => auth.signIn(ctx, await body(ctx.request)));
  app.post('/reset', async (ctx) => auth.requestPasswordReset(ctx, (await body<{ email: string }>(ctx.request)).email));
  app.post('/new-password', async (ctx) => auth.resetPassword(ctx, await body(ctx.request)));
  app.post('/magic', async (ctx) => auth.sendMagicLink(ctx, (await body<{ email: string }>(ctx.request)).email));
  app.post('/magic-in', async (ctx) => auth.verifyMagicLink(ctx, (await body<{ token: string }>(ctx.request)).token));
  app.post('/verify', async (ctx) => auth.sendVerification(ctx, (await body<{ email: string }>(ctx.request)).email));
  const post = (path: string, value: unknown, origin = 'https://app.test', headers: Record<string, string> = {}) =>
    app.fetch(new Request(`${origin}${path}`, { method: 'POST', body: JSON.stringify(value), headers: { 'content-type': 'application/json', ...headers } }));
  const settle = () => Bun.sleep(15);
  return { app, post, mails, settle, store };
}

const owner = { email: 'owner@example.com', password: 'correct horse battery' };
const tokenOf = (mail: Mail | undefined) => new URL(mail!.url).searchParams.get('token')!;

describe('the links in emails', () => {
  it('go to `baseUrl`, whatever address the request was sent to', async () => {
    const { post, mails, settle } = application({ baseUrl: 'https://example.com/anything' });
    process.env.NODE_ENV = 'production';
    await post('/up', owner);
    for (const path of ['/reset', '/magic', '/verify']) {
      expect((await post(path, { email: owner.email }, 'https://evil.test')).status).toBe(200);
    }
    await settle();
    // Sent after the answers, so in no set order.
    expect(mails.map((mail) => mail.kind).sort()).toEqual(['magic', 'reset', 'verify', 'verify']);
    for (const mail of mails) expect(new URL(mail.url).origin).toBe('https://example.com');
  });

  it('are not sent in production without `baseUrl`, and nothing is made', async () => {
    const { post, mails, settle, store } = application();
    process.env.NODE_ENV = 'production';
    for (const [path, value] of [['/up', owner], ['/reset', owner], ['/magic', owner], ['/verify', owner]] as const) {
      expect((await post(path, value, 'https://evil.test')).status).toBe(503);
    }
    await settle();
    expect(mails).toEqual([]);
    expect(await store.getUserByEmail(owner.email)).toBeNull();
    expect(String(errors.mock.calls[0]?.[0])).toContain('set `baseUrl` in createAuth()');
    // This machine's own address is nobody else's.
    expect((await post('/magic', owner, 'http://localhost:3000')).status).toBe(200);
  });

  it('refuse a `baseUrl` that is no address', async () => {
    const { post } = application({ baseUrl: 'example.com' });
    expect((await post('/magic', owner)).status).toBe(500);
  });

  it('let the site itself in behind a proxy that ends HTTPS', async () => {
    const { post } = application({ baseUrl: 'https://example.com' });
    expect((await post('/up', owner, 'http://internal:3000', { origin: 'https://example.com' })).status).toBe(201);
    expect((await post('/in', owner, 'http://internal:3000', { origin: 'https://evil.test' })).status).toBe(403);
  });
});

describe('where a sign-in ends', () => {
  it('is a path of this site, as a browser reads it', () => {
    for (const path of ['/\t/evil.test', '/\n/evil.test', '//evil.test', '/\\evil.test', '\t//evil.test', 'https://evil.test', '/ok\u0000', 'javascript:alert(1)']) {
      expect(safeRedirectPath(path, '/home')).toBe('/home');
    }
    for (const path of ['/', '/a/b?c=d&e=/f#g', '/caf\u00e9', '/a//b', '/@evil.test']) expect(safeRedirectPath(path, '/home')).toBe(path);
  });

  it('is not another site after OAuth', async () => {
    const { app } = application();
    const start = await app.fetch(new Request(`https://app.test/api/auth/oauth/github?redirectTo=${encodeURIComponent('/\t/evil.test')}`));
    const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
    const back = await app.fetch(new Request(`https://app.test/api/auth/oauth/github/callback?code=1&state=${state}`, {
      headers: { cookie: start.headers.getSetCookie()[0]!.split(';')[0]! },
    }));
    expect(back.headers.get('location')).toBe('/home');
  });
});

describe('signing in', () => {
  it('does the same work for an unknown email as for a wrong password', async () => {
    const { post } = application();
    await post('/up', owner);
    const derive = spyOn(globalThis.crypto.subtle, 'deriveBits');
    try {
      const worked = async (value: unknown) => {
        derive.mockClear();
        const response = await post('/in', value);
        return [response.status, derive.mock.calls.length, (derive.mock.calls[0]?.[0] as Pbkdf2Params | undefined)?.iterations];
      };
      const known = await worked({ ...owner, password: 'wrong password' });
      expect(known).toEqual([401, 1, 100_000]);
      expect(await worked({ email: 'nobody@example.com', password: 'wrong password' })).toEqual(known);
    } finally {
      derive.mockRestore();
    }
  });

  it('answers 400 for what is not text', async () => {
    const { post } = application();
    for (const value of [{ email: { a: 1 }, password: 'x' }, { email: owner.email, password: ['x'] }, { email: 1 }, {}]) {
      expect((await post('/in', value)).status).toBe(400);
    }
    expect((await post('/up', { email: [owner.email], password: owner.password })).status).toBe(400);
    expect((await post('/reset', { email: { a: 1 } })).status).toBe(400);
  });
});

it('a password reset ends the older links that were sent', async () => {
  const { post, mails, settle } = application();
  await post('/up', owner);
  await post('/up', { ...owner, email: 'other@example.com' });
  for (const [path, email] of [['/reset', owner.email], ['/reset', owner.email], ['/magic', owner.email], ['/reset', 'other@example.com']] as const) await post(path, { email });
  await settle();
  const [first, second, other] = mails.filter((mail) => mail.kind === 'reset');
  expect((await post('/new-password', { token: tokenOf(second), password: 'a new password' })).status).toBe(200);
  expect((await post('/new-password', { token: tokenOf(first), password: 'an attacker password' })).status).toBe(400);
  expect((await post('/magic-in', { token: tokenOf(mails.find((mail) => mail.kind === 'magic')) })).status).toBe(400);
  expect((await post('/in', { ...owner, password: 'a new password' })).status).toBe(200);
  // Someone else's are theirs.
  expect((await post('/new-password', { token: tokenOf(other), password: 'a new password' })).status).toBe(200);
});

it('a password reset proves the email, so the person can sign in after it', async () => {
  const { post, mails, settle } = application({ requireEmailVerification: true });
  await post('/up', owner);
  expect((await post('/in', owner)).status).toBe(403);
  await post('/reset', { email: owner.email });
  await settle();
  const token = tokenOf(mails.find((mail) => mail.kind === 'reset'));
  expect((await post('/new-password', { token, password: 'a new password' })).status).toBe(200);
  expect((await post('/in', { ...owner, password: 'a new password' })).status).toBe(200);
});

describe('a live read ends when its reader signs out', () => {
  type Protect = 'require' | 'guard';

  it.each<Protect>(['require', 'guard'])('behind %s', async (protect) => {
    const define = createDefine();
    const auth = createAuth(define, { store: memoryStore(), secret: 'a secret of more than sixteen characters' });
    // The guard the README gives: `state.session` is typed, and never null.
    const member = define.guard(async (ctx) => {
      const session = await auth.session(ctx);
      return session ? { session } : error({ message: 'Sign in to continue.' }, { status: 401 });
    });
    let note = 'first';
    const notes = protect === 'guard'
      ? member.function({ async get({ state }) { return `${note} for ${state.session.user.email}`; }, live: () => ['notes'] })
      : define.function({
        middleware: [auth.require()],
        async get(ctx) { return `${note} for ${(await auth.session(ctx))?.user.email}`; },
        live: () => ['notes'],
      });
    const change = define.function({ async post() { note = 'secret'; }, updates: () => ['notes'] });

    const app = serve({ define });
    app.post('/up', async (ctx) => auth.signUp(ctx, await ctx.request.json() as typeof owner));
    app.post('/out', (ctx) => auth.signOut(ctx));
    (app as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
      { id: 'notes/get', path: '/_fn/notes/get', parameters: [], ...notes },
      { id: 'notes/set', path: '/_fn/notes/set', parameters: [], ...change },
    ] as never));

    const signedUp = await app.fetch(new Request('https://app.test/up', { method: 'POST', body: JSON.stringify(owner) }));
    const cookie = signedUp.headers.getSetCookie()[0]!.split(';')[0]!;
    const live = await app.fetch(new Request('https://app.test/_fn/notes/get', { headers: { cookie, 'x-aw-stream': 'live' } }));
    const reader = live.body!.getReader();
    const decoder = new TextDecoder();
    expect(decoder.decode((await reader.read()).value)).toContain(`first for ${owner.email}`);

    await app.fetch(new Request('https://app.test/out', { method: 'POST', headers: { cookie } }));
    await app.fetch(new Request('https://app.test/_fn/notes/set', { method: 'POST' }));
    let rest = '';
    for (let part = await reader.read(); !part.done; part = await reader.read()) rest += decoder.decode(part.value);
    expect(rest).not.toContain('secret');
    expect(rest).toContain('401');
  });
});
