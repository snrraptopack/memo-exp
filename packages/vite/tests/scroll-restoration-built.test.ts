import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'bun:test';
import puppeteer from 'puppeteer-core';
import { createBuilder } from 'vite';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';
import auwla from '../src';

const browserPath = browserExecutable();

const files = {
  'index.html': `<!doctype html><html><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>`,
  'src/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
  'src/App.tsx': `
    import { ScrollRestoration } from '@auwla/router';
    import { Transition, type TransitionLocation } from '@auwla/runtime/transition';

    function page(location: TransitionLocation) {
      return location.pathname;
    }

    function Guide() {
      const title = $routed(async () => 'Guide');
      return <h1>{title}</h1>;
    }

    export function App() {
      return <ScrollRestoration policy="top">
        <nav style="position:fixed;top:0;z-index:1">
          <a route-to="/" id="home">Home</a>
          <a route-to="/docs/guide" id="docs">Docs</a>
        </nav>
        <Transition name="page" change={page}>
          <main style="min-height:2400px">
            <h1 route="/">Home</h1>
            <ScrollRestoration route="/docs" policy="default">
              <Guide route="/guide" />
            </ScrollRestoration>
          </main>
        </Transition>
      </ScrollRestoration>;
    }`,
  'server/define.ts': `import { createDefine } from '@auwla/server'; export const define = createDefine();`,
  'server.ts': `
    import { serve } from '@auwla/server';
    import { define } from './server/define';
    import { App } from './src/App';
    const app = serve({ define });
    app.ssr(App);
    export default app;`,
};

it.skipIf(browserPath === null)('uses the destination wrapper before the incoming view capture', async () => {
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  const fixture = await mkdtemp(join(parent, 'scroll-restoration-'));
  let host: ReturnType<typeof Bun.serve> | undefined;
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;

  try {
    for (const [name, source] of Object.entries(files)) {
      await mkdir(join(fixture, name, '..'), { recursive: true });
      await writeFile(join(fixture, name), source);
    }
    const builder = await createBuilder({
      root: fixture, configFile: false, logLevel: 'silent', resolve: { preserveSymlinks: true },
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
    });
    await builder.buildApp();
    const backend = await import(pathToFileURL(join(fixture, 'dist/server.js')).href);
    host = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: backend.default.fetch });
    browser = await puppeteer.launch({ headless: true, executablePath: browserPath! });
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.evaluateOnNewDocument(() => {
      type WindowWithCaptures = Window & { scrollCaptures: Array<[string, number]> };
      const browser = window as unknown as WindowWithCaptures;
      browser.scrollCaptures = [];
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = ((update: () => void) => start(() => {
        update();
        browser.scrollCaptures.push([location.pathname, scrollY]);
      })) as typeof document.startViewTransition;
    });

    await page.goto(host.url.origin, { waitUntil: 'networkidle0' });
    await page.evaluate(() => scrollTo(0, 320));
    await page.$eval('#docs', (link: HTMLElement) => link.click());
    await page.waitForFunction(() => location.pathname === '/docs/guide' && document.querySelector('h1')?.textContent === 'Guide');
    await page.evaluate(() => scrollTo(0, 620));
    await page.$eval('#home', (link: HTMLElement) => link.click());
    await page.waitForFunction(() => location.pathname === '/' && scrollY === 0);
    await page.evaluate(() => history.back());
    await page.waitForFunction(() => location.pathname === '/docs/guide' && scrollY === 620);
    await page.evaluate(() => history.forward());
    await page.waitForFunction(() => location.pathname === '/' && scrollY === 0);

    const captures = await page.evaluate(() => (window as unknown as { scrollCaptures: Array<[string, number]> }).scrollCaptures);
    expect(captures).toEqual([['/docs/guide', 0], ['/', 0], ['/docs/guide', 620], ['/', 0]]);
    expect(errors).toEqual([]);
  } finally {
    if (browser !== undefined) {
      await closeBrowser(browser);
    }
    await host?.stop(true);
    await rm(fixture, { recursive: true, force: true });
  }
}, 30_000);
