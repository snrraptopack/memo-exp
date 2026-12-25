/** `auth.require()` as a guard: functions made with it have the session on `state`. */
import { expect, it } from 'bun:test';
import { createDefine, serve } from '@auwla/server';
import { createServerFunctionRoutes } from '@auwla/server/router';
import { createAuth, memoryStore } from '../src/index';

it('types and fills `state.session`, keeps the app\'s own state, and looks the session up once', async () => {
  const store = memoryStore();
  let lookups = 0;
  const define = createDefine<{ locale: string }>();
  const auth = createAuth(define, {
    store: { ...store, getSession: (id) => { lookups++; return store.getSession(id); } },
    secret: 'a secret of more than sixteen characters',
  });
  const member = auth.require();
  const nobody = auth.require(() => false, { forbidden: 'Not you.' });

  const hello = member.function({
    // The folder's `_middleware.ts` may have the guard as well.
    middleware: [member],
    async get(ctx, greeting: string) {
      // Another state type than `define`'s, and `auth.session` still takes the context.
      const again = await auth.session(ctx);
      return [greeting, ctx.state.session.user.email, ctx.state.locale.toUpperCase(), again?.userId === ctx.state.session.userId];
    },
  });
  const secret = nobody.function({ async get() { return 'secret'; } });
  // @ts-expect-error Without the guard there is no session on the state.
  define.function({ async get({ state }) { return state.session; } });

  const app = serve({ define, state: () => ({ locale: 'fr' }) });
  app.post('/up', async (ctx) => auth.signUp(ctx, { email: 'ada@example.com', password: 'correct horse battery' }));
  (app as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
    { id: 'hello', path: '/_fn/hello', parameters: [{ name: 'greeting', optional: false, queryKind: 'string' }], ...hello },
    { id: 'secret', path: '/_fn/secret', parameters: [], ...secret },
  ] as never));

  const signedUp = await app.fetch(new Request('https://app.test/up', { method: 'POST' }));
  const cookie = signedUp.headers.getSetCookie()[0]!.split(';')[0]!;
  const get = (path: string, headers: Record<string, string> = {}) => app.fetch(new Request(`https://app.test${path}`, { headers }));

  const answer = await get('/_fn/hello?greeting=hi', { cookie });
  expect([answer.status, await answer.json()]).toEqual([200, ['hi', 'ada@example.com', 'FR', true]]);
  expect(lookups).toBe(1);
  expect((await get('/_fn/hello?greeting=hi')).status).toBe(401);
  const refused = await get('/_fn/secret', { cookie });
  expect([refused.status, await refused.json()]).toEqual([403, { message: 'Not you.' }]);
});

it('gives a page its session from the request alone, as `$routed` names the fields it reads', async () => {
  const store = memoryStore();
  const secret = 'a secret of more than sixteen characters';
  const seen: unknown[] = [];
  const define = createDefine<{ locale: string }, { env: { secret: string } }>();
  const auth = createAuth(define, {
    resolve: ({ platform, url }) => {
      seen.push(url.pathname);
      return { store, secret: platform!.env.secret };
    },
  });
  const app = serve({ define, state: () => ({ locale: 'fr' }), platform: () => ({ env: { secret } }) });
  app.post('/up', async (ctx) => auth.signUp(ctx, { email: 'ada@example.com', password: 'correct horse battery' }));
  const signedUp = await app.fetch(new Request('https://app.test/up', { method: 'POST' }));
  const cookie = signedUp.headers.getSetCookie()[0]!.split(';')[0]!;

  const request = new Request('https://app.test/dashboard', { headers: { cookie } });
  expect((await auth.session({ request, platform: { env: { secret } } }))?.user.email).toBe('ada@example.com');
  expect(await auth.session({ request: new Request('https://app.test/'), platform: { env: { secret } } })).toBeNull();
  expect(seen).toEqual(['/up', '/dashboard', '/']);

  // Some of a context is not a whole one: what is missing is filled in, and what is given is kept.
  const some = new Request('https://app.test/some', { headers: { cookie } });
  expect((await auth.session({ request: some, requestId: 'r-1', platform: { env: { secret } } }))?.user.email).toBe('ada@example.com');
  expect(seen.at(-1)).toBe('/some');
});
