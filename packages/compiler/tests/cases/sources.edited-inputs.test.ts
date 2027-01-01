/**
 * A request follows what its address reads, also when an object it reads from is edited in place:
 * wiki/compiler/sources.md, "A declaration's own request".
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const HELPERS = `
  import { $fetch } from '@auwla/data';
  const load = (at) => $fetch('/rows/' + at);
  const loadFor = (filter) => $fetch('/rows/' + filter.page);
  class Filter { page = 1; next() { this.page++; } get at() { return this.page; } }`;

for (const [form, declared, read, edit] of [
  ['a field', 'let filter = { page: 1 };', "$fetch('/rows/' + filter.page)", 'filter.page++'],
  ['a field, given to a function', 'let filter = { page: 1 };', 'load(filter.page)', 'filter.page++'],
  ['an object, given to a function', 'let filter = { page: 1 };', 'loadFor(filter)', 'filter.page++'],
  ['a field further in', 'let view = { filter: { page: 1 } };', 'load(view.filter.page)', 'view.filter.page++'],
  ['a const object', 'const filter = { page: 1 };', 'load(filter.page)', 'filter.page = 2'],
  ['a list', 'let chosen = ["x"];', 'load(chosen.length)', 'chosen.push("y")'],
  ['a map', 'let chosen = new Map([["page", 1]]);', 'load(chosen.get("page"))', 'chosen.set("page", 2)'],
  ['a list, by a method', 'let chosen = [1];', "load(chosen.join('-'))", 'chosen[0] = 2'],
  ['a class', 'let filter = new Filter();', 'load(filter.page)', 'filter.next()'],
  ['a getter', 'let filter = new Filter();', 'load(filter.at)', 'filter.next()'],
  ['a text in a field', "let filter = { text: 'x' };", 'load(filter.text.length)', "filter.text += 'y'"],
] as const) {
  const name = declared.split(' ')[1]!;
  for (const [where, source] of [
    ['its own component', `${HELPERS}
      export function App() {
        ${declared}
        const rows = ${read};
        return <main><button onClick={() => { ${edit}; }} /><p>{rows.title}</p></main>;
      }`],
    ['a component it is given to', `${HELPERS}
      function Next({ ${name} }) { return <button onClick={() => { ${edit}; }} />; }
      export function App() {
        ${declared}
        const rows = ${read};
        return <main><Next ${name}={${name}} /><p>{rows.title}</p></main>;
      }`],
    ['a component it is given to with the request', `${HELPERS}
      function Rows({ ${name}, rows }) { return <div><button onClick={() => { ${edit}; }} /><p>{rows.title}</p></div>; }
      export function App() {
        ${declared}
        const rows = ${read};
        return <main><Rows ${name}={${name}} rows={rows} /></main>;
      }`],
    ['its own component, and asked for in the markup', `${HELPERS}
      export function App() {
        ${declared}
        return <main><button onClick={() => { ${edit}; }} /><p>{${read}.title}</p></main>;
      }`],
    ['its own component, and asked for in a row', `${HELPERS}
      export function App() {
        ${declared}
        return <main><button onClick={() => { ${edit}; }} />{['a'].map((key) => {
          const rows = ${read};
          return <p key={key}>{rows.title}</p>;
        })}</main>;
      }`],
    ['a list of them', `${HELPERS}
      export function App() {
        ${declared}
        const all = [${name}];
        return <main><button onClick={() => { ${edit}; }} />{all.map((${name}, at) => {
          const rows = ${read};
          return <p key={at}>{rows.title}</p>;
        })}</main>;
      }`],
    ['the component that gives it', `${HELPERS}
      function Rows({ ${name} }) { const rows = ${read}; return <p>{rows.title}</p>; }
      export function App() {
        ${declared}
        return <main><button onClick={() => { ${edit}; }} /><Rows ${name}={${name}} /></main>;
      }`],
    ['a module', `${HELPERS}
      ${declared}
      export function App() {
        const rows = ${read};
        return <main><button onClick={() => { ${edit}; }} /><p>{rows.title}</p></main>;
      }`],
  ] as const) {
    behaves(`a request that reads ${form}, edited in ${where}: asks at the new address`, {
      source,
      steps: [
        { respond: '/rows/1', value: { title: 'one' } },
        { click: 'button' },
        { respond: '/rows/2', value: { title: 'two' } },
      ],
      check(container, observation) {
        if (observation === 1) expect(container.textContent).toBe('one');
        if (observation === 3) expect(container.textContent).toBe('two');
      },
    });
  }
}
