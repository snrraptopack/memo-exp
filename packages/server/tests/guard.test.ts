/** `define.guard`: a check that puts what it found on `state`, before routes and server functions. */
import { describe, expect, it } from 'bun:test';
import { createDefine, error, serve } from '../src';
import { createServerFunctionRoutes, createServerRouter } from '../src/http-router';

interface Session { userId: string }
interface State { session?: Session }

const define = createDefine<State>();

/** Signed in as whoever `x-user` names. `checks` counts how often the session was looked up. */
function memberGuard() {
  const counted = { checks: 0 };
  const member = define.guard(async ({ request }) => {
    counted.checks++;
    const userId = request.headers.get('x-user');
    return userId === null
      ? error({ message: 'Sign in to continue.' }, { status: 401 })
      : { session: { userId } };
  });
  return { member, counted };
}

const get = (path: string, user?: string) =>
  new Request(`http://app.test${path}`, user === undefined ? {} : { headers: { 'x-user': user } });

describe('define.guard', () => {
  it('puts what it found on the state, or answers with what it returned', async () => {
    const { member } = memberGuard();
    const app = serve({ define });
    let ran = 0;
    app.get('/me', member, ({ state }) => { ran++; return state.session.userId; });

    expect(await (await app.fetch(get('/me', 'ada'))).text()).toBe('ada');
    const refused = await app.fetch(get('/me'));
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ message: 'Sign in to continue.' });
    expect(ran).toBe(1);
  });

  it('makes server functions it runs before, ahead of their own middleware', async () => {
    const { member } = memberGuard();
    const seen: unknown[] = [];
    const orders = member.function({
      middleware: [({ state }, next) => { seen.push(state.session.userId); return next(); }],
      async get({ state }) { return `orders of ${state.session.userId}`; },
    });
    const router = createServerRouter({
      routes: createServerFunctionRoutes([{
        id: 'orders/get', method: 'GET', path: '/_fn/orders/get', parameters: [],
        middleware: orders.middleware, handler: orders.handler,
      }] as never),
    });

    expect(await (await router.fetch(get('/_fn/orders/get', 'ada'))).text()).toBe('orders of ada');
    expect((await router.fetch(get('/_fn/orders/get'))).status).toBe(401);
    expect(seen).toEqual(['ada']);
  });

  it('runs once for a request, however often it is listed', async () => {
    const { member, counted } = memberGuard();
    const app = serve({ define });
    app.use('/account', member);
    app.get('/account/me', member, ({ state }) => state.session.userId);

    expect(await (await app.fetch(get('/account/me', 'ada'))).text()).toBe('ada');
    expect(counted.checks).toBe(1);
    expect(await (await app.fetch(get('/account/me', 'bob'))).text()).toBe('bob');
    expect(counted.checks).toBe(2);
  });

  it('is followed by another guard that reads what it found', async () => {
    const { member, counted } = memberGuard();
    const admin = member.guard(({ state }) =>
      state.session.userId === 'root' ? { role: 'admin' as const } : error({ message: 'Admins only.' }, { status: 403 }));
    const app = serve({ define });
    app.use('/admin', member);
    app.get('/admin/me', admin, ({ state }) => [state.session.userId, state.role]);

    expect(await (await app.fetch(get('/admin/me', 'root'))).json()).toEqual(['root', 'admin']);
    expect(counted.checks).toBe(1);
    expect((await app.fetch(get('/admin/me', 'ada'))).status).toBe(403);
    expect((await app.fetch(get('/admin/me'))).status).toBe(401);
  });

  it('that only refuses leaves the state as it was', async () => {
    const open = define.guard(({ request }) => {
      if (request.headers.get('x-user') === 'banned') return error({ message: 'No.' }, { status: 403 });
    });
    const app = serve({ define, state: () => ({ session: { userId: 'kept' } }) });
    app.get('/', open, ({ state }) => state);

    expect(await (await app.fetch(get('/'))).json()).toEqual({ session: { userId: 'kept' } });
    expect((await app.fetch(get('/', 'banned'))).status).toBe(403);
  });

  it('is asked again before a live read continues', async () => {
    let signedIn = true;
    const services = {};
    const member = define.guard(() => signedIn
      ? { session: { userId: 'ada' } }
      : error({ message: 'Signed out.' }, { status: 401 }));
    let value = 'first';
    const notes = member.function({
      async get({ state }) { return `${value} for ${state.session.userId}`; },
      live: ({ state }) => ['notes', state.session.userId],
    });
    const change = define.function({
      async post() { value = 'secret'; },
      updates: () => ['notes', 'ada'],
    });
    const router = createServerRouter({
      services,
      routes: createServerFunctionRoutes([
        { id: 'notes/get', path: '/_fn/notes/get', parameters: [], ...notes },
        { id: 'notes/set', path: '/_fn/notes/set', parameters: [], ...change },
      ] as never),
    });
    const live = await router.fetch(new Request('http://app.test/_fn/notes/get', { headers: { 'x-aw-stream': 'live' } }));
    const reader = live.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('first for ada');

    signedIn = false;
    await router.fetch(new Request('http://app.test/_fn/notes/set', { method: 'POST' }));
    let rest = '';
    for (let part = await reader.read(); !part.done; part = await reader.read()) rest += new TextDecoder().decode(part.value);
    expect(rest).not.toContain('secret');
    expect(rest).toContain('401');
  });

  it('refuses a check that is not a function', () => {
    expect(() => define.guard(undefined as never)).toThrow('a guard is given its check');
  });
});
