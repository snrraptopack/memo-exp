import { describe, expect, it } from 'bun:test';
import { parse } from 'yuku';
import { parseModule } from '../parse';
import { resolve } from '../resolve';
import { verifyEmittedBindings } from './verify';

function authoredModule(path: string, source: string) {
  return resolve([parseModule(path, source)], {}).modules[0]!.module;
}

describe('verifyEmittedBindings', () => {
  it('flags an unbound compiler-generated identifier and names the module', () => {
    const authored = authoredModule('./helper.ts', 'export function run() { return 1; }');
    const emitted = parse('export function run() { return _MD.mutationTarget(this, "x", () => {}).value; }', {
      lang: 'js',
      sourceType: 'module',
    });

    expect(() => verifyEmittedBindings(emitted.program, authored, './helper.ts'))
      .toThrow('emitted code references undefined identifier `_MD` (./helper.ts)');
  });

  it('flags a block-scoped reader referenced outside its declaring block', () => {
    const authored = authoredModule('./App.tsx', 'export function App() { if (ok) { const verb = 1; return verb; } }');
    const emitted = parse(`
      export function App() {
        const probe = () => _read_verb();
        if (ok) {
          function _read_verb() { return 1; }
          return _read_verb();
        }
        return probe();
      }
    `, { lang: 'js', sourceType: 'module' });

    expect(() => verifyEmittedBindings(emitted.program, authored, './App.tsx'))
      .toThrow('emitted code references undefined identifier `_read_verb` (./App.tsx)');
  });

  it('allows authored globals and properly declared generated bindings', () => {
    const authored = authoredModule('./App.tsx', 'export function App() { return customGlobal + window.title; }');
    const emitted = parse(`
      import * as _MD from "@auwla/runtime";
      export function App() {
        const _v = _MD.trackRead(() => 0, customGlobal + window.title, {});
        return _v;
      }
    `, { lang: 'js', sourceType: 'module' });

    expect(() => verifyEmittedBindings(emitted.program, authored, './App.tsx')).not.toThrow();
  });
});
