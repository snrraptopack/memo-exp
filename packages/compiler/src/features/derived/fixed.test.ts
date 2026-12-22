/**
 * Declarations that can never change run once, with no computation and no branch running them
 * again (`fixed.ts`, FINALIZE P10). Anything that could reach a read that changes keeps both.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../../tests/harness/compilers';
import { compileModules } from '../../pipeline';

/** The component's output, the declaration under test written before a counter. */
function output(declaration: string, before = '', files: Record<string, string> = {}): string {
  const app = `${before}
export function App() {
  ${declaration}
  let count = 0;
  return <button onClick={() => count++}>{String(x)}{count}</button>;
}`;
  return compileModules({ ...files, './App.tsx': app })['./App.tsx']!;
}

/** Whether the declaration of `x` is tracked and run again: its computation and its replay. */
function tracked(code: string): boolean {
  return /const _computation = /.test(code) && /_computation\.changed\(\)/.test(code);
}

describe('a declaration that can never change runs once', () => {
  it.each([
    ['a call of its own function', 'const x = pair(1);', 'function pair(n) { return [n, (v) => v]; }'],
    ['taken apart from its own function', 'const [x, setX] = pair(1);', 'function pair(n) { return [n, (v) => v]; }'],
    ['an arrow function', 'const { x } = make(1);', 'const make = (n) => ({ x: n });'],
    ['a helper calling a helper', 'const x = outer(2);', 'function inner(n) { return n * 2; }\nfunction outer(n) { return inner(n) + 1; }'],
    ['a literal constant', 'const x = scale * 2;', 'const scale = 3;'],
    ['a built-in made with new', "const x = new Intl.NumberFormat('en');", ''],
    ['an empty Map', 'const x = new Map();', ''],
    ['a known method with a callback', 'const x = [1, 2, 3].map((n) => n * 2);', ''],
    ['a built-in namespace', "const x = JSON.parse('{}');", ''],
  ])('%s', (_name, declaration, before) => {
    const code = output(declaration, before);
    expect(tracked(code)).toBe(false);
    // The statement stays a declaration, a `const` still a `const`, never assigned again.
    const declared = declaration.slice(0, declaration.indexOf('=') + 1);
    expect(code).toContain(declared);
    expect(code).not.toContain(`(${declared.slice('const '.length)}`);
  });

  it('follows its own function into another module', () => {
    const code = output('const [x, setX] = pair(1);', "import { pair } from './pair';", {
      './pair.ts': 'export function pair(n) { return [n, (v) => v]; }',
    });
    expect(tracked(code)).toBe(false);
  });
});

describe('a declaration that could see a change is still tracked', () => {
  it.each([
    ['a helper reading module state', 'const x = read();', 'let total = 0;\nexport function bump() { total++; }\nfunction read() { return total; }'],
    ['a callback reading module state', 'const x = [1].map(() => total);', 'let total = 0;\nexport function bump() { total++; }'],
    ['a parameter default reading module state', 'const x = read();', 'let total = 0;\nexport function bump() { total++; }\nfunction read(n = total) { return n; }'],
    ['a member of a module object', 'const x = config.size;', 'const config = { size: 1 };\nexport function grow() { config.size++; }'],
    ['a getter', 'const x = String({ get v() { return 1; } });', ''],
    ['a method of an object made here', 'const x = { get: () => 1 }.get();', ''],
    // Converting it calls its own `toString` (`core/resolve/conversions.ts`).
    ['an object converted by its own toString', 'const x = `${{ toString: () => String(total) }}`;', 'let total = 0;\nexport function bump() { total++; }'],
    ['a call into a package', 'const x = nanoid();', "import { nanoid } from 'nanoid';"],
    ['a reassigned module variable', 'const x = read();', 'let scale = 1;\nexport function set(n) { scale = n; }\nfunction read() { return scale; }'],
    ['taken apart from a value not made here', 'const [x] = rows();', 'function rows() { return list; }\nconst list = [1];'],
  ])('%s', (_name, declaration, before) => {
    expect(tracked(output(declaration, before))).toBe(true);
  });
});

let sequence = 0;
const mounted: HTMLElement[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) root.remove();
  clearCompiledApps();
});

async function mount(source: string) {
  const code = compileModules({ './App.tsx': source }, { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
  const directory = join(import.meta.dirname, '../../../tests/out/fixed-unit');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `case-${sequence++}.js`);
  writeFileSync(path, code);
  const module = await import(pathToFileURL(path).href);
  setScheduler((run) => run());
  const root = document.createElement('div');
  root.append(module.App('fixed', null));
  document.body.append(root);
  mounted.push(root);
  return { code, module, root };
}

describe('in the browser', () => {
  it('shows a fixed value and still updates what changes', async () => {
    const { code, root } = await mount(`
      function pair(n) { return [n, (v) => v * 10]; }
      export function App() {
        const [start, scale] = pair(4);
        let count = 0;
        return <button onClick={() => count++}>{scale(start) + count}</button>;
      }`);
    expect(tracked(code)).toBe(false);
    const button = root.querySelector('button')!;
    expect(button.textContent).toBe('40');
    button.click();
    button.click();
    expect(button.textContent).toBe('42');
  });

  it('runs a tracked declaration again when the state it reads through a helper changes', async () => {
    const { code, module, root } = await mount(`
      let total = 1;
      export function bump() { total++; }
      function read() { return total * 10; }
      export function App() {
        const x = read();
        return <p>{x}</p>;
      }`);
    expect(tracked(code)).toBe(true);
    expect(root.textContent).toBe('10');
    module.bump();
    expect(root.textContent).toBe('20');
  });
});
