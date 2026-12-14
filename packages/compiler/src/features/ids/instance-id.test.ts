/**
 * `$id()` (`instance-id.ts`): an id for one use of a component, and the mistakes that are compile
 * errors. Ids written as text are never renamed.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import { compileModules } from '../../pipeline';

let sequence = 0;
const mounted: HTMLElement[] = [];

afterEach(() => {
  for (const root of mounted.splice(0)) root.remove();
});

function compile(source: string): string {
  return compileModules({ './App.tsx': source }, { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
}

async function render(source: string): Promise<HTMLElement> {
  const directory = join(import.meta.dirname, '../../../tests/out/instance-id');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `case-${sequence++}.js`);
  writeFileSync(path, compile(source));
  const module = await import(pathToFileURL(path).href);
  setScheduler((run) => run());
  const root = document.createElement('div');
  root.append(module.App('ids', null));
  document.body.append(root);
  mounted.push(root);
  return root;
}

function failure(source: string): string {
  try {
    compile(source);
  } catch (error) {
    return String((error as Error).message);
  }
  throw new Error('expected a compile error');
}

const FIELD = `
  function Field(props) {
    const input = $id();
    const hint = $id();
    return <p>
      <label for={input}>{props.label}</label>
      <input id={input} aria-describedby={hint} />
      <small id={hint}>Hint</small>
    </p>;
  }
`;

describe('$id()', () => {
  it('gives each use of a component its own ids, and each call another one', async () => {
    const root = await render(`${FIELD}
      export function App() { return <main><Field label="Billing" /><Field label="Shipping" /></main>; }
    `);
    const fields = [...root.querySelectorAll('p')].map((field) => ({
      label: field.querySelector('label')!.htmlFor,
      input: field.querySelector('input')!,
      hint: field.querySelector('small')!.id,
    }));
    for (const field of fields) {
      expect(field.label).toBe(field.input.id);
      expect(field.input.getAttribute('aria-describedby')).toBe(field.hint);
      expect(field.input.id).toMatch(/^aw[0-9a-z]+$/);
      expect(field.hint).not.toBe(field.input.id);
      expect(document.getElementById(field.label)).toBe(field.input);
    }
    expect(fields[0]!.input.id).not.toBe(fields[1]!.input.id);
  });

  it('gives each row component its own ids', async () => {
    const root = await render(`${FIELD}
      export function App() {
        const people = ['Ada', 'Grace'];
        return <main>{people.map((name) => <Field key={name} label={name} />)}</main>;
      }
    `);
    const inputs = [...root.querySelectorAll('input')].map((input) => input.id);
    expect(new Set(inputs).size).toBe(2);
    expect([...root.querySelectorAll('label')].map((label) => label.htmlFor)).toEqual(inputs);
  });

  it('is a constant: setting the id is no update work', () => {
    const code = compile(`${FIELD} export function App() { return <Field label="x" />; }`);
    expect(code).toContain('instanceId(');
    expect(code).not.toContain('$id');
    // Nothing tracks the id: the only computation in Field is for `props.label`.
    const field = code.slice(code.indexOf('function Field'), code.indexOf('export function App'));
    expect(field.match(/create(?:Site)?Computation/g) ?? []).toHaveLength(1);
  });

  it('leaves ids written as text as written', async () => {
    const root = await render(`
      function Field() { return <p><label for="email">Email</label><input id="email" /></p>; }
      export function App() { return <main><Field /></main>; }
    `);
    expect(root.querySelector('input')!.id).toBe('email');
    expect(root.querySelector('label')!.htmlFor).toBe('email');
  });

  it('is an ordinary function in a module with its own $id', () => {
    const code = compile(`
      function $id() { return 'mine'; }
      export function App() { const id = $id(); return <p id={id} />; }
    `);
    expect(code).not.toContain('instanceId(');
  });

  describe('mistakes', () => {
    it('refuses $id used as a value', () => {
      const message = failure('export function App() { const make = $id; return <p id={make()} />; }');
      expect(message).toStartWith('auwla: `$id` is used here as a value instead of being called (./App.tsx:1:38)');
      expect(message).toContain('Fix: Call it where the id is declared, in the component\'s body.');
      expect(message).toContain('[AW-I001]');
    });

    it('refuses arguments', () => {
      const message = failure('export function App() { const id = $id("email"); return <p id={id} />; }');
      expect(message).toStartWith('auwla: `$id()` is given an argument (./App.tsx:1:36)');
      expect(message).toContain('Fix: Remove the argument. For several ids, call `$id()` once for each.');
    });

    it('refuses a call inside an expression', () => {
      const message = failure('export function App() { return <p id={$id()} />; }');
      expect(message).toStartWith('auwla: `$id()` is called inside an expression (./App.tsx:1:39)');
      expect(message).toContain('Fix: Declare it as a constant of its own, then use the constant in the markup.');
    });

    it('refuses a call at the top of a module', () => {
      const message = failure('const id = $id(); export function App() { return <p id={id} />; }');
      expect(message).toStartWith('auwla: `$id()` is called at the top of the module (./App.tsx:1:12)');
      expect(message).toContain('Why: It gives an id for one use of a component, and at the top of the module no component is being used yet.');
    });

    it('refuses a call in a function inside the component', () => {
      const message = failure(`export function App() {
        const items = ['a'];
        return <ul>{items.map((item) => { const id = $id(); return <li id={id}>{item}</li>; })}</ul>;
      }`);
      expect(message).toStartWith('auwla: `$id()` is called inside a function that isn\'t a component (an event handler, a `.map` callback or a helper)');
      expect(message).toContain('Fix: Call it directly in the component\'s body. A list row that needs its own ids is written as a component.');
    });
  });
});
