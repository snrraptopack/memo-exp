/** A server behind a proxy that ends HTTPS (`serve({ trustProxy })`). */
import { describe, expect, it } from 'bun:test';
import { createDefine, serve } from '../src/index';
import { createServerFunctionRoutes, type ServerRoute } from '../src/http-router';
import { forwardedRequest } from '../src/forwarded';
import { fromAnotherOrigin } from '../src/request-origin';
import { prepareSocket } from '../src/websocket/upgrade';

const behindProxy = (headers: Record<string, string>, path = '/where?x=1', init: RequestInit = {}) =>
  new Request(`http://10.0.0.4:3000${path}`, { ...init, headers: { host: '10.0.0.4:3000', ...headers } });

describe('the address a browser asked for', () => {
  it('comes from the proxy, path and query kept', () => {
    expect(forwardedRequest(behindProxy({ 'x-forwarded-proto': 'https', 'x-forwarded-host': 'app.test' })).url).toBe('https://app.test/where?x=1');
    expect(forwardedRequest(behindProxy({ 'x-forwarded-proto': 'https' })).url).toBe('https://10.0.0.4:3000/where?x=1');
    // The browser's value comes first when proxies append theirs.
    expect(forwardedRequest(behindProxy({ 'x-forwarded-proto': 'https, http', 'x-forwarded-host': 'app.test:8443, internal' })).url)
      .toBe('https://app.test:8443/where?x=1');
  });

  it('ignores what is not a scheme or a host', () => {
    for (const headers of [
      { 'x-forwarded-proto': 'javascript' },
      { 'x-forwarded-host': 'evil.test/path' },
      { 'x-forwarded-host': 'user@evil.test' },
      { 'x-forwarded-host': '' },
    ]) {
      expect(forwardedRequest(behindProxy(headers)).url).toBe('http://10.0.0.4:3000/where?x=1');
    }
  });

  it('keeps the request as it is when nothing changes, and its body and abort when something does', async () => {
    const plain = behindProxy({});
    expect(forwardedRequest(plain)).toBe(plain);
    const abort = new AbortController();
    const moved = forwardedRequest(behindProxy({ 'x-forwarded-proto': 'https' }, '/save', { method: 'POST', body: 'text', signal: abort.signal }));
    expect(moved.method).toBe('POST');
    expect(await moved.text()).toBe('text');
    abort.abort();
    expect(moved.signal.aborted).toBe(true);
  });
});

describe('serve({ trustProxy })', () => {
  const application = (trustProxy?: boolean) => {
    const app = serve({ define: createDefine(), ...(trustProxy === undefined ? {} : { trustProxy }) });
    app.get('/where', ({ url }) => url.href);
    (app as unknown as { installServerFunctions(routes: readonly ServerRoute[]): void }).installServerFunctions(
      createServerFunctionRoutes([{ id: 'save', path: '/_fn/save', method: 'POST', parameters: [], handler: () => 'saved' }]),
    );
    return app;
  };
  const proxied = { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'app.test' };

  it('gives the application the address the browser asked for', async () => {
    expect(await (await application(true).fetch(behindProxy(proxied))).text()).toBe('https://app.test/where?x=1');
  });

  it('ignores the headers unless it is on', async () => {
    expect(await (await application().fetch(behindProxy(proxied))).text()).toBe('http://10.0.0.4:3000/where?x=1');
  });

  it('still opens a WebSocket', async () => {
    const app = serve({ define: createDefine(), trustProxy: true });
    (app as unknown as { installServerFunctions(routes: readonly ServerRoute[]): void }).installServerFunctions(
      createServerFunctionRoutes([{
        id: 'chat', path: '/_fn/chat', method: 'WEBSOCKET', parameters: [], live: () => ['chat'],
        handler: () => ({ message: () => undefined }),
      }]),
    );
    const request = behindProxy({ ...proxied, upgrade: 'websocket', origin: 'https://app.test' }, '/_fn/chat?args=%7B%7D');
    expect(await prepareSocket(request, incoming => app.fetch(incoming)).then(() => 'opened', (refused: Response) => refused.status)).toBe('opened');
  });

  it("compares a page's whole origin, in a browser that sends no Sec-Fetch-Site", async () => {
    const save = (app: ReturnType<typeof application>, origin: string) =>
      app.fetch(behindProxy({ ...proxied, origin }, '/_fn/save', { method: 'POST', body: '{}' })).then(response => response.status);
    expect(await save(application(true), 'https://app.test')).toBe(200);
    expect(await save(application(true), 'http://app.test')).toBe(403);
    expect(await save(application(true), 'https://evil.test')).toBe(403);
  });
});

it('accepts the host the browser asked for, or the whole origin of the request', () => {
  const request = (origin: string, url = 'https://app.test/_fn/save', host?: string) =>
    new Request(url, { method: 'POST', headers: { origin, ...(host === undefined ? {} : { host }) } });
  expect(fromAnotherOrigin(request('https://app.test', 'https://app.test/_fn/save', 'internal:3000'))).toBe(false);
  expect(fromAnotherOrigin(request('http://app.test', 'https://app.test/_fn/save', 'internal:3000'))).toBe(true);
  expect(fromAnotherOrigin(request('not an origin'))).toBe(true);
});
