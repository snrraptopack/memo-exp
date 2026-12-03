/**
 * Stored markup of one shape shares its program (`program-shapes.ts`): one factory per shape in a
 * module, and the same DOM either way. `render-value.test.ts` and the case files compare stored
 * markup with the reference.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../../tests/harness/compilers';
import { compileModules } from '../../pipeline';

const compile = (source: string, runtimePath?: string) =>
  compileModules({ './App.tsx': source }, runtimePath === undefined ? {} : { runtimePath })['./App.tsx']!;

const factories = (code: string) => code.match(/function _renderProgramOf\d*\(/g) ?? [];

describe('stored markup of one shape', () => {
  it('shares one factory, and each program calls it with its template', () => {
    const code = compile(`
      const name = (text) => <b>{text}</b>;
      const other = (text) => <i>{text}</i>;
      const alone = (text) => <p title={text} />;
      export function App() { return <main>{name('a')}{other('b')}{alone('c')}</main>; }`);
    expect(factories(code)).toHaveLength(1);
    expect(code.match(/const _renderProgram\d* = _renderProgramOf\(_template\d*\);/g)).toHaveLength(2);
    // A shape no other program has keeps its object.
    expect(code).toMatch(/const _renderProgram\d* = \{ mount\(/);
    // The calls read the templates, so they follow them.
    expect(code.indexOf('_renderProgramOf(_template')).toBeGreaterThan(code.lastIndexOf('createTemplateCache'));
  });

  it('keeps programs apart that run different code', () => {
    const code = compile(`
      const a = (f) => <button onClick={f}>a</button>;
      const b = (f) => <button onInput={f}>b</button>;
      export function App() { return <main>{a(() => {})}{b(() => {})}</main>; }`);
    expect(factories(code)).toHaveLength(0);
  });
});

let sequence = 0;
const mounted: HTMLElement[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) root.remove();
  clearCompiledApps();
});

describe('in the browser', () => {
  it('mounts and updates each program of a shared shape with its own template and values', async () => {
    const code = compile(`
      const label = (text) => <b class="label">{text}</b>;
      const note = (text) => <i class="note">{text}</i>;
      export function App() {
        let count = 0;
        return <main><button onClick={() => count++}>more</button>{label('n' + count)}{note('m' + count)}</main>;
      }`, '@auwla/runtime/testing');
    expect(factories(code)).toHaveLength(1);
    const directory = join(import.meta.dirname, '../../../tests/out/program-shapes');
    mkdirSync(directory, { recursive: true });
    const path = join(directory, `case-${sequence++}.js`);
    writeFileSync(path, code);
    const module = await import(pathToFileURL(path).href);
    setScheduler((run) => run());
    const root = document.createElement('div');
    root.append(module.App('shapes', null));
    document.body.append(root);
    mounted.push(root);

    expect(root.querySelector('b.label')!.textContent).toBe('n0');
    expect(root.querySelector('i.note')!.textContent).toBe('m0');
    root.querySelector('button')!.click();
    expect(root.querySelector('b')!.textContent).toBe('n1');
    expect(root.querySelector('i')!.textContent).toBe('m1');
  });
});
