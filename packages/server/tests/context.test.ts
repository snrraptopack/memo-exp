/** What a handler's context has that is made only when it is read, however the context is reached (`http-router.ts`). */
import { expect, it } from 'bun:test';
import { createDefine, serve, type ServerContext } from '../src';
import { contextWithRequest, createServerFunctionRoutes, createServerRouter } from '../src/http-router';
import { probeSocketRoom } from '../src/websocket/upgrade';

const define = createDefine();
type Context = ServerContext<object, unknown, object>;

async function contextFor(request: Request): Promise<Context> {
  let context: Context | undefined;
  const app = serve({ define });
  app.get('/notes/:id', (given) => { context = given as unknown as Context; return 'ok'; });
  await app.fetch(request);
  return context!;
}

it('makes the address and the id once, and keeps a proxy\'s id', async () => {
  const context = await contextFor(new Request('http://app.test/notes/7?a=1', { headers: { 'x-request-id': 'from-the-proxy' } }));
  expect(context.url.href).toBe('http://app.test/notes/7?a=1');
  expect(context.url).toBe(context.url);
  expect(context.requestId).toBe('from-the-proxy');
  const own = await contextFor(new Request('http://app.test/notes/7'));
  expect(own.requestId).toMatch(/^[0-9a-f-]{36}$/);
  expect(own.requestId).toBe(own.requestId);
  expect(() => { (own as { state: object }).state = {}; }).toThrow(TypeError);
});

it('can be read through a proxy, an object made from it, and a context with another request', async () => {
  const context = await contextFor(new Request('http://app.test/notes/7'));
  const other = new Request('http://app.test/other', { method: 'POST' });
  const derived = contextWithRequest(context, other);
  expect([derived.request, derived.requestId, derived.url, derived.params]).toEqual([other, context.requestId, context.url, { id: '7' }]);
  for (const from of [context, derived]) {
    const proxied = new Proxy(from, { get: (target, name, receiver) => Reflect.get(target, name, receiver) as unknown });
    const extended = Object.create(from) as Context;
    for (const seen of [proxied, extended]) {
      expect([seen.url, seen.requestId, seen.request, seen.params]).toEqual([from.url, from.requestId, from.request, from.params]);
    }
  }
});

// The room is looked for through a proxy of the context, which says whether `live` read `state`.
it('gives a WebSocket\'s `live` the address when its room is looked for', async () => {
  const routes = createServerFunctionRoutes([{
    id: 'rooms/join', path: '/_fn/rooms/join', method: 'WEBSOCKET', parameters: [{ name: 'room', optional: false }],
    live: (context: Context, room: string) => ['room', room, context.url.host, context.requestId],
    handler: () => ({ message() {} }),
  }] as never);
  const router = createServerRouter({ routes });
  const request = new Request(`http://app.test/_fn/rooms/join?args=${encodeURIComponent('{"room":"lobby"}')}`, { headers: { upgrade: 'websocket', 'x-request-id': 'r-1' } });
  const probed = await probeSocketRoom(request, asked => router.fetch(asked));
  expect(probed).toHaveProperty('room');
  for (const part of ['lobby', 'app.test', 'r-1']) expect((probed as { room: string }).room).toContain(part);
});
