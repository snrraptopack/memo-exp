/**
 * Server views print one page with numbers and without (`wiki5/design.md`, "Correctness: how drift
 * is ruled out", gate 2). Every compiler case renders its server build (`routedEnvironment:
 * 'server'`) twice, with markers and without, and the plain HTML must be the marked HTML without its
 * comments: numbers and region markers are comments a browser adopting the page reads, and nothing
 * else may differ. The delivered cases check that a browser adopts the marked HTML
 * (`harness/compilers.ts`). A third render, marked, mounts every stateless row its build prints
 * from its values (`PrintedProgram`), and must print the same. A fourth writes the page as text
 * (`wiki5/text.md`), from a build that holds no other program (`wholePages`), and must print the same
 * too. Until 2026-12-12 this gate compared with the browser's build rendered
 * on the string document, which went with slice 7 (`wiki5/plan.md`).
 *
 * It takes minutes, so it runs with the cases on GitHub Actions (`compiler.yml`). `CASES=core,refs`
 * runs some case files only.
 */
import { expect, it, jest, mock } from 'bun:test';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderToString } from '@auwla/server';
import { createDataRuntime, setActiveDataRuntime } from '@auwla/data';
import { compileModules } from '../../src';
import { installedResolver } from '../harness/installed';
import { wholeNumbers } from '../../../../test-support/page-numbers';
// Also installs the cases' `defer`, as the harness does.
import { asServer, type Case } from '../harness/case';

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
const COMMENTS = /<!--[\s\S]*?-->/g;

/**
 * A render's HTML, or the error it throws: a page `renderToString` cannot write (one read before
 * its routed preparation is ready, a root that is not a component's) throws it both ways.
 */
function outcome(render: () => string): string {
  try {
    return render();
  } catch (error) {
    return `error: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/**
 * A child's setup writes state its parent showed before it. `renderToString` cannot wait for the
 * update that write schedules, so views show the old value; text is written again at once, and
 * shows what the browser does (the case's own first check).
 */
const WRITES_WHILE_RENDERING = 'suspend lifecycle: replaces a keyed draft and releases its setup exactly once';

/** A program that prints its rows from their values (`print: {`, `core/emit/render-value.ts`). */
const PRINTS = /\bprint: \{ template:/g;

/**
 * Compiles the case's server build and renders it with and without markers, and with markers again
 * with every stateless row mounted rather than printed from its values (`PrintedProgram`). Each
 * render loads its own copy of the modules, so none sees what another's module state kept.
 */
async function serverHtml(at: string, testCase: Case): Promise<{ marked: string; plain: string; mounted: string; text: string }> {
  const sources = { ...testCase.modules, './App.tsx': testCase.source };
  const compile = (wholePages: boolean) => compileModules(sources, {
    runtimePath: '@auwla/runtime',
    routedEnvironment: 'server',
    entries: ['./App.tsx'],
    resolveImport: installedResolver(Object.keys(sources)),
    wholePages,
  });
  const compiled = compile(false);
  const mounting = Object.fromEntries(Object.entries(compiled).map(([name, code]) => [name, code.replace(PRINTS, 'unprinted: { template:')]));
  const request = testCase.url === undefined ? {} : { url: new URL(testCase.url, 'http://localhost').href };
  const html: string[] = [];
  for (const [label, markers, build] of [
    ['marked', true, compiled], ['plain', false, compiled], ['mounted', true, mounting], ['text', true, compile(true)],
  ] as const) {
    const directory = join(output, at, label);
    for (const [name, code] of Object.entries({ ...sources, ...build })) {
      const file = join(directory, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, code);
    }
    const module = await import(pathToFileURL(join(directory, 'App.tsx')).href) as { App: Parameters<typeof renderToString>[0] };
    setActiveDataRuntime(createDataRuntime({ fetch: neverAnswers }));
    // On the server a case's `defer` never answers, as in the delivered mode (`compilers.ts`).
    html.push(outcome(() => asServer(() => renderToString(module.App, { markers, text: label === 'text', fetch: neverAnswers, ...request }))));
  }
  return { marked: html[0]!, plain: html[1]!, mounted: html[2]!, text: html[3]! };
}

const run = Date.now().toString(36);
collected.forEach(({ file, name, testCase }, index) => {
  it(`${file}: ${name}`, async () => {
    // A render writes its HTML before any timer can fire. A timer a case sets
    // (`setInterval(…)` at a component's setup) would keep firing after it,
    // running that app's code for the rest of the process: each boundary of
    // that code checks the data foreign code can touch, for every app, and
    // reports an edit a later file's test expects nobody to see
    // (`features/stale`). So the timers are fake, and cleared after the case.
    jest.useFakeTimers();
    try {
      const { marked, plain, mounted, text } = await serverHtml(`${run}/${index}`, testCase);
      // A page written as text is the same page (`core/emit/text.ts`, `wiki5/text.md`).
      // It leaves out what a browser makes itself and shortens its numbers, which are the same ones.
      const expected = name === WRITES_WHILE_RENDERING ? marked.replace('0:0:0:0', '1:0:0:0') : marked;
      expect(wholeNumbers(text)).toBe(wholeNumbers(expected));
      expect(text.length).toBeLessThanOrEqual(expected.length);
      expect(plain).toBe(marked.replace(COMMENTS, ''));
      // A row printed from its values is what its mount prints, numbers and all.
      expect(marked).toBe(mounted);
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
    // Each case builds its module once; a build here has taken over a minute under load. A case
    // timed out at the default runs its `finally` once the next has begun, ending that one's fake
    // timers, so one slow build failed two cases.
  }, 180_000);
});
