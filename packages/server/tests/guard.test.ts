/** `define.guard`: a check that puts what it found on `state`, before routes and server functions. */
import { describe, expect, it, spyOn } from 'bun:test';
import { waitFor } from '../../../test-support/helpers';
import { createDefine, error, serve } from '../src';
import { createServerFunctionRoutes, createServerRouter } from '../src/http-router';
import { attachBunSockets } from '../src/websocket/ws-bun';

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

  it('guards a WebSocket as it opens, before each message it sends, and while it only listens', async () => {
    const signedIn = new Set(['ada', 'bob', 'cy']);
    const member = define.guard(({ request }) => {
      const userId = request.headers.get('x-user') ?? '';
      return signedIn.has(userId) ? { session: { userId } } : error({ message: 'Signed out.' }, { status: 401 });
    });
    const handled: string[] = [];
    const chat = member.function({
      websocket({ state }) {
        const { userId } = state.session;
        return { message(text: string) { handled.push(text); return `${userId}: ${text}`; } };
      },
      live: ({ state }) => ['chat', state.session.userId === '' ? 'nobody' : 'all'],
    });
    const router = createServerRouter({
      routes: createServerFunctionRoutes([{ id: 'chat', path: '/_fn/chat', parameters: [], ...chat }] as never),
    });
    const app = attachBunSockets({ fetch: (request: Request) => router.fetch(request) } as never, ['/_fn/chat']) as unknown as
      Pick<Bun.Serve.Options<undefined>, 'fetch'> & { websocket: Bun.WebSocketHandler<undefined> };
    using server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: app.fetch as never, websocket: app.websocket });
    const connect = (user: string) => {
      const frames: string[] = [];
      const socket = new WebSocket(`ws://127.0.0.1:${server.port}/_fn/chat?args=%7B%7D`, { headers: { 'x-user': user } } as never);
      const closed = new Promise<number>((resolve) => { socket.onclose = (event) => resolve(event.code); });
      socket.onmessage = (event) => { frames.push(String(event.data)); };
      return { frames, socket, closed, say: (id: number, value: string) => socket.send(JSON.stringify({ id, value })) };
    };

    // Not signed in: the socket never opens.
    const stranger = connect('eve');
    await stranger.closed;
    expect(stranger.frames).toEqual([]);

    const ada = connect('ada');
    const bob = connect('bob');
    await waitFor(() => expect([ada.frames.length, bob.frames.length]).toEqual([1, 1]));
    ada.say(1, 'hello');
    await waitFor(() => expect(bob.frames.join()).toContain('ada: hello'));

    // Signed out while connected: the next message is refused, not handled, and the socket is closed.
    signedIn.delete('ada');
    ada.say(2, 'still here?');
    expect(await ada.closed).toBe(1008);
    expect(ada.frames.at(-1)).toContain('"status":401');
    expect(handled).toEqual(['hello']);
    bob.say(1, 'bye');
    await waitFor(() => expect(bob.frames.join()).toContain('bob: bye'));

    // Signed out and only listening: gone before the room's next message, once the last check is 5 s old.
    const cy = connect('cy');
    await waitFor(() => expect(cy.frames).toHaveLength(1));
    signedIn.delete('cy');
    const real = performance.now.bind(performance);
    const clock = spyOn(performance, 'now').mockImplementation(() => real() + 5_000);
    try {
      bob.say(2, 'secret');
      expect(await cy.closed).toBe(1008);
      await waitFor(() => expect(bob.frames.join()).toContain('bob: secret'));
      expect(cy.frames.join()).not.toContain('secret');
    } finally {
      clock.mockRestore();
    }
    bob.socket.close();
  });

  it('refuses a check that is not a function', () => {
    expect(() => define.guard(undefined as never)).toThrow('a guard is given its check');
  });
});
