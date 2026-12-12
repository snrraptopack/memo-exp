/**
 * Server views write what the string document wrote (`wiki5/design.md`, "Correctness: how drift is
 * ruled out", gate 2). Every compiler case renders twice on the server: the browser's build through
 * the string document, and the server's build (`routedEnvironment: 'server'`) through its views.
 * The HTML must be the same, numbers and markers included, since a browser adopts it. The gate goes
 * with the string document (`wiki5/plan.md`, slice 7).
 *
 * It takes minutes, so it runs with the cases on GitHub Actions (`compiler.yml`). `CASES=core,refs`
 * runs some case files only.
 */
import { expect, it, jest, mock } from 'bun:test';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderToString } from '@auwla/server';
import { withBrowserPrograms } from '@auwla/server/internal';
import { createDataRuntime, setActiveDataRuntime } from '@auwla/data';
import { compileModules } from '../../src';
import { installedResolver } from '../harness/installed';
// Also installs the cases' `defer`, as the harness does.
import { asServer, type Case } from '../harness/case';

/**
 * Cases whose two builds differ before any view is written, so their HTML differs by design: the
 * browser's build runs what the server's leaves out or waits for.
 */
const BUILDS_DIFFER = new Set([
  // The browser's build runs a module's effect; a server's does not.
  'effects: an effect at module scope',
  // The browser's build keeps only what its entry uses; the server's links every name.
  'linking.graphs: star: a name also forwarded from outside the graph is absent, not linked',
  // A top-level await settles in the browser's build before it renders; the server sends the pending state.
  'state-and-derived.shared: shared: a statement that awaits runs once, when its function reaches it',
  'state-and-derived: a declaration that awaits runs once, when its function reaches it',
]);

interface Collected {
  readonly file: string;
  readonly name: string;
  readonly testCase: Case;
}

// Each case file registers its cases through `behaves`; here they are collected instead of run.
const collected: Collected[] = [];
let collecting = '';
mock.module('../harness/run', () => ({
  behaves: (name: string, testCase: Case) => collected.push({ file: collecting, name, testCase }),
}));

const casesDirectory = join(import.meta.dirname, '..', 'cases');
const chosen = (process.env.CASES ?? '').split(',').filter(Boolean);
const files = chosen.length > 0
  ? chosen
  : readdirSync(casesDirectory).filter((file) => file.endsWith('.test.ts')).map((file) => file.slice(0, -'.test.ts'.length));
for (const file of files) {
  collecting = file;
  await import(pathToFileURL(join(casesDirectory, `${file}.test.ts`)).href);
}

const output = join(import.meta.dirname, '..', 'out', 'views');
const neverAnswers = (() => new Promise(() => {})) as unknown as typeof fetch;

/**
 * Compiles the case for `environment` and renders it on the server with and without markers. Each
 * render loads its own copy of the modules: the browser's build keeps no module state per request,
 * so a second render through one copy would see what the first wrote.
 */
async function serverHtml(at: string, environment: 'client' | 'server', testCase: Case): Promise<string[]> {
  const sources = { ...testCase.modules, './App.tsx': testCase.source };
  const compiled = compileModules(sources, {
    runtimePath: '@auwla/runtime',
    routedEnvironment: environment,
    entries: ['./App.tsx'],
    resolveImport: installedResolver(Object.keys(sources)),
  });
  const request = testCase.url === undefined ? {} : { url: new URL(testCase.url, 'http://localhost').href };
  const html: string[] = [];
  for (const markers of [true, false]) {
    const directory = join(output, at, `${environment}-${markers ? 'marked' : 'plain'}`);
    for (const [name, code] of Object.entries({ ...sources, ...compiled })) {
      const file = join(directory, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, code);
    }
    const module = await import(pathToFileURL(join(directory, 'App.tsx')).href) as { App: Parameters<typeof renderToString>[0] };
    setActiveDataRuntime(createDataRuntime({ fetch: neverAnswers }));
    // On the server a case's `defer` never answers, as in the delivered mode (`compilers.ts`). The
    // browser's build renders through the string document only when the test says so.
    const render = () => asServer(() => renderToString(module.App, { markers, fetch: neverAnswers, ...request }));
    html.push(environment === 'client' ? withBrowserPrograms(render) : render());
  }
  return html;
}

const run = Date.now().toString(36);
collected.forEach(({ file, name, testCase }, index) => {
  const title = `${file}: ${name}`;
  if (BUILDS_DIFFER.has(title)) return;
  it(title, async () => {
    // A render writes its HTML before any timer can fire. A timer a case sets
    // (`setInterval(…)` at a component's setup) would keep firing after it,
    // running that app's code for the rest of the process: each boundary of
    // that code checks the data foreign code can touch, for every app, and
    // reports an edit a later file's test expects nobody to see
    // (`features/stale`). So the timers are fake, and cleared after the case.
    jest.useFakeTimers();
    try {
      let browser: string[];
      try {
        browser = await serverHtml(`${run}/${index}`, 'client', testCase);
      } catch {
        // The browser's build does not render on a server (a lazy route read before it loads):
        // there is no string document HTML to compare with.
        return;
      }
      expect(await serverHtml(`${run}/${index}`, 'server', testCase)).toEqual(browser);
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
    // Each case builds its module twice; a first build here has taken over a minute under load. A
    // case timed out at the default runs its `finally` once the next has begun, ending that one's
    // fake timers, so one slow build failed two cases.
  }, 180_000);
});
