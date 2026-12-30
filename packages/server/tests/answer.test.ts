/** A request nothing waits for is answered at once, and waits for exactly what it must (`answer.ts`). */
import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, expect, it } from 'bun:test';
import { after, createDefine, error, serve } from '../src';
import { ANSWER, settled, type Answer } from '../src/answer';
import { createServerFunctionRoutes, createServerRouter } from '../src/http-router';
import { liveHub } from '../src/live';

const define = createDefine<{ user?: string }>();
const get = (path: string, init?: RequestInit) => new Request(`http://app.test${path}`, init);

/** What a built host asks for: the answer, not a promise of it. The first request builds the application. */
async function answers(app: { fetch(request: Request): Promise<Response> }): Promise<(request: Request) => Answer> {
  await app.fetch(get('/'));
  return Reflect.get(app.fetch, ANSWER) as (request: Request) => Answer;
}

describe('a request whose handler waits for nothing', () => {
  it('is answered at once, through middleware and guards that wait for nothing', async () => {
    const order: string[] = [];
    const member = define.guard(({ request }) => {
      const user = request.headers.get('x-user');
      return user === null ? error({ message: 'Sign in' }, { status: 401 }) : { user };
    });
    const app = serve({ define });
    app.use((_context, next) => { order.push('first'); return next(); });
    app.get('/plain/:id', ({ params }) => params);
    app.get('/me', member, ({ state }) => { order.push('handler'); return state.user; });
    app.post('/write', () => 'written');
    const answer = await answers(app);
    order.length = 0;

    const me = answer(get('/me', { headers: { 'x-user': 'ada' } }));
    expect(me).toBeInstanceOf(Response);
    expect(order).toEqual(['first', 'handler']);
    expect(await (me as Response).text()).toBe('ada');
    const refused = answer(get('/me')) as Response;
    expect(refused.status).toBe(401);
    expect(await (answer(get('/plain/7')) as Response).json()).toEqual({ id: '7' });
    expect(answer(get('/write', { method: 'POST', body: 'x', headers: { 'content-length': '1' } }))).toBeInstanceOf(Response);
    expect((answer(get('/write')) as Response).status).toBe(405);
  });

  it('is a promise from `fetch`, one that failed too', async () => {
    const app = serve({ define, state: ({ url }) => { if (url.endsWith('/broken')) throw new Error('no state'); return {}; } });
    app.get('/', () => 'ok');
    await app.fetch(get('/'));
    const answer = app.fetch(get('/'));
    expect(answer).toBeInstanceOf(Promise);
    await answer;
    const failed = app.fetch(get('/broken'));
    expect(failed).toBeInstanceOf(Promise);
    expect(failed).rejects.toThrow('no state');
  });

  it('is answered by `onError` when it throws, at once or later', async () => {
    const seen: unknown[] = [];
    const app = serve({ define, onError: (failure) => { seen.push((failure as Error).message); return new Response('sorry', { status: 503 }); } });
    app.get('/now', () => { throw new Error('now'); });
    app.get('/later', async () => { throw new Error('later'); });
    app.get('/behind', (_context, next) => next(), () => { throw new Error('behind'); });
    for (const path of ['/now', '/later', '/behind']) expect((await app.fetch(get(path))).status).toBe(503);
    expect(seen).toEqual(['now', 'later', 'behind']);
  });

  it('still starts work asked for with `after`, during it and once it is answered', async () => {
    const done: string[] = [];
    let late = Promise.resolve();
    const app = serve({ define });
    app.get('/', () => {
      after(() => { done.push('during'); });
      late = Bun.sleep(5).then(() => { after(() => { done.push('late'); }); });
      return 'ok';
    });
    app.get('/plain', () => { late = Bun.sleep(5).then(() => { after(() => { done.push('plain'); }); }); return 'ok'; });
    await app.fetch(get('/'));
    expect(done).toEqual([]);
    await late;
    await app.fetch(get('/plain'));
    await late;
    await Bun.sleep(10);
    expect(done).toEqual(['during', 'late', 'plain']);
  });
});

describe('middleware', () => {
  it('that changes the answer of what follows gets a promise, and its own answer is sent', async () => {
    const app = serve({ define });
    app.use((_context, next) => next().then((response) => { response.headers.set('x-then', '1'); return response; }));
    app.use(async (_context, next) => { const response = await next(); response.headers.set('x-await', '1'); return response; });
    // Asks for the answer and sends another.
    app.get('/other', (_context, next) => { void next(); return new Response('other'); }, () => 'first');
    app.get('/', () => 'ok');

    const response = await app.fetch(get('/'));
    expect([response.headers.get('x-then'), response.headers.get('x-await'), await response.text()]).toEqual(['1', '1', 'ok']);
    expect(await (await app.fetch(get('/other'))).text()).toBe('other');
  });

  it('that calls `next()` twice still fails', async () => {
    const app = serve({ define, onError: (failure) => new Response((failure as Error).message, { status: 500 }) });
    app.get('/', async (_context, next) => { await next(); return next(); }, () => 'ok');
    expect(await (await app.fetch(get('/'))).text()).toContain('next() more than once');
  });
});

describe('a server function', () => {
  const id = [{ name: 'id', optional: false, queryKind: 'string' }];
  const router = (services: object, ...definitions: object[]) => createServerRouter({
    services, routes: createServerFunctionRoutes(definitions as never),
    onError: (failure) => new Response((failure as Error).message, { status: 500 }),
  });
  const post = (path: string, body: string) =>
    get(path, { method: 'POST', body, headers: { 'content-type': 'application/json', 'content-length': String(body.length) } });

  it('that waits for nothing is answered at once: a read, a live read and a write', async () => {
    const services = {};
    const app = router(services,
      { id: 'read', method: 'GET', path: '/_fn/read', parameters: id, handler: async (_context: unknown, name: string) => ({ name }) },
      { id: 'live', method: 'GET', path: '/_fn/live', parameters: id, live: () => ['users'], handler: async (_context: unknown, name: string) => name },
      { id: 'write', method: 'POST', path: '/_fn/write', parameters: id, updates: () => ['users'], handler: async (_context: unknown, name: string) => name });

    const read = app.answer(get('/_fn/read?id=ada')) as Response;
    expect(read).toBeInstanceOf(Response);
    expect([await read.json(), read.headers.get('cache-control')]).toEqual([{ name: 'ada' }, 'private, no-store']);
    const live = app.answer(get('/_fn/live?id=ada')) as Response;
    expect(live).toBeInstanceOf(Response);
    expect(JSON.parse(live.headers.get('x-aw-live')!)).toMatchObject({ key: '["users"]', revision: 0 });
    // Made here, so its body is here with it.
    const write = app.answer(post('/_fn/write', '{"id":"bob"}')) as Response;
    expect(write).toBeInstanceOf(Response);
    expect([await write.text(), JSON.parse(write.headers.get('x-aw-updates')!)]).toMatchObject(['bob', [{ key: '["users"]', revision: 1 }]]);
    expect(Reflect.get(liveHub(services), 'listeners').size).toBe(0);
  });

  it('refuses wrong input and reports a failure the same way, at once or later', async () => {
    const wait = () => Bun.sleep(1);
    const app = router({},
      { id: 'now', method: 'POST', path: '/_fn/now', parameters: id, handler: async () => { throw new Error('now'); } },
      { id: 'later', method: 'GET', path: '/_fn/later', parameters: id, handler: async () => { await wait(); throw new Error('later'); } },
      { id: 'live', method: 'GET', path: '/_fn/live', parameters: id, live: () => ['users'], handler: async () => { throw new Error('live'); } });
    for (const [request, status, text] of [
      [post('/_fn/now', '{'), 400, 'must be valid JSON'], [post('/_fn/now', '{"other":1}'), 400, 'Unknown request body field'],
      [post('/_fn/now', ''), 400, 'must be valid JSON'], [post('/_fn/now', '{"id":1}'), 500, 'now'],
      [get('/_fn/later'), 400, 'Missing query parameter'], [get('/_fn/later?id=1'), 500, 'later'], [get('/_fn/live?id=1'), 500, 'live'],
    ] as const) {
      const response = await app.fetch(request);
      expect(response.status).toBe(status);
      expect(await response.text()).toContain(text);
    }
  });

  it('does not run for a body that did not all arrive, with or without parameters', async () => {
    const ran: string[] = [];
    const broken = () => new ReadableStream({ pull(controller) { controller.error(new Error('connection lost')); } });
    const app = router({},
      { id: 'none', method: 'POST', path: '/_fn/none', parameters: [], handler: async () => { ran.push('none'); } },
      { id: 'one', method: 'POST', path: '/_fn/one', parameters: id, handler: async () => { ran.push('one'); } });
    for (const path of ['/_fn/none', '/_fn/one']) {
      const response = await app.fetch(get(path, { method: 'POST', body: broken(), duplex: 'half' } as RequestInit));
      expect(response.status).toBe(400);
    }
    expect(ran).toEqual([]);
    expect((await app.fetch(get('/_fn/none', { method: 'POST' }))).status).toBe(204);
    expect(ran).toEqual(['none']);
  });

  it('tells a client not to guess what a returned stream is, which would keep its first part back', async () => {
    const parts = () => new Response('one\n').body!;
    const app = router({}, { id: 'parts', method: 'GET', path: '/_fn/parts', parameters: [], handler: async () => parts() });
    const response = await app.fetch(get('/_fn/parts'));
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.text()).toBe('one\n');
  });

  it('keeps readers of the same key apart: one that ends leaves the others watching it', async () => {
    const services = {};
    const hub = liveHub(services);
    const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    let value = 'old';
    let reads = 0;
    const app = router(services, {
      id: 'live', method: 'GET', path: '/_fn/live', parameters: [], live: () => ['users', 1],
      async handler() {
        const seen = value;
        await gates[reads++]?.promise;
        return seen;
      },
    });
    const first = app.fetch(get('/_fn/live'));
    const second = app.fetch(get('/_fn/live'));
    gates[0]!.resolve();
    expect(await (await first).text()).toBe('old');
    expect(Reflect.get(hub, 'listeners').get('["users",1]').size).toBe(1);
    // Changes while the second still reads: it answers with the value after the change.
    value = 'new';
    hub.invalidate(['users']);
    gates[1]!.resolve();
    expect(await (await second).text()).toBe('new');
    expect(reads).toBe(3);
    expect(Reflect.get(hub, 'listeners').size).toBe(0);
  });

  it('looks into a promise only for a value that is there', async () => {
    const failed = Promise.reject(new Error('later'));
    failed.catch(() => {});
    const pending = Bun.sleep(1);
    expect([settled(Promise.resolve(1)), settled(2), settled(undefined)]).toEqual([1, 2, undefined]);
    expect(settled(failed)).toBe(failed);
    expect(settled(pending)).toBe(pending);
  });
});

describe('a handler that waits, with no middleware', () => {
  it('has its value made into a response inside its request, whose failure is the request\'s', async () => {
    const inside = new AsyncLocalStorage<string>();
    const seen: unknown[] = [];
    const router = createServerRouter({
      scope: () => ({
        run: (next) => inside.run('request', next),
        within: (step) => inside.run('request', step),
        holds: () => false, released: async () => {}, answered: () => { seen.push('answered'); },
      }),
      onError: (failure) => new Response((failure as Error).message, { status: 503 }),
      routes: [
        // A value's own `toJSON` is the author's code, and may ask for what is the request's.
        { method: 'GET', path: '/value', handler: async () => { await null; return { toJSON: () => ({ in: inside.getStore() }) }; } },
        { method: 'GET', path: '/broken', handler: async () => { await null; return { toJSON() { throw new Error('no json'); } }; } },
        { method: 'GET', path: '/nothing', handler: async () => { await null; } },
        { method: 'GET', path: '/own', handler: async () => { await null; return new Response('own', { status: 201 }); } },
        { method: 'GET', path: '/thenable', handler: () => ({ then: (done: (value: string) => void) => { done('from a thenable'); } }) as never },
      ],
    });
    const asked = async (path: string) => { const answer = await router.fetch(get(path)); return [answer.status, await answer.text()]; };
    expect(await asked('/value')).toEqual([200, '{"in":"request"}']);
    expect(await asked('/broken')).toEqual([503, 'no json']);
    expect(await asked('/nothing')).toEqual([204, '']);
    expect(await asked('/own')).toEqual([201, 'own']);
    expect(await asked('/thenable')).toEqual([200, 'from a thenable']);
    expect(seen).toEqual(Array(5).fill('answered'));
  });
});

it('keeps another `fetch` put in its place, without the old answer', () => {
  const app = serve({ define });
  const replaced = { ...app, fetch: async () => new Response('mine') };
  expect(Reflect.get(replaced.fetch, ANSWER)).toBeUndefined();
});
