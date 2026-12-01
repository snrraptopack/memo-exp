import { afterAll, expect, it } from 'bun:test';
import { fileURLToPath } from 'node:url';
import puppeteer, { type Browser } from 'puppeteer-core';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';
import type { BrowserCompilation } from './browser';
import { CompileError } from './core/diagnostics';
import { compileModulesDetailed } from './pipeline';

const files = {
  './main.ts': `
    import { mount } from '@auwla/runtime';
    import { App } from './App.auwla';
    mount('root', App);
  `,
  './steps.ts': `
    export function next(count: number) {
      return count + 1;
    }

    export function double(count: number) {
      return count * 2;
    }
  `,
  './Total.tsx': `
    export function Total({ value }: { value: number }) {
      return <output>{value}</output>;
    }
  `,
  './App.auwla': `
    import Guide from './Guide.auwla.md';

    export function App() {
      return <main><Guide /></main>;
    }
  `,
  './Guide.auwla.md': `import { Counter } from './Counter.auwla';

# Browser guide &copy;

<Counter />
`,
  './Counter.auwla': `
    import { next, double } from './steps';
    import { Total } from './Total.tsx';

    export function Counter() {
      let count = 0;
      const total = double(count);

      function increment() {
        count = next(count);
      }

      return (
        <section>
          <button class="increment" onClick=increment>"Count: {count}"</button>
          <Total value={total} />
        </section>
      );
    }

    <style>
      .increment { color: rgb(10, 20, 30); }
    </style>
  `,
};

const invalidFiles = {
  './App.auwla': `export function App() {
  return <p><strong>"Hello"</p>;
}`,
};

const invalidDocument = { './Bad.auwla.md': '# Guide\n\n<Counter>\n' };

const workerSource = `
  import { compileModules } from '/browser.js';

  self.onmessage = ({ data }) => {
    compileModules(data).then(
      result => self.postMessage({ result }),
      error => self.postMessage({ error: String(error) }),
    );
  };
`;

const preview = `<!doctype html>
  <div id="root"></div>
  <script type="importmap">{"imports":{"@auwla/runtime":"/runtime.js"}}</script>
  <script type="module" src="/main.ts"></script>
`;

type Artifacts = Extract<BrowserCompilation, { ok: true }>;

const chrome = browserExecutable();
let browser: Browser | undefined;
let host: ReturnType<typeof Bun.serve> | undefined;

afterAll(async () => {
  host?.stop(true);
  if (browser) {
    await closeBrowser(browser);
  }
});

function javascript(source: BodyInit) {
  return new Response(source, { headers: { 'content-type': 'text/javascript' } });
}

it.skipIf(chrome === null)('compiles in a real browser worker and runs the resulting app with its styles', async () => {
  const runtime = await Bun.build({
    entrypoints: [fileURLToPath(import.meta.resolve('@auwla/runtime/client'))],
    target: 'browser',
  });
  const bundle = Bun.file(new URL('../dist/browser.js', import.meta.url));
  let artifacts: Artifacts | undefined;

  host = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      switch (pathname) {
        case '/':
          return new Response('<!doctype html><title>Compiler worker</title>', { headers: { 'content-type': 'text/html' } });
        case '/preview':
          return new Response(preview, { headers: { 'content-type': 'text/html' } });
        case '/browser.js':
          return javascript(bundle);
        case '/worker.js':
          return javascript(workerSource);
        case '/runtime.js':
          return javascript(runtime.outputs[0]!);
      }

      // Serve the emitted modules and load stylesheet imports as a preview host would.
      const path = `.${pathname}`;
      const css = artifacts?.css?.[path];
      if (css !== undefined) {
        return javascript(`const style = document.createElement('style');
          style.textContent = ${JSON.stringify(css)};
          document.head.append(style);`);
      }

      const code = artifacts?.output[path] ?? artifacts?.output[`${path}.ts`];
      return code === undefined ? new Response(null, { status: 404 }) : javascript(code);
    },
  });

  browser = await puppeteer.launch({ executablePath: chrome!, args: ['--no-sandbox'], headless: true });
  const page = await browser.newPage();
  await page.goto(host.url.href);
  const { failed, documentError, built } = await page.evaluate(async ({ invalidFiles, invalidDocument, files }) => {
    const worker = new Worker('/worker.js', { type: 'module' });

    function compile(input: Record<string, string>) {
      return new Promise<BrowserCompilation>((resolve, reject) => {
        worker.onerror = ({ message }) => reject(new Error(message));
        worker.onmessage = ({ data }) => {
          if (data.error) {
            reject(new Error(data.error));
            return;
          }

          resolve(data.result);
        };
        worker.postMessage(input);
      });
    }

    const failed = await compile(invalidFiles);
    const documentError = await compile(invalidDocument);
    const built = await compile(files);
    worker.terminate();
    return { failed, documentError, built };
  }, { invalidFiles, invalidDocument, files });

  const expectedError = await Promise.resolve().then(() => compileModulesDetailed(invalidFiles)).then(
    () => { throw new Error('The invalid fixture compiled'); },
    (error: unknown) => error,
  );
  expect(expectedError).toBeInstanceOf(CompileError);
  const error = expectedError as CompileError;
  expect(failed).toEqual({ ok: false, diagnostics: [{
    message: error.message, reason: error.reason, path: './App.auwla', line: 2, column: error.column, code: 'JPX1001',
  }] });
  expect(documentError).toMatchObject({ ok: false, diagnostics: [{
    path: './Bad.auwla.md', line: 3, column: 1, code: 'JPD1001',
  }] });

  if (!built.ok) {
    throw new Error(built.diagnostics[0]?.message);
  }

  const expected = compileModulesDetailed(files, { sourceMaps: true, dataDelivery: 'client', routedEnvironment: 'client' });
  expect(built.output).toEqual(expected.output);
  expect(built.css).toEqual(expected.css);
  expect(built.maps).toEqual(expected.maps);
  expect(built.maps?.['./App.auwla']?.sourcesContent).toEqual([files['./App.auwla']]);
  expect(built.maps?.['./Guide.auwla.md']?.sourcesContent).toEqual([files['./Guide.auwla.md']]);

  artifacts = built;
  await page.goto(new URL('/preview', host.url).href);
  await page.waitForSelector('button.increment', { timeout: 5000 });
  expect(await page.$eval('h1', heading => heading.textContent)).toBe('Browser guide ©');
  expect(await page.$eval('button.increment', button => getComputedStyle(button).color)).toBe('rgb(10, 20, 30)');
  expect(await page.$eval('output', output => output.textContent)).toBe('0');
  await page.click('button.increment');
  await page.waitForFunction(() => document.querySelector('output')?.textContent === '2', { timeout: 5000 });
  expect(await page.$eval('button.increment', button => button.textContent)).toBe('Count: 1');
}, 20_000);
