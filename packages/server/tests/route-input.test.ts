/** `app.post(path, { body, query, params }, handler)`: a route's own input, checked by its schemas. */
import { describe, expect, it } from 'bun:test';
import type { StandardSchemaV1 } from '@auwla/data';
import { createDefine, error, serve } from '../src';

const define = createDefine();

function schema<TOutput>(check: (value: unknown) => TOutput | string, path?: StandardSchemaV1.Issue['path']): StandardSchemaV1<unknown, TOutput> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: (value) => {
        const result = check(value);
        return typeof result === 'string' ? { issues: [{ message: result, ...(path === undefined ? {} : { path }) }] } : { value: result };
      },
    },
  };
}

const Note = schema((value) => {
  const text = (value as { text?: unknown } | null)?.text;
  return typeof text === 'string' && text !== '' ? { text: text.trim() } : 'Write something';
}, [{ key: 'text' }]);
const Page = schema((value) => {
  const page = Number((value as { page?: string }).page ?? '1');
  return Number.isInteger(page) ? { page } : 'Not a page';
});
const seen = schema((value) => ({ value }));

const post = (path: string, body: BodyInit, type = 'application/json') =>
  new Request(`http://app.test${path}`, { method: 'POST', body, headers: { 'content-type': type } });

describe('a route with schemas', () => {
  it('gives its handler what each schema made of its part', async () => {
    const app = serve({ define });
    app.post('/books/:id/notes', { body: Note, query: Page, params: schema((value) => ({ id: Number((value as { id: string }).id) })) },
      ({ body, query, params, url }) => ({ body, query, params, path: url.pathname }));

    const answer = await app.fetch(post('/books/7/notes?page=3', '{"text":" hi "}'));
    expect(await answer.json()).toEqual({ body: { text: 'hi' }, query: { page: 3 }, params: { id: 7 }, path: '/books/7/notes' });
  });

  it('gives a context like any other: its address and id when read, and nothing to assign to', async () => {
    const app = serve({ define });
    app.post('/notes', { body: Note }, (context) => {
      expect(() => { (context as { body: unknown }).body = 1; }).toThrow(TypeError);
      return { path: context.url.pathname, same: context.url === context.url, id: context.requestId === context.requestId, method: context.request.method };
    });
    expect(await (await app.fetch(post('/notes', '{"text":"a"}'))).json()).toEqual({ path: '/notes', same: true, id: true, method: 'POST' });
  });

  it('waits for a schema that waits, and for nothing else', async () => {
    const app = serve({ define, onError: (failure) => new Response((failure as Error).message, { status: 503 }) });
    const later: StandardSchemaV1<unknown, { page: number }> = {
      '~standard': { version: 1, vendor: 'test', validate: async (value) => {
        await null;
        return (value as { page?: string }).page === undefined ? { issues: [{ message: 'No page' }] } : { value: { page: 2 } };
      } },
    };
    app.get('/later', { query: later }, ({ query }) => query);
    app.post('/both', { query: later, body: Note }, async ({ query, body }) => ({ ...query, ...body }));
    app.get('/now', { query: Page }, ({ query }) => query);
    app.post('/fails', { body: Note }, () => { throw new Error('the handler\'s own'); });

    expect(await (await app.fetch(new Request('http://app.test/later?page=1'))).json()).toEqual({ page: 2 });
    expect((await app.fetch(new Request('http://app.test/later'))).status).toBe(400);
    expect(await (await app.fetch(post('/both?page=1', '{"text":"a"}'))).json()).toEqual({ page: 2, text: 'a' });
    // Answered at once: nothing in it waits (`answer.ts`).
    const answer = Reflect.get(app.fetch, Symbol.for('auwla.answer')) as (request: Request) => unknown;
    expect(answer(new Request('http://app.test/now?page=3'))).toBeInstanceOf(Response);
    // A failure of the handler is the application's, not a body that can't be read.
    const failed = await app.fetch(post('/fails', '{"text":"a"}'));
    expect([failed.status, await failed.text()]).toEqual([503, 'the handler\'s own']);
  });

  it('answers 400 and what is wrong, without running the handler', async () => {
    const app = serve({ define });
    let ran = false;
    app.post('/notes', { query: Page, body: Note }, () => { ran = true; });

    const wrongBody = await app.fetch(post('/notes', '{"text":""}'));
    expect(wrongBody.status).toBe(400);
    expect(await wrongBody.json()).toEqual({
      error: 'invalid_request', message: 'The request\'s body is not valid', in: 'body',
      issues: [{ message: 'Write something', path: ['text'] }],
    });
    const wrongQuery = await app.fetch(post('/notes?page=x', '{"text":"a"}'));
    expect(await wrongQuery.json()).toMatchObject({ in: 'query', issues: [{ message: 'Not a page' }] });
    const notJson = await app.fetch(post('/notes', '{'));
    expect(notJson.status).toBe(400);
    expect(await notJson.json()).toMatchObject({ message: 'The request\'s body is not valid JSON', in: 'body' });
    expect((await app.fetch(new Request('http://app.test/notes', { method: 'POST' }))).status).toBe(400);
    expect(ran).toBe(false);
  });

  it('reads a form\'s fields and a query\'s names, a repeated one as an array', async () => {
    const app = serve({ define });
    app.post('/form', { body: seen }, ({ body }) => body.value);
    app.get('/search', { query: seen }, ({ query }) => query.value);

    const form = await app.fetch(post('/form', 'tag=a&tag=b&text=hi', 'application/x-www-form-urlencoded'));
    expect(await form.json()).toEqual({ tag: ['a', 'b'], text: 'hi' });
    const search = await app.fetch(new Request('http://app.test/search?tag=a&tag=b&tag=c&q=x%20y&__proto__=z'));
    expect(await search.text()).toBe('{"tag":["a","b","c"],"q":"x y","__proto__":"z"}');
  });

  it('runs middleware first, so a caller who is refused learns nothing of the input', async () => {
    const app = serve({ define });
    const closed = define.guard(() => error({ message: 'No' }, { status: 401 }));
    app.post('/notes', { body: Note }, closed, ({ body }) => body);

    expect((await app.fetch(post('/notes', '{'))).status).toBe(401);
  });

  it('answers 413, not 400, for a body over the limit', async () => {
    const app = serve({ define, maxBodySize: '1kb' });
    app.post('/notes', { body: Note }, ({ body }) => body);
    const chunks = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`{"text":"${'x'.repeat(2000)}"}`));
        controller.close();
      },
    });
    const sent = new Request('http://app.test/notes', { method: 'POST', body: chunks, duplex: 'half' } as RequestInit);

    expect((await app.fetch(sent)).status).toBe(413);
  });

  it('refuses a mistake as the route is registered', () => {
    const app = serve({ define });
    const handler = () => 1;
    expect(() => app.get('/a', { body: Note }, handler)).toThrow('a GET request has no body. Use `query`');
    expect(() => app.post('/a', { headers: Note } as never, handler)).toThrow('has an option \'headers\'');
    expect(() => app.post('/a', { body: {} } as never, handler)).toThrow('must be a Standard Schema');
    expect(() => app.post('/a', { body: Note } as never)).toThrow('requires a handler');
    expect(() => app.post('/a', handler as never, { body: Note } as never)).toThrow('takes its schemas first');
  });
});
