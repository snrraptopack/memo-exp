/** The list of the platform's globals, against the platform's own: what TypeScript's libraries declare. */
import { Glob } from 'bun';
import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compileModules } from '../../pipeline';
import { isHostGlobal } from './host-globals';

/** Every global that TypeScript's libraries for a page and for the language declare as a value. */
function declaredGlobals(): Set<string> {
  // TypeScript 7 keeps its libraries in a package for each system.
  const packages = join(dirname(require.resolve('typescript/package.json')), '../@typescript');
  const library = [...new Glob('*/lib/lib.dom.d.ts').scanSync(packages)].map((file) => dirname(join(packages, file)))[0]!;
  const names = new Set<string>();
  for (const file of new Glob('lib.{dom,es}*.d.ts').scanSync(library)) {
    for (const [, name] of readFileSync(join(library, file), 'utf8').matchAll(/^declare (?:var|let|const|function|class|namespace) (\w+)/gm)) {
      names.add(name!);
    }
  }
  return names;
}

it('knows every global of the platform', () => {
  const declared = declaredGlobals();
  expect(declared.size).toBeGreaterThan(900);
  expect([...declared].filter((name) => !isHostGlobal(name))).toEqual([]);
});

it('takes what a script of someone else defines for what it is', () => {
  for (const name of ['$', 'Stripe', 'makeBox', 'dataLayer', 'google', 'onYouTubeReady']) expect(isHostGlobal(name)).toBe(false);
});

it('leaves a program that asks `instanceof Element` without foreign code', () => {
  const output = compileModules({
    './App.tsx': `const unknown = { current: null };
      export function App() {
        const rows = [{ id: 1 }];
        return <button onClick={(event) => { if (event.target instanceof Element) unknown.current(rows[0]); }}>{rows[0].id}</button>;
      }`,
  }, { entries: ['./App.tsx'] })['./App.tsx']!;
  expect(output).not.toMatch(/callHanded|watchForeign|touchedByForeign/);
});
