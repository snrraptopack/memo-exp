/** In development, a server function's value that JSON would send without part of it fails. */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { createServerFunctionRoutes, createServerRouter } from '../src/http-router';
import { json } from '../src/index';
import { jsonLoss } from '@memoized-dom/data/internal';

const environment = process.env.NODE_ENV;
afterEach(() => {
  process.env.NODE_ENV = environment;
});

class Customer {
  constructor(private readonly first: string, private readonly last: string) {}
  get name(): string { return `${this.first} ${this.last}`; }
}

describe('what JSON loses', () => {
  it.each<[string, unknown, string, string]>([
    ['a Map', { byId: new Map([['a', 1]]) }, 'result.byId', 'a Map'],
    ['a Set', { orders: [{ tags: new Set(['x']) }] }, 'result.orders[0].tags', 'a Set'],
    ['a file', { photo: new File(['x'], 'me.png') }, 'result.photo', 'a file'],
    ['a function', { total: () => 3 }, 'result.total', 'a function'],
    ['a class with getters', { customer: new Customer('Ada', 'Lovelace') }, 'result.customer', 'a Customer whose getters JSON leaves out'],
  ])('finds %s, and where', (_name, value, path, kind) => {
    expect(jsonLoss(value)).toMatchObject({ path, kind });
  });

  it('accepts what JSON sends whole, or says it turns into', () => {
    for (const value of [
      { at: new Date(), url: new URL('https://app.test'), list: [1, 'a', null], nested: { deep: [{ ok: true }] } },
      'text', 3, null, undefined, [],
      Object.assign(Object.create(null), { plain: 1 }),
    ]) expect(jsonLoss(value)).toBeUndefined();
    // A class with fields only keeps all of them.
    class Row { constructor(readonly id: number) {} }
    expect(jsonLoss({ row: new Row(1) })).toBeUndefined();
  });

  it('stops at a cycle, which JSON refuses anyway', () => {
    const value: Record<string, unknown> = {};
    value.self = value;
    expect(jsonLoss(value)).toBeUndefined();
  });
});

function call(handler: () => unknown, live = false) {
  const router = createServerRouter({ routes: createServerFunctionRoutes([{
    id: 'orders', path: '/_fn/orders', method: 'GET', parameters: [], ...(live ? { live: () => ['orders'] } : {}), handler,
  }]) });
  return router.fetch(new Request('https://app.test/_fn/orders', live ? { headers: { 'x-mmd-stream': 'live' } } : {}));
}

it('fails in development, naming the function, the place and what to send', async () => {
  process.env.NODE_ENV = 'development';
  const logged: string[] = [];
  const log = spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { logged.push(parts.map(String).join(' ')); });
  try {
    expect((await call(() => ({ tags: new Set(['a']) }))).status).toBe(500);
    expect(logged.join('\n')).toContain('/_fn/orders returned a Set at result.tags');
    expect(logged.join('\n')).toContain('[...set]');

    const live = await (await call(() => ({ tags: new Set(['a']) }), true)).text();
    expect(live).toContain('event: error');
    expect(live).toContain('returned a Set at result.tags');

    expect(() => json({ byId: new Map() })).toThrow('json() returned a Map at result.byId');

    // A body the handler streams itself is sent as it is.
    expect(await (await call(() => new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('raw')); controller.close(); } }))).text()).toBe('raw');
  } finally {
    log.mockRestore();
  }
});

it('sends a stream a function returns as its body, not its first chunk', async () => {
  process.env.NODE_ENV = 'production';
  const stream = () => new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('one,'));
      controller.enqueue(new TextEncoder().encode('two'));
      controller.close();
    },
  });
  expect(await (await call(stream)).text()).toBe('one,two');
});

it('sends what JSON makes of it in production, as before', async () => {
  process.env.NODE_ENV = 'production';
  expect(await (await call(() => ({ tags: new Set(['a']), at: new Date(0) }))).json()).toEqual({ tags: {}, at: '1970-01-01T00:00:00.000Z' });
  expect(json({ byId: new Map() }).status).toBe(200);
});
