/** The read after a change, shared by equal readers (`LiveRefreshPool.read`). */
import { expect, it } from 'bun:test';
import { createServerFunctionRoutes, createServerRouter, type ServerFunctionRouteDefinition } from '../src/http-router';
import { liveHub } from '../src/live';

type State = { user: string };
const flush = async () => { for (let index = 0; index < 60; index++) await Promise.resolve(); };

function server(handler: ServerFunctionRouteDefinition<State, unknown, object>['handler']) {
  const services = {};
  const router = createServerRouter<State, unknown, object>({
    services,
    createState: request => ({ user: request.headers.get('x-user') ?? 'nobody' }),
    routes: createServerFunctionRoutes<State, unknown, object>([{
      id: 'orders', path: '/_fn/orders', method: 'GET', parameters: [{ name: 'shop', optional: false, queryKind: 'string' }],
      live: (_context, shop) => ['orders', String(shop)], handler,
    }]),
  });
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
  const open = async (user: string, shop = 'one', cookie = 'session=1') => {
    const response = await router.fetch(new Request(`https://app.test/_fn/orders?shop=${shop}`, {
      headers: { 'x-mmd-stream': 'live', 'x-user': user, cookie },
    }));
    const reader = response.body!.getReader();
    readers.push(reader);
    const received: string[] = [];
    const pump = async () => {
      for (;;) {
        const next = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (next.done) return;
        received.push(new TextDecoder().decode(next.value));
      }
    };
    void pump();
    return received;
  };
  return {
    open,
    change: (shop = 'one') => liveHub(services).invalidate(['orders', shop]),
    close: () => Promise.all(readers.map(reader => reader.cancel())),
    leave: (index: number) => readers[index]!.cancel(),
  };
}

it('runs the read after a change once for readers with equal inputs, and gives each its result', async () => {
  let runs = 0, count = 0;
  const app = server(() => { runs++; return { count }; });
  const readers = [await app.open('ada'), await app.open('grace'), await app.open('lin')];
  await flush();
  // The first read is each reader's own.
  expect(runs).toBe(3);
  count = 1;
  app.change();
  await flush();
  expect(runs).toBe(4);
  for (const received of readers) expect(received.at(-1)).toContain('"count":1');
  await app.close();
});

it("doesn't share between people when the function reads the request's state", async () => {
  let runs = 0;
  const app = server(({ state }) => { runs++; return { user: state.user }; });
  const ada = await app.open('ada'), grace = await app.open('grace'), adaAgain = await app.open('ada');
  await flush();
  runs = 0;
  app.change();
  await flush();
  // Ada's two tabs share; Grace has her own.
  expect(runs).toBe(2);
  expect(ada.at(-1)).toContain('"user":"ada"');
  expect(adaAgain.at(-1)).toContain('"user":"ada"');
  expect(grace.at(-1)).toContain('"user":"grace"');
  expect(grace.join('')).not.toContain('"user":"ada"');
  await app.close();
});

it("doesn't share when the function reads the request and the cookies differ", async () => {
  let runs = 0;
  const app = server(({ request }) => { runs++; return { cookie: request.headers.get('cookie') }; });
  const first = await app.open('ada', 'one', 'session=1'), second = await app.open('ada', 'one', 'session=2');
  await flush();
  runs = 0;
  app.change();
  await flush();
  expect(runs).toBe(2);
  expect(first.at(-1)).toContain('session=1');
  expect(second.at(-1)).toContain('session=2');
  await app.close();
});

it("doesn't share between different inputs", async () => {
  let runs = 0;
  const app = server((_context, shop) => { runs++; return { shop }; });
  await app.open('ada', 'one');
  await app.open('ada', 'two');
  await flush();
  runs = 0;
  app.change('one');
  app.change('two');
  await flush();
  expect(runs).toBe(2);
  await app.close();
});

it('finishes the shared read for the others when the reader who started it leaves', async () => {
  let runs = 0, count = 0;
  let release: (() => void) | undefined;
  const app = server(async () => {
    runs++;
    if (count === 1) await new Promise<void>(resolve => { release = resolve; });
    return { count };
  });
  await app.open('ada');
  const second = await app.open('grace');
  await flush();
  count = 1;
  app.change();
  await flush();
  await app.leave(0);
  await flush();
  release?.();
  await flush();
  expect(runs).toBe(3);
  expect(second.at(-1)).toContain('"count":1');
  await app.close();
});
