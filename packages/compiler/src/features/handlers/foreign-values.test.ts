/** Which programs count as having foreign code, and which names hold only what it made. */
import { expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';

/**
 * Everything compiled from a component's module, with `before` in front of it and `call` in its
 * handler. All the files: a module with a component and other exports is split into two.
 */
function emitted(before: string, call: string, modules: Record<string, string> = {}): string {
  const output = compileModules({
    './App.tsx': `${before}
      export function App() {
        const rows = [{ id: 1 }];
        return <button onClick={() => { ${call} }}>{rows[0].id}</button>;
      }`,
    ...modules,
  }, { entries: ['./App.tsx'] });
  return Object.values(output).join('\n');
}

/** Wrapped only where values cross to or from foreign code, in a program that has some. */
const crossing = /touchedByForeign|callHanded|calledOptional|aroundHanded|watchForeign/;

it('counts a package the program takes in with no static import of it', () => {
  // `unknown` cannot be traced, so what it is handed crosses wherever the program has foreign code.
  const call = 'unknown.current(rows[0]);';
  const unknown = 'export const unknown = { current: null };';
  expect(emitted(unknown, call)).not.toMatch(crossing);

  for (const before of [
    `export async function load() { return await import('lib'); }`,
    `export const load = () => import('lib').then((lib) => lib.start());`,
    `export async function load(name) { return await import(name); }`,
    `export { start } from 'lib';`,
    `export * from 'lib';`,
    `export * as lib from 'lib';`,
  ]) {
    expect(emitted(`${unknown} ${before}`, call)).toMatch(crossing);
  }
  // Anywhere in the program, as for a static import.
  expect(emitted(`${unknown} import './kit';`, call, { './kit.ts': `export { start } from 'lib';` })).toMatch(crossing);
});

it('does not count what brings no foreign value in', () => {
  const unknown = 'export const unknown = { current: null };';
  for (const before of [
    // Dropped, as `import './theme.css'` names nothing.
    `export async function load() { await import('./theme.css'); void import('lib/side'); import('lib/other'); }`,
    `export async function load() { return await import('@auwla/runtime'); }`,
    `export { mount } from '@auwla/runtime';`,
    `export type { Shape } from 'lib';`,
    `export async function load() { return await import('./kit'); }`,
  ]) {
    const output = emitted(`${unknown} ${before}`, 'unknown.current(rows[0]);', { './kit.ts': 'export let count = 0; export function add() { count++; }' });
    expect(output).toMatch(/\.current\(/);
    expect(output).not.toMatch(crossing);
  }
});

it('takes a loaded or forwarded package\'s value for certainly foreign, so a call hands only its arguments', () => {
  const call = 'sdk?.log(rows[0].id);';
  for (const before of [
    `let sdk = null; export async function load() { sdk = await import('lib'); }`,
    `let sdk = null; export async function load() { sdk = (await import('lib')).default; }`,
  ]) {
    expect(emitted(before, call)).toContain('calledOptional');
  }
  expect(emitted(`import { sdk } from './kit';`, call, { './kit.ts': `export { sdk } from 'lib';` })).toContain('calledOptional');
  // A name worked out as it runs may be the program's own module.
  expect(emitted(`let sdk = null; export async function load(name) { sdk = await import(name); }`, call)).not.toContain('calledOptional');
});

it('takes the language\'s own functions for what they are, wherever `window` is handed', () => {
  const before = `import { listen } from 'lib'; export const start = () => listen(window);`;
  expect(emitted(before, 'rows[0].id = Math.min(rows[0].id + 1, 9);')).not.toMatch(/fromForeign\(Math/);
  // Unless the program puts something else there.
  expect(emitted(`import { min } from 'lib'; Math.min = min;`, 'rows[0].id = Math.min(rows[0].id + 1, 9);')).toMatch(/Math, "min"|fromForeign/);
});

it('takes `document.createElement` for the browser\'s where the page only reads from `document`', () => {
  const unknown = `import { listen } from 'lib'; listen();`;
  const call = `const line = document.createElement('p'); line.className = 'a'; rows[0].id = line.children.length;`;
  const foreign = /fromForeign\((?:line|document\.)/;
  expect(emitted(unknown, call)).not.toMatch(foreign);
  // A name for it, used to read from it.
  expect(emitted(`${unknown} const page = document; export const first = () => page.querySelector('p');`, call)).not.toMatch(foreign);
  // The framework's own packages hand it to nobody.
  const devtools = { './tools.ts': `const started = new WeakMap(); export const start = () => { const page = globalThis; page.tools = 1; return started.get(document); };` };
  const withTools = Object.values(compileModules({
    './App.tsx': `${unknown} import { start } from '@auwla/devtools'; start();
      export function App() { const rows = [{ id: 1 }]; return <button onClick={() => { ${call} }}>{rows[0].id}</button>; }`,
    ...devtools,
  }, { entries: ['./App.tsx'], resolveImport: (specifier) => specifier === '@auwla/devtools' ? './tools.ts' : undefined })).join('\n');
  expect(withTools).not.toMatch(foreign);

  // Handed on, or written to through the name, it may hold anything.
  for (const before of ['listen(document);', 'const page = document; listen(page);', 'const page = document; page.sdk = listen;']) {
    expect(emitted(`${unknown} ${before}`, call)).toMatch(foreign);
  }
});
