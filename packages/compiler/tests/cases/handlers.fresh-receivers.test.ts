/**
 * A known edit of an array literal changes only that new array (`optimize/methods.ts`). Planned
 * as an edit of the names its elements read, `[...items].sort(f)` in a render reported `items`
 * as edited during that render, which marked the component again: with a value derived from
 * `items` read by the same render, it rendered without end. Found by `generator/sources.test.ts`
 * (seed 7, run 138).
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const show = (values: readonly (readonly [string, string])[]) => (root: HTMLElement, index: number) => {
  const [list, derived] = values[index]!;
  expect(root.querySelector('ul')!.textContent).toBe(list);
  expect(root.querySelector('p')!.textContent).toBe(derived);
};

behaves('fresh receiver: a render sorts a copy beside a value derived from the list', {
  source: `export function App() {
    let l0 = [7, 2, 6];
    let d0 = -1;
    if (l0.includes(l0.reduce((total, x) => total + x, 0))) d0 = 0;
    return <main>
      <ul>{[...l0].sort((x, y) => x - y).map((x, i) => <li key={i}>{x}</li>)}</ul>
      <p>{d0}</p>
      <button id="set" onClick={() => { d0 = l0.reduce((total, x) => total + x, 0); }}>set</button>
      <button id="add" onClick={() => { l0 = [...l0, 1]; }}>add</button>
    </main>;
  }`,
  steps: [{ click: '#set' }, { click: '#set' }, { click: '#add' }],
  check: show([['267', '-1'], ['267', '15'], ['267', '15'], ['1267', '15']]),
});

behaves('fresh receiver: the generated program that rendered without end, inside a group', {
  source: `import { Group } from '@auwla/data';
  export function App() {
    const s0 = { value: 0, items: [2, -2, 1] };
    let n0 = -3;
    let n2 = -2;
    let l0 = [7, 2, 6];
    let d0 = (-1);
    if (l0.includes(l0.reduce((total, x) => total + x, 0))) d0 = l0.reduce((total, x) => total + x, 0);
    return (
      <Group pending={() => <i>…</i>}>
        <main>
          <ul id="v0">{[...l0].sort((x, y) => x - y).map((x, i) => <li key={i}>{x * 2}</li>)}</ul>
          {!(d0 % 2 === 0) ? <b>{s0.value}</b> : <i>{7}</i>}
          <p>{d0}</p>
          <button id="a0" onClick={() => { d0 = (n2 + l0.reduce((total, x) => total + x, 0)); }}>a0</button>
          <button id="a1" onClick={() => { n0++; }}>a1</button>
        </main>
      </Group>
    );
  }`,
  steps: [{ click: '#a0' }, { click: '#a0' }],
  check: show([['41214', '-1'], ['41214', '13'], ['41214', '13']]),
});

behaves('fresh receiver: an array literal of objects is reversed, and an object in it is edited', {
  source: `export function App() {
    const items = [{ n: 1 }, { n: 2 }];
    return <main>
      <ul>{[items[0], items[1]].reverse().map((item) => <li key={item.n}>{item.n}</li>)}</ul>
      <p>{items[0].n}</p>
      <button id="bump" onClick={() => { items[0].n += 10; }}>bump</button>
    </main>;
  }`,
  steps: [{ click: '#bump' }],
  check: show([['21', '1'], ['211', '11']]),
});
