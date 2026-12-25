/** A request nothing waits for is answered at once, and waits for exactly what it must (`answer.ts`). */
import { describe, expect, it } from 'bun:test';
import { after, createDefine, error, serve } from '../src';
import { ANSWER, type Answer } from '../src/answer';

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

it('keeps another `fetch` put in its place, without the old answer', () => {
  const app = serve({ define });
  const replaced = { ...app, fetch: async () => new Response('mine') };
  expect(Reflect.get(replaced.fetch, ANSWER)).toBeUndefined();
});
