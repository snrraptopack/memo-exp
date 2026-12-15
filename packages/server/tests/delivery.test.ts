import { waitFor } from '../../../test-support/helpers';
// Runs with Bun globals; no DOM preload.
/**
 * SSR delivery contract through serve().fetch():
 * - `stream` commits headers once route preparation decides the response,
 *   flushes the document head immediately, then emits the atomic body;
 * - a post-commit failure closes the document with an empty outlet so the
 *   client mounts fresh, and is reported through `onRender`;
 * - client disconnects and HEAD requests stop request-owned work;
 * - `buffer` responds with the complete document and Server-Timing.
 */
import { beforeAll, describe, expect, it } from 'bun:test';
import { installRouteTable } from '@auwla/router/internal';
import { createDefine, integrateApplication, serve, type RenderReport, type ServerApplication } from '../src/index';
import { compileFixture, type CompiledTiers } from './parity-harness';

const TEMPLATE = '<!doctype html><head><title>t</title></head><body><!--ssr-outlet--></body>';
const PREFIX = '<!doctype html><head><title>t</title></head><body>';

let fixture: CompiledTiers;

beforeAll(async () => {
  fixture = await compileFixture('delivery-app', `
    import { $fetch, Group } from '@auwla/data';

    function Pending() {
      return <p class="pending">Loading</p>;
    }

    export function App() {
      const user = $fetch('/api/user');
      return (
        <main>
          <Group pending={Pending}>
            <h1>{user.name}</h1>
          </Group>
        </main>
      );
    }
  `);
});

interface Harness {
  app: ServerApplication;
  reports: RenderReport[];
  release: () => void;
  apiSignals: AbortSignal[];
}

function createApp(
  configure: (app: ServerApplication) => void = app => app.ssr(fixture.serverModule.App),
  options: Parameters<typeof serve>[0] = { define: createDefine() },
): Harness {
  const reports: RenderReport[] = [];
  const apiSignals: AbortSignal[] = [];
  const gate = Promise.withResolvers<void>();
  const app = serve({ ...options, onRender: report => reports.push(report) });
  app.get('/api/user', async context => {
    apiSignals.push(context.request.signal);
    await gate.promise;
    return { name: 'Ada' };
  });
  configure(app);
  (app as unknown as { installDocumentTemplate(template: string): void })
    .installDocumentTemplate(TEMPLATE);
  return { app, reports, release: gate.resolve, apiSignals };
}

const decoder = new TextDecoder();

async function readAll(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text;
    text += decoder.decode(value);
  }
}

describe('SSR delivery', () => {
  it('reads its routes at its own base, whatever another application in the process declared', async () => {
    // The router keeps the last base a route table declared; a built app served at `/` loaded
    // after one served below `/app` rendered every page "outside router basePath" (2026-12-12).
    const harness = createApp();
    integrateApplication(harness.app, { routes: [], document: () => undefined, assets: () => undefined });
    installRouteTable([], '/app');
    try {
      harness.release();
      const response = await harness.app.fetch(new Request('https://app.test/'));
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('Ada</h1>');
    } finally {
      installRouteTable([]);
    }
  });

  // FINALIZE N1: `resolve` mode waits for all data anyway, so it answers once the render is done,
  // and a render that fails can still answer 500.
  it('answers in resolve mode once the render is done', async () => {
    const harness = createApp();
    let answered = false;
    const pending = harness.app.fetch(new Request('https://app.test/')).then((response) => {
      answered = true;
      return response;
    });
    await waitFor(() => expect(harness.apiSignals).toHaveLength(1));
    expect(answered).toBe(false);

    harness.release();
    const response = await pending;
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const html = await readAll(reader);
    expect(html.startsWith(PREFIX)).toBe(true);
    const rest = html.slice(PREFIX.length);
    // The root by its component's key, then the numbered elements of the render (the compiler).
    expect(rest).toMatch(/^<!--aw:r:\.\/delivery-app\.tsx#App-->(?:<!--[^>]*-->)*<main>(?:<!--[^>]*-->)*<h1>/);
    expect(rest).toContain('Ada');
    expect(rest).not.toContain('class="pending"');
    expect(rest).toContain('<script type="application/aw+json"');
    expect(rest.endsWith('</body>')).toBe(true);
    await waitFor(async () => expect(await (() => harness.reports.map(report => report.outcome))())
      .toEqual(['complete']));
  });

  it('answers 500 in resolve mode when the render fails, with an empty outlet the browser fills', async () => {
    const harness = createApp(app => app.ssr(fixture.serverModule.App, { deadline: 40 }));
    const response = await harness.app.fetch(new Request('https://app.test/'));
    // Not 200: a crawler must not index an empty page. The document still comes, so the browser
    // renders the page itself, as a component that needs the browser expects.
    expect(response.status).toBe(500);
    expect(response.headers.get('content-type')).toContain('text/html');

    const html = await response.text();
    expect(html).toBe(TEMPLATE.replace('<!--ssr-outlet-->', ''));
    expect(html).not.toContain('aw:r:');
    expect(harness.reports.map(report => report.outcome)).toEqual(['deadline']);
    expect(harness.apiSignals[0]!.aborted).toBe(true);
  });

  it('answers 500 in resolve mode when a component throws while rendering', async () => {
    const throwing = await compileFixture('delivery-throws', `
      export function App() {
        const width = (globalThis as { window?: { innerWidth: number } }).window!.innerWidth;
        return <main><p>{width}</p></main>;
      }
    `);
    const harness = createApp(app => app.ssr(throwing.serverModule.App));
    const response = await harness.app.fetch(new Request('https://app.test/'));
    expect(response.status).toBe(500);
    expect(await response.text()).toBe(TEMPLATE.replace('<!--ssr-outlet-->', ''));
    expect(harness.reports.map(report => report.outcome)).toEqual(['error']);
  });

  it('keeps 200 in stream mode, where the head is sent before the render ends', async () => {
    const harness = createApp(app => app.ssr(fixture.serverModule.App, { mode: 'stream', deadline: 40 }));
    const response = await harness.app.fetch(new Request('https://app.test/'));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html.startsWith(PREFIX)).toBe(true);
    expect(html.endsWith('</body>')).toBe(true);
    await waitFor(() => expect(harness.reports.map(report => report.outcome)).toEqual(['deadline']));
  });

  it('shows a failed render where the page would have been, when a development host says how', async () => {
    const key = Symbol.for('auwla:development-render-failure');
    const seen: string[] = [];
    Reflect.set(globalThis, key, (error: unknown, url: URL) => {
      seen.push(`${url.pathname}: ${(error as Error).name}`);
      return '<script data-overlay></script>';
    });
    try {
      const harness = createApp(app => app.ssr(fixture.serverModule.App, { deadline: 40 }));
      const html = await (await harness.app.fetch(new Request('https://app.test/'))).text();
      expect(html).toBe(TEMPLATE.replace('<!--ssr-outlet-->', '<script data-overlay></script>'));
      expect(seen).toHaveLength(1);
      expect(seen[0]).toStartWith('/: ');
    } finally {
      Reflect.deleteProperty(globalThis, key);
    }
  });

  it('logs a failed render on the server when no onRender is configured', async () => {
    const logged: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => { logged.push(args); };
    try {
      const app = serve({ define: createDefine() });
      app.get('/api/user', () => new Promise(() => {}));
      app.ssr(fixture.serverModule.App, { deadline: 40 });
      (app as unknown as { installDocumentTemplate(template: string): void }).installDocumentTemplate(TEMPLATE);
      const response = await app.fetch(new Request('https://app.test/'));
      expect(await response.text()).toBe(TEMPLATE.replace('<!--ssr-outlet-->', ''));
      await waitFor(() => expect(logged).toHaveLength(1));
      expect(String(logged[0]![0])).toContain('server render of / failed (deadline)');
    } finally { console.error = original; }
  });

  it('stops request-owned work when the client leaves before a resolve-mode answer', async () => {
    const harness = createApp();
    const leave = new AbortController();
    const pending = harness.app.fetch(new Request('https://app.test/', { signal: leave.signal }));
    await waitFor(() => expect(harness.apiSignals).toHaveLength(1));
    leave.abort(new DOMException('client went away', 'AbortError'));
    await pending;
    expect(harness.apiSignals[0]!.aborted).toBe(true);
    await waitFor(() => expect(harness.reports.map(report => report.outcome)).toEqual(['aborted']));
  });

  it('stops request-owned work when the client disconnects mid-stream', async () => {
    const harness = createApp(app => app.ssr(fixture.serverModule.App, { mode: 'stream' }));
    const response = await harness.app.fetch(new Request('https://app.test/'));
    const reader = response.body!.getReader();
    await reader.read();
    await waitFor(async () => expect(await (() => harness.apiSignals.length)()).toBe(1));

    await reader.cancel(new DOMException('client went away', 'AbortError'));
    expect(harness.apiSignals[0]!.aborted).toBe(true);
    await waitFor(async () => expect(await (() => harness.reports.map(report => report.outcome))())
      .toEqual(['aborted']));
  });

  it('answers HEAD after preparation without rendering the body', async () => {
    const harness = createApp();
    const response = await harness.app.fetch(
      new Request('https://app.test/', { method: 'HEAD' }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(await response.text()).toBe('');
    await waitFor(async () => expect(await (() => harness.apiSignals[0]?.aborted)()).toBe(true));
  });

  it('buffers per-registration, overriding application defaults', async () => {
    const harness = createApp(
      app => app.ssr('/landing', fixture.serverModule.App, {
        delivery: 'buffer',
        mode: 'shell',
        markers: false,
      }),
      { define: createDefine(), render: { mode: 'resolve' } },
    );
    const response = await harness.app.fetch(new Request('https://app.test/landing'));
    const html = await response.text();
    expect(html).toContain('class="pending"');
    expect(html).not.toContain('<!--');
    expect(html).not.toContain('application/aw+json');
    expect(response.headers.get('server-timing')).toMatch(/^ssr;dur=[\d.]+;desc="shell"$/);
    expect(harness.reports.map(report => [report.delivery, report.outcome]))
      .toEqual([['buffer', 'shell']]);
  });
});
