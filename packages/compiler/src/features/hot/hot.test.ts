/**
 * Hot replacement: which modules accept their own update, the hot runtime's calls, and an edit
 * replacing a component in place while its parent keeps its state.
 */
import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resetScheduler, setScheduler, type MountedApplication } from '@auwla/runtime/testing';
import { parse, type Node } from 'yuku';
import { compileModules } from '../../pipeline';
import { readableCode, readsOf } from '../../core/emit/site-notes';

const ACCEPT = 'import.meta.hot.accept(';
const HOT_IMPORT = 'import * as __aw_hot from "@auwla/runtime/hot";';

function compileHot(modules: Record<string, string>, entries = ['./main.tsx']): Record<string, string> {
  return compileModules(modules, { entries, hot: true });
}

const MAIN = `import { mount } from '@auwla/runtime'; import { App } from './App'; mount(document.body, App);`;

it('a module exporting only components accepts its own update', () => {
  const output = compileHot({
    './main.tsx': MAIN,
    './App.tsx': `
      import { Card } from './Card';
      import Panel from './Panel';
      export type Props = { title: string };
      export function App() { return <main><Card /><Panel /></main>; }
    `,
    './Card.tsx': `export const Card = () => <p>card</p>;`,
    './Panel.tsx': `export default function Panel() { return <section>panel</section>; }`,
  });

  for (const path of ['./App.tsx', './Card.tsx', './Panel.tsx']) {
    expect(output[path]).toContain(HOT_IMPORT);
    expect(output[path]).toContain(ACCEPT);
  }
  // Keys are names, which an edit above the component does not move.
  expect(output['./Card.tsx']).toContain('"./Card.tsx#Card"');
});

it('notes the line each component starts on, for the devtools', () => {
  const output = compileHot({
    './main.tsx': MAIN,
    './App.tsx': `import { Card } from './Card';

export function App() {
  return <main><Card /></main>;
}
`,
    './Card.tsx': `export const Card = () => <p>card</p>;`,
  });
  expect(output['./App.tsx']).toContain('__aw_hot.componentSource("./App.tsx#App", 3);');
  expect(output['./Card.tsx']).toContain('__aw_hot.componentSource("./Card.tsx#Card", 1);');
  // After the hot runtime's import, before any definition.
  expect(output['./App.tsx']!.indexOf(HOT_IMPORT)).toBeLessThan(output['./App.tsx']!.indexOf('componentSource'));
  expect(output['./App.tsx']!.indexOf('componentSource')).toBeLessThan(output['./App.tsx']!.indexOf('defineComponent'));
});

it('notes what each site shows, for the devtools, only in a development build', () => {
  const source = `export function App() {
    let done = false;
    return <label class={done ? 'done' : ''}><input type="checkbox" checked={done} onClick={() => { done = !done; }} />{done ? 'Done' : 'Open'}<b>static</b></label>;
  }`;
  const hot = compileHot({ './main.tsx': MAIN, './App.tsx': source })['./App.tsx']!;
  expect(hot).toContain(`.noteSite(`);
  // Each with what it reads by name and what that is (state here), which the devtools list it
  // under; a listener reads none.
  expect(hot).toContain(`"attribute", "class", "done ? 'done' : ''", [["done", "state"]]`);
  expect(hot).toContain(`"property", "checked", "done", [["done", "state"]]`);
  expect(hot).toContain(`"event", "click", "() => { done = !done; }", [], ["done"]`);
  expect(hot).toContain(`"text", "", "done ? 'Done' : 'Open'", [["done", "state"]]`);
  const built = compileModules({ './main.tsx': MAIN, './App.tsx': source }, { entries: ['./main.tsx'] })['./App.tsx']!;
  expect(built).not.toContain('noteSite');
});

/** One expression, parsed as TSX. */
function parseExpression(code: string): Node {
  const { program } = parse(`(${code});`, { lang: 'tsx', sourceType: 'module' });
  return (program.body[0] as unknown as { expression: Node }).expression;
}

it('names what a site reads: the state and its properties, not what it calls or declares', () => {
  const read = (code: string) => readsOf(parseExpression(code));
  expect(read('`coun ${count}`')).toEqual(['count']);
  expect(read('form.pending ? "Adding…" : "Add"')).toEqual(['form.pending']);
  expect(read('Array.from(notes, (note) => <li onDoubleClick={() => deleteNote(note.id)}>{note.text}</li>)')).toEqual(['notes']);
  expect(read('items.filter((item) => item.done).length')).toEqual(['items']);
  expect(read('todo?.text ?? user.profile[key].name')).toEqual(['todo.text', 'user.profile', 'key']);
  expect(read('({ a, b: c }) => a + c + d')).toEqual(['d']);
  expect(read('(value as Item).name + Math.max(x, 1)')).toEqual(['value', 'x']);
});

it('leaves markup out of what a part reads, and the scoping attributes out of the code', () => {
  // The demo's App listed its whole \`<form …>\` and \`<button …>\` as reads (2026-12-06).
  const source = `export function App() {
    let count = 10;
    const button = <button onClick={() => count++}>{\`Increment \${count}\`}</button>;
    return <main>{button}<p>{\`coun \${count}\`}</p></main>;
  }`;
  const hot = compileHot({ './main.tsx': MAIN, './App.tsx': source })['./App.tsx']!;
  expect(hot).toContain('"text", "", "`Increment ${count}`", [["count", "state"]]');
  expect(hot).toContain('"text", "", "`coun ${count}`", [["count", "state"]]');
  expect(hot).not.toMatch(/noteSite\([^)]*"<button/);
  expect(readableCode('<p class="a" data-aw-s-1hami12-o6kzqc="">{x}</p>')).toBe('<p class="a">{x}</p>');
  expect(readableCode('(form.pending)')).toBe('form.pending');
  expect(readableCode('(a) + (b)')).toBe('(a) + (b)');
});

it('notes what each name read is: state, derived and what from, a data source and its call', () => {
  const source = `export function App(props) {
    let count = 1;
    const double = count * 2;
    const form = $forms(async () => count);
    return <main><p onClick={() => count++}>{double}</p><p>{props.title}</p><button disabled={form.pending}>"Add"</button></main>;
  }`;
  const hot = compileHot({ './main.tsx': MAIN, './App.tsx': source })['./App.tsx']!;
  expect(hot).toContain('[["double", "derived", "count"]]');
  expect(hot).toContain('[["props.title", "prop"]]');
  expect(hot).toContain('[["form.pending", "source", "$forms"]]');
});

it('notes the list that an item is of, and that an edit of the item is one of the list', () => {
  const source = `export function App() {
    const todos = [{ title: 'a', tags: ['x'] }];
    return <ul>{todos.map((todo) => <li key={todo.title} onClick={() => { todo.title = 'b'; }}>
      <b>{todo.title}</b>{todo.tags.map((todo) => <i key={todo}>{todo}</i>)}
    </li>)}</ul>;
  }`;
  const hot = compileHot({ './main.tsx': MAIN, './App.tsx': source })['./App.tsx']!;
  expect(hot).toContain('"todo.title", [["todo.title", "row", "todos"]]');
  expect(hot).toContain('"todo", [["todo", "row", "todo", "todos"]]');
  expect(hot).toContain('[], ["todo", "todos"], []');
  // Made once and edited in place: that is state to the person who wrote it.
  expect(hot).toContain('["todos", "state", 2, () => todos, []]');

  const written = `export function App() {
    let chosen = 1;
    const todos = [{ id: 1, title: 'a' }];
    return <ul>for (const todo of todos) {
      const isChosen = todo.id === chosen;
      <li key={todo.id} class={isChosen ? 'on' : ''} onClick=(() => { chosen = todo.id; })>todo.title</li>
    }</ul>;
  }`;
  const inMarkup = compileHot({ './main.tsx': MAIN, './App.auwla': written })['./App.auwla']!;
  expect(inMarkup).toContain('"todo.title", [["todo.title", "row", "todos"]]');
  expect(inMarkup).toContain('[["isChosen", "derived", "todo", "todos", "chosen"]]');
});

it('notes the imported functions a listener calls: a server function reached from a handler', () => {
  const source = `import { removeNote } from './server';
  export function App() {
    let id = 1;
    async function remove(note) { await removeNote(note); id++; }
    return <button onClick={() => remove(id)}>{id}</button>;
  }`;
  const hot = compileHot({ './main.tsx': MAIN, './App.tsx': source, './server.ts': 'export async function removeNote(id) {}' })['./App.tsx']!;
  expect(hot).toContain('"event", "click", "() => remove(id)", [], ["id"], ["removeNote"]');
});

it('tells the runtime which state changed, for recording, only in a development build', () => {
  const source = `export function App() {
    let count = 0;
    let items = [1];
    return <main><button onClick={() => { count++; items.push(count); }}>{count}</button><p>{items.length}</p></main>;
  }`;
  const hot = compileHot({ './main.tsx': MAIN, './App.tsx': source })['./App.tsx']!;
  expect(hot).toMatch(/\.noteWrite\(_id, "count"\), _countVersion\+\+/);
  expect(hot).toMatch(/\.noteWrite\(_id, "items"\), _itemsVersion\+\+/);
  const built = compileModules({ './main.tsx': MAIN, './App.tsx': source }, { entries: ['./main.tsx'] })['./App.tsx']!;
  expect(built).not.toContain('noteWrite');
});

it('notes input bindings and handlers inside an .auwla markup value', () => {
  const source = `export function App() {
    let text = '';
    function updateText(event: InputEvent) {
      text = (event.currentTarget as HTMLInputElement).value;
    }
    const form = <form>
      <input name="text" value={text} onInput=updateText />
      <button disabled={text === ''}>"Add"</button>
    </form>;
    return <main>form</main>;
  }`;
  const modules = { './main.tsx': MAIN, './App.auwla': source };
  const hot = compileHot(modules)['./App.auwla']!;

  expect(hot).toContain('"property", "value", "text", [["text", "state"]]');
  expect(hot).toContain('"event", "input", "updateText", []');
  expect(hot).toContain(`"attribute", "disabled", "text === ''", [["text", "state"]]`);

  const built = compileModules(modules, { entries: ['./main.tsx'] })['./App.auwla']!;
  expect(built).not.toContain('noteSite');
});

it('notes the lines of the file as it is written, and what a component holds', () => {
  // A list and a condition in markup make the text that the compiler reads longer than the file: the devtools said line
  // 40 of a component on line 12, and "Open in editor" went there.
  const lines = [
    'function First() {',
    '  let open = true;',
    '  return (',
    '    <ul>',
    '      if (open) {',
    '        for (const item of [1, 2]) {',
    '          <li>item</li>',
    '        }',
    '      } else {',
    '        <li>"closed"</li>',
    '      }',
    '      <li onClick=(() => { open = !open; })>"toggle"</li>',
    '    </ul>',
    '  );',
    '}',
    '',
    'export function App() {',
    '  let count = 1;',
    '  const double = count * 2;',
    '  return (',
    '    <main>',
    '      <First />',
    '      <button onClick=(() => { count++; })>"add"</button>',
    '      <p>double</p>',
    '    </main>',
    '  );',
    '}',
  ];
  const lineWith = (code: string) => lines.findIndex((line) => line.includes(code)) + 1;
  const modules = { './main.tsx': MAIN, './App.auwla': lines.join('\n') };
  const hot = compileHot(modules)['./App.auwla']!;

  expect(hot).toContain(`componentSource("./App.auwla#First", ${lineWith('function First')});`);
  expect(hot).toContain(`componentSource("./App.auwla#App", ${lineWith('function App')});`);
  expect(hot).toContain(`[["double", "derived", "count"]], [], [], "./App.auwla:${lineWith('<p>double')}");`);
  expect(hot).toContain(`[], ["count"], [], "./App.auwla:${lineWith('"add"')}");`);
  expect(hot).toContain(`noteStates(_id, [["count", "state", ${lineWith('let count')}, () => count, []], ["double", "derived", ${lineWith('const double')}, () => double, ["count"]]]);`);

  expect(compileModules(modules, { entries: ['./main.tsx'] })['./App.auwla']).not.toContain('noteStates');
  expect(compileModules(modules, { entries: ['./main.tsx'], hot: true, routedEnvironment: 'server' })['./App.auwla']).not.toContain('noteStates');
});

it('carries authored sites through a form using source values', () => {
  const source = `export function App() {
    let text = '';
    const form = $forms(async () => text);
    const attrs = { name: 'text' };
    function updateText(event: InputEvent) {
      text = (event.currentTarget as HTMLInputElement).value;
    }
    return <main>
      <form onSubmit={form.submit}>
        <input {...attrs} placeholder="Write a note" value={text} onInput=updateText />
        <button disabled={form.pending}>form.pending ? "Adding…" : "Add"</button>
      </form>
    </main>;
  }`;
  const modules = { './main.tsx': MAIN, './App.auwla': source };
  const hot = compileHot(modules)['./App.auwla']!;

  expect(hot).toContain('createSourceComponentValue("input"');
  expect(hot).toContain('.hostSiteNotes');
  // Each with what it reads by name; a listener reads none.
  expect(hot).toContain('["property", "value", "text", [["text", "state"]], [], [], "./App.auwla:10"]');
  // A listener notes the state its code writes: what can change the parts that read it.
  expect(hot).toContain('["event", "input", "updateText", [], ["text"], [], "./App.auwla:10"]');
  // The button is markup of its own, whose program notes the element it makes.
  expect(hot).toContain('"attribute", "disabled", "form.pending", [["form.pending", "source", "$forms"]]');
  expect(hot).not.toContain('["attribute", "placeholder"');

  const built = compileModules(modules, { entries: ['./main.tsx'] })['./App.auwla']!;
  expect(built).not.toContain('hostSiteNotes');
});

it('the entry, and a module exporting anything else, let the update reach their importers', () => {
  const output = compileHot({
    './main.tsx': MAIN,
    './App.tsx': `
      import { Mixed, label } from './Mixed';
      import { Forwarded } from './Forward';
      import { Starred } from './Star';
      export function App() { return <main><Mixed />{label}<Forwarded /><Starred /></main>; }
    `,
    './Mixed.tsx': `export function Mixed() { return <p>m</p>; } export const label = 'x';`,
    './Forward.tsx': `export { Mixed as Forwarded } from './Mixed'; export function Local() { return <i />; }`,
    './Star.tsx': `export * from './Starred'; export function Own() { return <b />; }`,
    './Starred.tsx': `export function Starred() { return <u />; }`,
    './plain.ts': `export const value = 1;`,
  });

  expect(output['./main.tsx']).not.toContain(ACCEPT);
  expect(output['./Mixed.tsx']).not.toContain(ACCEPT);
  expect(output['./Forward.tsx']).not.toContain(ACCEPT);
  expect(output['./Star.tsx']).not.toContain(ACCEPT);
  // It still defines components, so the hot runtime sees them defined.
  expect(output['./Mixed.tsx']).toContain(HOT_IMPORT);
});

it('stops a module\'s previous effects where its module scope is made, not in a shared function', () => {
  const output = compileHot({
    './main.tsx': MAIN,
    './App.tsx': `import { count, start } from './store'; export function App() { start(); return <p>{count}</p>; }`,
    './store.ts': `
      export let count = 0;
      $effect(() => { console.log(count); });
      export function start() { $effect(() => { count++; }); }
    `,
  });
  const store = output['./store.ts']!;

  expect(store.match(/moduleEvaluating\("\.\/store\.ts"\)/g)).toHaveLength(1);
  expect(store.indexOf('moduleEvaluating')).toBeLessThan(store.indexOf('createEffectScope'));
  expect(store).not.toContain(ACCEPT);
});

it('leaves the output alone without the option', () => {
  const output = compileModules({ './main.tsx': MAIN, './App.tsx': `export function App() { return <p />; }` }, {
    entries: ['./main.tsx'],
  });

  expect(output['./App.tsx']).not.toContain('runtime/hot');
});

const applications: MountedApplication[] = [];
let sequence = 0;

afterEach(() => {
  for (const app of applications.splice(0)) app.unmount();
  resetScheduler();
});

/** Writes one build's modules to their own folder, as a dev server serves each edit at a new URL. */
function writeBuild(output: Record<string, string>): string {
  const directory = join(import.meta.dirname, '../../../tests/out/hot', `build-${sequence++}`);
  mkdirSync(directory, { recursive: true });
  for (const [path, code] of Object.entries(output)) writeFileSync(join(directory, path), code);
  return directory;
}

it('an edited component replaces its live instances, and its parent keeps its state', async () => {
  const app = `
    import { mount } from '@auwla/runtime/testing';
    import { Label } from './Label';
    export function App() {
      let count = 0;
      return <main><button onClick={() => count++}>{count}</button><Label text="hi" /></main>;
    }
    export function start(host) { return mount(host, App); }
  `;
  const options = {
    entries: ['./App.tsx'], hot: true, runtimePath: '@auwla/runtime/testing',
  } as const;
  const first = compileModules({
    './App.tsx': app,
    './Label.tsx': `export function Label({ text }) { return <b>first {text}</b>; }`,
  }, options);
  expect(first['./Label.tsx']).toContain(ACCEPT);

  setScheduler((run) => run());
  const before = writeBuild(first);
  const module = await import(pathToFileURL(join(before, 'App.tsx')).href);
  const host = document.createElement('div');
  document.body.append(host);
  applications.push(module.start(host));
  host.querySelector('button')!.click();
  expect(host.textContent).toBe('1first hi');

  // The dev server evaluates the edited module again, then its boundary accepts it.
  const second = compileModules({
    './App.tsx': app,
    './Label.tsx': `export function Label({ text }) { return <b>second {text}</b>; }`,
  }, options);
  expect(second['./App.tsx']).toBe(first['./App.tsx']);
  const after = writeBuild({ './Label.tsx': second['./Label.tsx']! });
  await import(pathToFileURL(join(after, 'Label.tsx')).href);
  const hot = await import('@auwla/runtime/hot');
  hot.acceptComponents();

  expect(host.textContent).toBe('1second hi');
  host.querySelector('button')!.click();
  expect(host.textContent).toBe('2second hi');
  host.remove();
});

it('an edited component keeps the state that starts from a value written in its code', async () => {
  const main = `
    import { mount } from '@auwla/runtime/testing';
    import { Board } from './Board';
    export function start(host) { return mount(host, Board); }
  `;
  const counter = `export function Counter() {
    let count = 0;
    return <button data-child onClick={() => count++}>{count}</button>;
  }`;
  const board = ({ title = 'first', step = '1', items = '[]', item = '{item.name}' } = {}) => `
    import { Counter } from './Counter';
    function firstNote() { return 'fresh'; }
    export function Board() {
      let presses = 0;
      let step = ${step};
      const list: { name: string }[] = ${items};
      let note = firstNote();
      const total = presses * step;
      function press() { presses++; step = step + 1; list.push({ name: 'i' + presses }); note = 'changed'; }
      return <main><h1>${title}</h1><button data-own onClick={press}>{presses}/{step}/{total}/{note}</button>
        <ul>{list.map((item) => <li>${item}</li>)}</ul><Counter /></main>;
    }
  `;
  const options = { entries: ['./main.tsx'], hot: true, runtimePath: '@auwla/runtime/testing' } as const;
  const compile = (text: string) => compileModules({ './main.tsx': main, './Board.tsx': text, './Counter.tsx': counter }, options);

  setScheduler((run) => run());
  const first = compile(board());
  const module = await import(pathToFileURL(join(writeBuild(first), 'main.tsx')).href);
  const hot = await import('@auwla/runtime/hot');
  const host = document.createElement('div');
  document.body.append(host);
  applications.push(module.start(host));
  const press = (which: string) => host.querySelector<HTMLButtonElement>(`[data-${which}]`)!.click();
  const shown = () => ['h1', '[data-own]', 'ul', '[data-child]'].map((part) => host.querySelector(part)!.textContent!.trim());
  const edit = async (text: string) => {
    await import(pathToFileURL(join(writeBuild({ ...compile(text), './Counter.tsx': first['./Counter.tsx']! }), 'Board.tsx')).href);
    hot.acceptComponents();
  };
  press('own');
  press('own');
  press('child');
  expect(shown()).toEqual(['first', '2/3/6/changed', 'i1i2', '1']);

  // Its own state, what it derives from it, and the state of what it mounts. `note` started from
  // a call, which the edit may have changed, so it starts over.
  await edit(board({ title: 'second' }));
  expect(shown()).toEqual(['second', '2/3/6/fresh', 'i1i2', '1']);
  press('own');
  press('child');
  expect(shown()).toEqual(['second', '3/4/12/changed', 'i1i2i3', '2']);

  // A state whose first value was edited starts from the new one.
  await edit(board({ title: 'second', step: '10' }));
  expect(shown()).toEqual(['second', '3/10/30/fresh', 'i1i2i3', '2']);

  // Code that can't take the state it held starts over, instead of failing until a reload.
  await edit(board({ title: 'third', step: '10', item: '{item.size.toFixed()}' }));
  expect(shown()).toEqual(['third', '0/10/0/fresh', '', '0']);

  // An edit that throws whatever it starts from leaves the state for the one that corrects it.
  press('child');
  press('child');
  await expect(edit(board({ title: '{missing}', step: '10' }))).rejects.toThrow('missing');
  await edit(board({ title: 'fourth', step: '10' }));
  expect(shown()).toEqual(['fourth', '0/10/0/fresh', '', '2']);
  host.remove();
});

it('keeps no state in a build for the server or for production', () => {
  const modules = { './main.tsx': MAIN, './App.tsx': 'export function App() { let count = 0; return <button onClick={() => count++}>{count}</button>; }' };
  expect(compileHot(modules)['./App.tsx']).toContain('keepState(_id, "./App.tsx#App count = 0", 0, () => count)');
  expect(compileModules(modules, { entries: ['./main.tsx'] })['./App.tsx']).not.toContain('keepState');
  expect(compileModules(modules, { entries: ['./main.tsx'], hot: true, routedEnvironment: 'server' })['./App.tsx']).not.toContain('keepState');
});

it('a component with nothing to update is forgotten once it leaves, before and after an edit', async () => {
  // `Logo` registers no entity (`core/emit/dom.ts`, `inert`); the hot runtime still forgets each
  // instance as it leaves (`runtime/src/hot.ts`, `ensureDisposable`). Reviews 2026-12-04: its
  // records kept the nodes, on mount, after an edit and after a failed edit.
  const app = `
    import { mount } from '@auwla/runtime/testing';
    import { Logo } from './Logo';
    export function App() {
      let shown = true;
      return <main><button onClick={() => { shown = !shown; }}>toggle</button>{shown && <Logo />}</main>;
    }
    export function start(host) { return mount(host, App); }
  `;
  const options = { entries: ['./App.tsx'], hot: true, runtimePath: '@auwla/runtime/testing' } as const;
  const logo = (path: string) => `export function Logo() { return <svg viewBox="0 0 2 2"><path d="${path}" /></svg>; }`;
  const output = compileModules({ './App.tsx': app, './Logo.tsx': logo('M0 0h2') }, options);
  expect(output['./Logo.tsx']).not.toContain('registerEntity');

  setScheduler((run) => run());
  const module = await import(pathToFileURL(join(writeBuild(output), 'App.tsx')).href);
  const hot = await import('@auwla/runtime/hot');
  const host = document.createElement('div');
  document.body.append(host);
  applications.push(module.start(host));
  const toggle = () => host.querySelector('button')!.click();
  /** The instances under the app whose records the hot runtime holds: `Logo`'s, while shown. */
  const held = () => hot.heldInstances().filter((id) => id.startsWith('./App.tsx#App/'));
  expect(held()).toHaveLength(1);
  toggle();
  expect(held()).toHaveLength(0);
  toggle();

  // An edit replaces it in place; hidden after the edit, its new record goes too.
  const edited = compileModules({ './App.tsx': app, './Logo.tsx': logo('M0 0h1') }, options);
  await import(pathToFileURL(join(writeBuild({ './Logo.tsx': edited['./Logo.tsx']! }), 'Logo.tsx')).href);
  hot.acceptComponents();
  expect(host.querySelector('path')!.getAttribute('d')).toBe('M0 0h1');
  expect(held()).toHaveLength(1);
  toggle();
  expect(held()).toHaveLength(0);
  toggle();

  // A failed edit keeps the last good DOM; hidden after it, the record saved again goes too.
  const broken = compileModules({
    './App.tsx': app, './Logo.tsx': `export function Logo() { throw new Error('broken edit'); }`,
  }, options);
  await import(pathToFileURL(join(writeBuild({ './Logo.tsx': broken['./Logo.tsx']! }), 'Logo.tsx')).href);
  expect(() => hot.acceptComponents()).toThrow('broken edit');
  expect(host.querySelector('path')!.getAttribute('d')).toBe('M0 0h1');
  expect(held()).toHaveLength(1);
  toggle();
  expect(held()).toHaveLength(0);
  host.remove();
});
