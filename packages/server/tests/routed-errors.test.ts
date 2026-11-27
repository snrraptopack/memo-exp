/**
 * A server `$routed` that returns `error(body, { status })`: the page answers with that status and
 * shows what matches without the route, the app's catch-all (FINALIZE D7). Until 2026-11-27 it
 * answered 200 with an empty page: the error response was taken as the page's data.
 */
import { describe, expect, it } from 'bun:test';
import { createDefine, serve } from '../src/index';
import { invokeRoutedPreparation } from '../src/http-router';
import { compileFixture } from './parity-harness';

const source = `
  import { $routed } from '@auwla/router';
  import { error } from '@auwla/server';

  function Story() {
    const page = $routed(({ params, request }) => {
      if (params.id === 'missing') return error({ message: 'No such story' }, { status: 404 });
      if (params.id === 'broken') throw new Error('database down');
      return { title: 'Story ' + params.id, agent: request.headers.get('user-agent') };
    });
    return <article><h1>{page.title}</h1></article>;
  }

  function Shop() {
    const shop = $routed(({ request }) => request.headers.get('authorization') === 'staff'
      ? { name: 'Shop' }
      : error({ message: 'Staff only' }, { status: 403 }));
    return <section><h2>{shop.name}</h2><Item route="/:id" /></section>;
  }

  function Item() {
    return <p>"Item"</p>;
  }

  function NotFound() {
    return <p>"Nothing here"</p>;
  }

  function Docs() {
    return <p>"A docs page"</p>;
  }

  export function App() {
    return <main route="/">
      <Story route="/stories/:id" />
      <Shop route="/shop" />
      <Docs route="/docs/*" />
      <NotFound route="/*" route-status={404} />
    </main>;
  }
`;

async function application(delivery: 'stream' | 'buffer') {
  const fixture = await compileFixture('routed-errors', source, { routedEnvironment: 'server' }, 'App');
  const app = serve({ define: createDefine(), onError: () => new Response('Something went wrong', { status: 500 }) });
  app.post('/_aw/routed', async context => invokeRoutedPreparation(await context.request.json(), context));
  app.ssr(fixture.serverModule.App, { delivery });
  (app as unknown as { installDocumentTemplate(template: string): void })
    .installDocumentTemplate('<!doctype html><body><!--ssr-outlet--></body>');
  return app;
}

async function page(app: Awaited<ReturnType<typeof application>>, path: string, headers: HeadersInit = {}) {
  const response = await app.fetch(new Request(`https://app.test${path}`, { headers }));
  const html = await response.text();
  const payload = html.match(/<script type="application\/aw\+json"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  return { status: response.status, html, payload: payload === undefined ? undefined : JSON.parse(payload) };
}

describe.each(['stream', 'buffer'] as const)('a server $routed returning error(), %s delivery', (delivery) => {
  it('answers with its status and the catch-all page', async () => {
    const app = await application(delivery);

    const found = await page(app, '/stories/1');
    expect(found.status).toBe(200);
    expect(found.html).toContain('<h1>Story 1</h1>');

    const missing = await page(app, '/stories/missing');
    expect(missing.status).toBe(404);
    expect(missing.html).toContain('Nothing here');
    expect(missing.html).not.toContain('<article');
    // The browser adopts the same page: it matches around the failed route without asking again.
    expect(missing.payload.routed.skipped).toEqual([expect.stringContaining('Story')]);
  });

  it('skips the routes inside a layout whose $routed failed', async () => {
    const app = await application(delivery);

    const denied = await page(app, '/shop/7');
    expect(denied.status).toBe(403);
    expect(denied.html).toContain('Nothing here');
    expect(denied.html).not.toContain('Item');

    const staff = await page(app, '/shop/7', { authorization: 'staff' });
    expect(staff.status).toBe(200);
    expect(staff.html).toContain('<h2>Shop</h2>');
    expect(staff.html).toContain('Item');
  });

  // `route-status={404}` on the catch-all: a URL nothing else matches is not found, so search
  // engines don't index it. A wildcard without it is a real page.
  it('answers a URL nothing matches with the catch-all\'s route-status', async () => {
    const app = await application(delivery);

    const nowhere = await page(app, '/nowhere/at/all');
    expect(nowhere.status).toBe(404);
    expect(nowhere.html).toContain('Nothing here');
    expect(nowhere.html).not.toContain('route-status');

    const docs = await page(app, '/docs/a/b');
    expect(docs.status).toBe(200);
    expect(docs.html).toContain('A docs page');
  });

  it('still answers 500 through onError when the $routed throws', async () => {
    const app = await application(delivery);
    const broken = await app.fetch(new Request('https://app.test/stories/broken'));
    expect(broken.status).toBe(500);
    expect(await broken.text()).toBe('Something went wrong');
  });
});

it('tells the browser navigating there that the route failed, with its status and body', async () => {
  const app = await application('stream');
  const response = await app.fetch(new Request('https://app.test/_aw/routed', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: './routed-errors.tsx#routed:Story:0', href: '/stories/missing', params: { id: 'missing' } }),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ kind: 'error', status: 404, data: { message: 'No such story' } });
});
