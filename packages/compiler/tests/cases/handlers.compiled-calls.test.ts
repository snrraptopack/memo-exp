/**
 * Calls of compiled functions (`wiki/compiler/handlers.md`). The callee reports what it edits
 * through its parameters, and the caller takes no snapshot. Each case edits through a
 * parameter, in a different way, and checks that the page shows it.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const show = (values: string[]) => (root: HTMLElement, index: number) => {
  expect(root.querySelector('p')!.textContent).toBe(values[index]!);
};

behaves('compiled call: a helper storing through its parameter updates the state it was given', {
  source: `function toggle(todo) { todo.done = !todo.done; }
  export function App() {
    const todos = [{ done: false }, { done: false }];
    const count = todos.filter((todo) => todo.done).length;
    return <main><p>{todos.map((todo) => todo.done ? 'x' : '-').join('')}:{count}</p>
      <button onClick={() => toggle(todos[1])}>toggle</button></main>;
  }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: show(['--:0', '-x:1', '--:0']),
});

behaves('compiled call: a helper editing an array parameter with a known method', {
  source: `function add(list, value) { list.push(value); return list.length; }
  export function App() {
    const items = [1];
    let size = 0;
    return <main><p>{items.join(',')}:{size}</p>
      <button onClick={() => size = add(items, items.length + 1)}>add</button></main>;
  }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: show(['1:0', '1,2:2', '1,2,3:3']),
});

behaves('compiled call: a class setter publishes each field replacement through its receiver', {
  source: `import { store } from './store';
  export function App() {
    const current = store.state;
    return <main><p>{current}</p><button onClick={() => store.set(current + 1)}>set</button></main>;
  }`,
  modules: {
    './store.ts': 'class Store { state = 0; set(next) { this.state = next; } } export const store = new Store();',
  },
  steps: [{ click: 'button' }, { click: 'button' }],
  check: show(['0', '1', '2']),
});

behaves('compiled call: an alias sees edits below a replaced store field', {
  source: `import { store } from './store';
  export function App() {
    const shared = { n: 1 };
    const current = store.state;
    return <main><p>{current?.n}:{shared.n}</p>
      <button id="set" onClick={() => store.set(shared)}>set</button>
      <button id="edit" onClick={() => shared.n++}>edit</button>
    </main>;
  }`,
  modules: {
    './store.ts': 'class Store { state = null; set(next) { this.state = next; } } export const store = new Store();',
  },
  steps: [{ click: '#set' }, { click: '#edit' }, { click: '#edit' }],
  check: show([':1', '1:1', '2:2', '3:3']),
});

behaves('compiled call: a helper handing its parameter to unknown code', {
  source: `const unknown = { edit(value) { value.label = 'edited'; } };
  function pass(row) { unknown.edit(row); }
  export function App() {
    const rows = [{ label: 'a' }];
    return <main><p>{rows[0].label}</p><button onClick={() => pass(rows[0])}>edit</button></main>;
  }`,
  steps: [{ click: 'button' }],
  check: show(['a', 'edited']),
});

behaves('compiled call: a helper editing items in a callback it gives a known method', {
  source: `function finishAll(list) { list.forEach((item) => { item.done = true; }); }
  export function App() {
    const items = [{ done: false }, { done: false }];
    return <main><p>{items.filter((item) => item.done).length}</p>
      <button onClick={() => finishAll(items)}>finish</button></main>;
  }`,
  steps: [{ click: 'button' }],
  check: show(['0', '2']),
});

behaves('compiled call: a helper calling a helper with its parameter', {
  source: `function rename(item, name) { item.name = name; }
  function renameFirst(list) { rename(list[0], list[0].name + '!'); }
  export function App() {
    const list = [{ name: 'a' }];
    return <main><p>{list[0].name}</p><button onClick={() => renameFirst(list)}>rename</button></main>;
  }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: show(['a', 'a!', 'a!!']),
});

behaves('compiled call: a destructured parameter', {
  source: `function bump({ counter }) { counter.n++; }
  export function App() {
    const state = { counter: { n: 0 } };
    return <main><p>{state.counter.n}</p><button onClick={() => bump(state)}>bump</button></main>;
  }`,
  steps: [{ click: 'button' }],
  check: show(['0', '1']),
});

behaves('compiled call: a child edits a prop through a helper, and the parent shows it', {
  source: `function complete(task) { task.done = true; }
  function Row(props) {
    return <li><button onClick={() => complete(props.task)}>{props.task.title}</button></li>;
  }
  export function App() {
    const tasks = [{ title: 'a', done: false }];
    return <main><p>{tasks.filter((task) => task.done).length}</p>
      <ul>{tasks.map((task) => <Row key={task.title} task={task} />)}</ul></main>;
  }`,
  steps: [{ click: 'li button' }],
  check: show(['0', '1']),
});

behaves('compiled call: an edit before a throw the handler catches still shows', {
  source: `function risky(item) { item.n = item.n + 1; throw new Error('late'); }
  export function App() {
    const item = { n: 0 };
    let failed = 0;
    return <main><p>{item.n}:{failed}</p>
      <button onClick={() => { try { risky(item); } catch { failed++; } }}>go</button></main>;
  }`,
  steps: [{ click: 'button' }],
  check: show(['0:0', '1:1']),
});

behaves('compiled call: a helper from another module', {
  source: `import { mark } from './edits';
  export function App() {
    const entry = { seen: 0 };
    return <main><p>{entry.seen}</p><button onClick={() => mark(entry)}>mark</button></main>;
  }`,
  modules: {
    './edits.ts': `export function mark(entry) { entry.seen += 1; }`,
  },
  steps: [{ click: 'button' }, { click: 'button' }],
  check: show(['0', '1', '2']),
});

behaves('compiled call: a known method\'s inline callback hands its item to unknown code', {
  source: `const unknown = { touch(row) { row.n += 1; } };
  export function App() {
    const rows = [{ n: 0 }, { n: 5 }];
    const total = rows.reduce((sum, row) => sum + row.n, 0);
    return <main><p>{rows.map((row) => row.n).join(',')}:{total}</p>
      <button onClick={() => rows.forEach((row) => unknown.touch(row))}>touch</button></main>;
  }`,
  steps: [{ click: 'button' }],
  check: show(['0,5:5', '1,6:7']),
});

behaves('compiled call: a function used as a listener and also called by the program', {
  source: `function mark(target) { target.marked = (target.marked ?? 0) + 1; }
  export function App() {
    const item = { marked: 0 };
    return <main><p>{item.marked}</p>
      <button id="direct" onClick={() => mark(item)}>direct</button>
      <button id="listener" onClick={mark}>listener</button></main>;
  }`,
  steps: [{ click: '#direct' }, { click: '#listener' }],
  check: show(['0', '1', '1']),
});

behaves('compiled call: a helper that edits nothing leaves derived values alone', {
  source: `function count(list) { return list.filter((item) => item.on).length; }
  export function App() {
    const items = [{ on: true }, { on: false }];
    const copy = items.slice();
    let other = 0;
    return <main><p>{count(items)}:{copy.length}:{other}</p>
      <button id="push" onClick={() => copy.push({ on: true })}>push</button>
      <button id="count" onClick={() => { count(items); other++; }}>count</button></main>;
  }`,
  steps: [{ click: '#push' }, { click: '#count' }],
  check: show(['1:2:0', '1:3:0', '1:3:1']),
});
