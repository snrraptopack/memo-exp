/**
 * A relative `$fetch` during a server render: `serve()` answers it from its own routes in memory,
 * and `render()` hands its `fetch` the target as written. Moved from `initial-request.test.ts`,
 * which tested them through the old compiler's initial delivery (deleted 2026-11-17).
 */
import { describe, expect, it } from 'bun:test';
import { createDefine, render, serve } from '../src/index';
import { compileFixture } from './parity-harness';

type FetchStub = typeof globalThis.fetch;

describe('a relative $fetch on the server', () => {
  it('is answered by serve() routes in memory', async () => {
    const { serverModule } = await compileFixture('relative-serve',
      `export function App(){const user=$fetch('/api/user');return <main><h1>{user?.name}</h1></main>;}`,
      { routedEnvironment: 'server' });
    const application = serve({ define: createDefine() });
    application.get('/api/user', () => ({ name: 'Ada' }));
    application.ssr(serverModule.App, { mode: 'resolve', delivery: 'stream', timeout: 20 });
    (application as unknown as { installDocumentTemplate(template: string): void }).installDocumentTemplate(
      '<html><head></head><body><div id="root"><!--ssr-outlet--></div></body></html>');

    const response = await application.fetch(new Request('https://app.test/'));

    expect(response.status).toBe(200);
    expect((await response.text()).replace(/<!--[\s\S]*?-->/g, '')).toContain('<main><h1>Ada</h1></main>');
  });

  it('names the page: a title made from what it loaded is in the head that is sent', async () => {
    const { serverModule } = await compileFixture('relative-title',
      `export function App(){const user=$fetch('/api/user');return <main><head><title>{user.name + ' · Site'}</title></head><h1>{user.name}</h1></main>;}`,
      { routedEnvironment: 'server' });
    const application = serve({ define: createDefine() });
    application.get('/api/user', () => ({ name: 'Ada' }));
    application.ssr(serverModule.App);
    (application as unknown as { installDocumentTemplate(template: string): void }).installDocumentTemplate(
      '<html><head><title>Site</title></head><body><div id="root"><!--ssr-outlet--></div></body></html>');

    const html = await (await application.fetch(new Request('https://app.test/'))).text();

    expect(html.slice(0, html.indexOf('</head>'))).toContain('<title data-aw-head>Ada · Site</title>');
    expect(html).toContain('<h1>Ada</h1>');
  });

  it('waits for the attributes of an element whose attributes are applied in order', async () => {
    // `children` as an attribute, or one attribute written twice, keeps an element's own component.
    // Its guards went as if it were stored markup, so reading the user threw (a review of #28).
    const { serverModule } = await compileFixture('relative-ordered',
      `export function App(){const user=$fetch('/api/user');return <main>
        <p title={user.name} children={user.name} /><b class="base" className={user.name}>x</b><i data-x="base" DATA-X={user.name}>x</i>
        <u title={user.name}>{user.name}</u>
      </main>;}`,
      { routedEnvironment: 'server' });
    const fetch = (async () => Response.json({ name: 'Ada' })) as unknown as FetchStub;

    const { html } = await render(serverModule.App, { mode: 'resolve', fetch });

    expect(html.replace(/<!--[\s\S]*?-->/g, '')).toBe(
      '<main><p title="Ada">Ada</p><b class="Ada">x</b><i data-x="Ada">x</i><u title="Ada">Ada</u></main>');
  });

  it('reaches render()\'s fetch as written', async () => {
    const { serverModule } = await compileFixture('relative-render',
      `export function App(){const user=$fetch('/api/user');return <h1>{user?.name}</h1>;}`,
      { routedEnvironment: 'server' });
    const requested: string[] = [];
    const fetch = (async (input: RequestInfo | URL) => {
      requested.push(String(input));
      return Response.json({ name: 'Grace' });
    }) as FetchStub;

    const result = await render(serverModule.App, { mode: 'resolve', fetch });

    expect(requested).toEqual(['/api/user']);
    expect(result.html).toBe('<h1>Grace</h1>');
  });
});
