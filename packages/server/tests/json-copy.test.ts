/** What a page's own server function answers it (`src/json-copy.ts`): what its JSON would be read as. */
import { expect, it } from 'bun:test';
import { createDefine, integrateApplication, serve } from '../src/index';
import { createServerFunctionRoutes } from '../src/http-router';
import { jsonCopy } from '../src/json-copy';
import { answerToPage } from '../src/handler-results';
import { compileFixture } from './parity-harness';

class Point {
  constructor(readonly x: number, readonly y: number) {}
}
class Money {
  constructor(private readonly cents: number) {}
  toJSON(key: string) { return `${key}:${this.cents}`; }
}

const VALUES: readonly (readonly [string, () => unknown])[] = [
  ['plain data', () => ({ id: 1, name: 'a', on: true, none: null, list: [1, 'two', { deep: [] }] })],
  ['what JSON leaves out', () => ({ a: undefined, b: () => 1, c: Symbol('c'), list: [undefined, () => 1, Symbol('d')], kept: 1 })],
  ['numbers JSON has not', () => [NaN, Infinity, -Infinity, -0, 0, 1e21, 0.1]],
  ['dates and classes', () => ({ at: new Date(0), list: [new Date(5), new Point(1, 2)], cost: new Money(5), costs: [new Money(6)] })],
  ['boxed values', () => ({ a: Object(1), b: Object('s'), c: Object(false) })],
  ['maps, sets and bytes', () => ({ map: new Map([[1, 2]]), set: new Set([1]), bytes: new Uint8Array([1, 2]) })],
  ['holes', () => { const list = [1]; list[3] = 4; return { list }; }],
  ['names out of order', () => ({ b: 1, 2: 'two', a: 3, 1: 'one' })],
  ['what is hidden or a symbol', () => Object.defineProperty({ a: 1, [Symbol('s')]: 2 }, 'hidden', { value: 3, enumerable: false })],
  ['a getter', () => ({ get now() { return 5; } })],
  ['no prototype', () => Object.assign(Object.create(null) as object, { a: 1 })],
  ['an inherited property', () => ({ own: Object.create({ given: 1 }, { mine: { value: 2, enumerable: true } }) as object })],
  ['its own __proto__', () => JSON.parse('{"__proto__":{"a":1},"b":2}') as unknown],
  ['its own toJSON', () => ({ a: 1, toJSON: () => ({ b: 2 }) })],
  ['a toJSON that gives nothing', () => ({ a: { toJSON: () => undefined }, list: [{ toJSON: () => undefined }] })],
  ['an array with fields', () => Object.assign([1, 2], { total: 3 })],
  ['much depth', () => { let deep: unknown = 1; for (let i = 0; i < 250; i++) deep = i % 2 ? [deep] : { deep }; return deep; }],
  ['odd text', () => ({ 'a"b\n': '\ud800 \u2028 </script>' })],
];

it.each(VALUES)('copies as JSON does: %s', (_name, make) => {
  const read = JSON.parse(JSON.stringify(make())) as unknown;
  const copy = jsonCopy(make());
  expect(copy).toStrictEqual(read);
  expect(JSON.stringify(copy)).toBe(JSON.stringify(read));
});

it('shares nothing with the value, and runs its code once', () => {
  let read = 0;
  const value = { list: [{ a: 1 }], get now() { return ++read; }, at: { toJSON: () => ++read } };
  const copy = jsonCopy(value) as typeof value;
  expect(copy).toEqual({ list: [{ a: 1 }], now: 1, at: 2 } as never);
  expect(copy.list).not.toBe(value.list);
  expect(copy.list[0]).not.toBe(value.list[0]);
});

it('fails for what JSON fails for', () => {
  const loop: Record<string, unknown> = {};
  loop.self = { loop };
  expect(() => jsonCopy(loop)).toThrow(TypeError);
  expect(() => jsonCopy({ big: 1n })).toThrow(TypeError);
});

it('is a response like any other to who reads it otherwise', async () => {
  const response = answerToPage({ a: 1, at: new Date(0) }, 'private, no-store');
  expect(response).toBeInstanceOf(Response);
  expect([response.status, response.headers.get('content-type'), response.headers.get('cache-control')]).toEqual([200, 'application/json', 'private, no-store']);
  expect(await response.clone().json()).toEqual({ a: 1, at: '1970-01-01T00:00:00.000Z' });
  expect(await response.text()).toBe('{"a":1,"at":"1970-01-01T00:00:00.000Z"}');
  expect(await answerToPage('text', 'private').text()).toBe('text');
  expect(answerToPage(undefined, 'private').status).toBe(204);
});

/** A page that asks a server function for its rows, with a part that adds one of its own in place. */
async function pageOf(name: string, answer: () => unknown, configure: (app: ReturnType<typeof serve>) => void = () => {}) {
  const { serverModule } = await compileFixture(`json-copy-${name}`, `
    import { $fetch } from '@auwla/data';
    function Rows({ rows }) {
      const last = 'last';
      rows.push(last);
      return <ul>{rows.map((row) => <li key={row}>{row}</li>)}</ul>;
    }
    export function App() {
      const got = $fetch('/_fn/rows');
      return <main>{got.groups.map((group) => <Rows key={group.id} rows={group.rows} />)}</main>;
    }`);
  const app = integrateApplication(serve({ define: createDefine() }), {
    routes: createServerFunctionRoutes([{ id: 'rows', method: 'GET', path: '/_fn/rows', parameters: [], handler: answer }]),
    document: () => '<!doctype html><html><head></head><body><!--ssr-outlet--></body></html>',
    assets: () => undefined,
  });
  configure(app as never);
  app.ssr(serverModule.App, { mode: 'resolve' } as never);
  return async () => {
    const html = await (await app.fetch(new Request('http://app.test/'))).text();
    const payload = JSON.parse(/<script type="application\/aw\+json"[^>]*>(.*?)<\/script>/s.exec(html)![1]!) as {
      state: { sources: { snapshot: { data: unknown } }[] };
    };
    return {
      shown: [...html.matchAll(/<li[^>]*>(?:<!--.*?-->)*(\w+)/g)].map((found) => found[1]),
      sent: payload.state.sources.map((source) => source.snapshot.data),
    };
  };
}

it('leaves the function its own objects, and sends the browser what the function answered', async () => {
  const kept = { groups: [{ id: 1, rows: ['a'], none: undefined }] };
  const render = await pageOf('kept', () => kept);
  // The second page would show `last` twice if the first had changed the function's own list.
  for (let page = 0; page < 2; page++) {
    expect(await render()).toEqual({ shown: ['a', 'last'], sent: [{ groups: [{ id: 1, rows: ['a'] }] }] });
  }
  expect(kept.groups[0]!.rows).toEqual(['a']);
});

it('gives the page what a middleware made of the answer', async () => {
  const render = await pageOf('middleware', () => ({ groups: [{ id: 1, rows: ['a'] }] }), (app) => {
    app.use(async (context, next) => {
      const response = await next();
      if (context.url.pathname !== '/_fn/rows') return response;
      const read = await response.json() as { groups: object[] };
      return Response.json({ groups: read.groups.map((group) => ({ ...group, rows: ['b'] })) });
    });
  });
  expect(await render()).toEqual({ shown: ['b', 'last'], sent: [{ groups: [{ id: 1, rows: ['b'] }] }] });
});
