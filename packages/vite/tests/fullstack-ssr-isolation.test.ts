import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { createDevServer } from '../src/dev';
import type { NativeDevServer } from '../src/dev';
import auwla from '../src';

const repository = resolve(import.meta.dirname, '../../..');
const runtime = resolve(repository, 'packages/runtime/src/index.ts');
const runtimeHot = resolve(repository, 'packages/runtime/src/hot.ts');
const runtimeHydrate = resolve(repository, 'packages/runtime/src/hydrate.ts');
const runtimeServer = resolve(repository, 'packages/runtime/src/server.ts');
const data = resolve(repository, 'packages/data/src/index.ts');
const dataInternal = resolve(repository, 'packages/data/src/internal.ts');
const dataJsonLoss = resolve(repository, 'packages/data/src/json-loss.ts');
const router = resolve(repository, 'packages/router/src/index.ts');
const routerInternal = resolve(repository, 'packages/router/src/internal.ts');
const serverIndex = resolve(repository, 'packages/server/src/index.ts');
const serverRouter = resolve(repository, 'packages/server/src/http-router.ts');

let vite: NativeDevServer | undefined;
let fixture: string | undefined;

afterEach(async () => {
  await vite?.close();
  vite = undefined;
  if (fixture !== undefined) {
    await rm(fixture, { recursive: true, force: true });
    fixture = undefined;
  }
});

describe('fullstack SSR request isolation', () => {
  it('isolates module state mutated through an imported helper by default', async () => {
    fixture = await mkdtemp(join(tmpdir(), 'auwla-ssr-isolation-'));
    await writeFile(resolve(fixture, 'index.html'), `
      <!doctype html><html><body>
        <div id="root"><!--ssr-outlet--></div>
        <script type="module" src="/main.ts"></script>
      </body></html>
    `);
    await writeFile(resolve(fixture, 'probe.ts'), `
      export let ssrRenderCount = 0;
      export function bumpSsr(): number {
        ssrRenderCount += 1;
        return ssrRenderCount;
      }
    `);
    await writeFile(resolve(fixture, 'App.tsx'), `
      import { bumpSsr, ssrRenderCount } from './probe';
      export function App() {
        bumpSsr();
        return <main data-ssr-probe>{ssrRenderCount}</main>;
      }
    `);
    await writeFile(resolve(fixture, 'main.ts'), `
      import { mount } from '@auwla/runtime';
      import { App } from './App';
      mount('root', App);
    `);
    await writeFile(resolve(fixture, 'server.ts'), `
      import { serve } from '@auwla/server';
      import { App } from './App';
      import { createDefine } from '@auwla/server';
      const app = serve({ define: createDefine() });
      app.ssr(App);
      export default app;
    `);

    vite = await createDevServer({
      root: fixture,
      configFile: false,
      logLevel: 'silent',
      resolve: {
        alias: [
          { find: '@auwla/runtime/server', replacement: runtimeServer },
          { find: '@auwla/runtime/hot', replacement: runtimeHot },
          { find: '@auwla/runtime/hydrate', replacement: runtimeHydrate },
          { find: '@auwla/runtime', replacement: runtime },
          { find: '@auwla/data/internal', replacement: dataInternal },
          { find: '@auwla/data/json-loss', replacement: dataJsonLoss },
          { find: '@auwla/data', replacement: data },
          { find: '@auwla/router/internal', replacement: routerInternal },
          { find: '@auwla/router', replacement: router },
          { find: '@auwla/server/router', replacement: serverRouter },
          { find: '@auwla/server', replacement: serverIndex },
        ],
      },
      plugins: [auwla({ clientEntry: 'main.ts', serverEntry: 'server.ts' })],
      server: { host: '127.0.0.1', port: 0 },
    });
    const origin = vite.origin;
    for (let request = 0; request < 3; request++) {
      const response = await fetch(origin);
      const html = await response.text();
      expect(response.status, html).toBe(200);
      expect(html).toContain('<main data-ssr-probe="true">1</main>');
    }
  }, 30_000);
});
