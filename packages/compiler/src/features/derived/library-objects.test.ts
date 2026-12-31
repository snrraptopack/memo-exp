/**
 * What is emitted where a library made an object (`wiki/compiler/state-and-derived.md`, "What a library made"). What it
 * does is in `tests/cases/state-and-derived.library-objects*.test.ts`.
 */
import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../../tests/harness/compilers';
import { compileModules } from '../../pipeline';

const hosts: HTMLElement[] = [];
afterEach(() => {
  clearCompiledApps();
  for (const host of hosts.splice(0)) host.remove();
});

function compile(body: string, modules: Record<string, string> = {}, imports = "import * as THREE from 'three';"): string {
  return compileModules({
    './App.tsx': `${imports}
export function App() {
  let speed = 1;
  ${body}
  return <main>{speed}<button onClick={() => { speed++; }}>go</button></main>;
}`, ...modules,
  }, { entries: ['./App.tsx'] })['./App.tsx']!;
}

/** The list that an effect gives of what it goes by. */
function effectInputs(output: string): string {
  return /\}\], \(\) => \[(.*)\], _id\)/.exec(output)![1]!;
}

it('lists the part of a library that an effect reads, not the whole library', () => {
  const inputs = effectInputs(compile('$effect(() => { new THREE.Camera(THREE.MathUtils.degToRad(speed)).look(); });'));
  expect(inputs).toContain('THREE.MathUtils');
  expect(inputs).not.toMatch(/\bTHREE(?!\.MathUtils)/);
});

it('lists no class that an effect only makes objects of', () => {
  const output = compile('$effect(() => { new Scene().show(speed); });', {}, "import { Scene } from 'three';");
  expect(effectInputs(output)).not.toContain('Scene');
});

const PAINT = `import { Thing } from 'things';
export const paint = new Thing();
export const turn = () => { paint.turn++; };`;

it('reads an object that another is made with only for which object it is', () => {
  const imports = "import { Thing } from 'things'; import { paint, turn } from './paint';";
  expect(compile('const box = new Thing(paint); globalThis.box = box;', { './paint.ts': PAINT }, imports)).toContain('heldRead(');
  // The program's own data that it is made from is read in full.
  expect(compile('const box = new Thing(speed); globalThis.box = box;', { './paint.ts': PAINT }, imports)).not.toContain('heldRead(');
});

it('reads one name of a file imported whole without following the file\'s other names', async () => {
  const library = `const lib = new Function('return { Thing: class Thing { constructor(of) { this.of = of; this.turn = 0; } } };')();`;
  const files = compileModules({
    './App.tsx': `import * as paints from './paint';
export function App() {
  const box = new paints.lib.Thing(paints.paint);
  return <main><p>{\`\${paints.paint.turn}:\${box.turn}\`}</p><button onClick={() => { paints.turn(); box.turn++; }}>go</button></main>;
}`,
    './paint.ts': `${library}\nexport const paint = new lib.Thing();\nexport const turn = () => { paint.turn++; };\nexport { lib };`,
  }, { runtimePath: '@auwla/runtime/testing' });

  const directory = join(import.meta.dirname, '../../../tests/out/library-objects');
  mkdirSync(directory, { recursive: true });
  for (const [name, code] of Object.entries(files)) writeFileSync(join(directory, name), code);
  const module = await import(pathToFileURL(join(directory, 'App.tsx')).href);
  setScheduler((run) => run());
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  host.append(module.App('library-objects', null));

  const shown = () => host.querySelector('p')!.textContent;
  expect(shown()).toBe('0:0');
  for (const text of ['1:1', '2:2', '3:3']) {
    host.querySelector('button')!.click();
    expect(shown()).toBe(text);
  }
});
