/**
 * A list inside a small component, whose rows read the component's props. Such a component is compiled once
 * more as a plain row function, which reads its props without tracking (`src/core/emit/row-list.ts`), so
 * its lists may not skip a row on the word of the row's own item.
 */
import { behaves } from '../harness/run';

const steps = [{ click: 'button' }, { click: 'button' }, { click: 'button' }];
const kinds = `const kinds = ['a', 'b'];`;

behaves('list in a component: every row shows a number prop as it is now', {
  source: `${kinds}
    function Row({ n }: any) { return <ul>{kinds.map((kind) => <li key={kind}>{kind}{n}</li>)}</ul>; }
    export function App() {
      let n = 1;
      return <main><Row n={n} /><button onClick={() => { n++; }}>go</button></main>;
    }`,
  steps,
});

behaves('list in a component: the same through the props object', {
  source: `${kinds}
    function Row(props: any) { return <ul>{kinds.map((kind) => <li key={kind}>{kind}{props.n}</li>)}</ul>; }
    export function App() {
      let n = 1;
      return <main><Row n={n} /><button onClick={() => { n++; }}>go</button></main>;
    }`,
  steps,
});

behaves('list in a component: a prop that goes from null to an object and back', {
  source: `const kinds = ['a', 'guard', 'b'];
    function Row({ watch }: any) {
      return <ul>{kinds.map((kind) => <li key={kind}>
        {kind === 'guard' ? (watch === null ? 'Watch over me' : (watch.nextAt - watch.now) + ' left') : kind}
      </li>)}</ul>;
    }
    export function App() {
      let watch: any = null;
      return <main><Row watch={watch} />
        <button onClick={() => { watch = watch === null ? { now: 1, nextAt: 5 } : null; }}>go</button></main>;
    }`,
  steps,
});

behaves('list in a component: a constant of the row that reads the prop', {
  source: `${kinds}
    function Row({ watch }: any) {
      return <ul>{kinds.map((kind) => {
        const text = watch === null ? 'none' : watch.now + ' now';
        return <li key={kind}>{kind === 'a' ? text : kind}</li>;
      })}</ul>;
    }
    export function App() {
      let watch: any = null;
      return <main><Row watch={watch} />
        <button onClick={() => { watch = watch === null ? { now: 1 } : null; }}>go</button></main>;
    }`,
  steps,
});

behaves('list in a component: a prop edited in place', {
  source: `${kinds}
    function Row({ watch }: any) { return <ul>{kinds.map((kind) => <li key={kind}>{kind}{watch.now}</li>)}</ul>; }
    export function App() {
      const watch: any = { now: 1 };
      return <main><Row watch={watch} /><button onClick={() => { watch.now++; }}>go</button></main>;
    }`,
  steps,
});

behaves('list in a component: the component is itself a row', {
  source: `function Cells({ cells, on }: any) { return <tr>{cells.map((cell: any) => <td key={cell}>{cell}{on ? '*' : ''}</td>)}</tr>; }
    export function App() {
      let on = false;
      const rows = [{ id: 1, cells: ['a', 'b'] }, { id: 2, cells: ['c'] }];
      return <main><table><tbody>{rows.map((row) => <Cells key={row.id} cells={row.cells} on={on} />)}</tbody></table>
        <button onClick={() => { on = !on; }}>go</button></main>;
    }`,
  steps,
});

behaves('list in a component: its rows are components, given the prop', {
  source: `function Cell({ text, on }: any) { return <td>{text}{on ? '*' : ''}</td>; }
    function Cells({ cells, on }: any) { return <tr>{cells.map((cell: any) => <Cell key={cell} text={cell} on={on} />)}</tr>; }
    export function App() {
      let on = false;
      const rows = [{ id: 1, cells: ['a', 'b'] }, { id: 2, cells: ['c'] }];
      return <main><table><tbody>{rows.map((row) => <Cells key={row.id} cells={row.cells} on={on} />)}</tbody></table>
        <button onClick={() => { on = !on; }}>go</button></main>;
    }`,
  steps,
});

behaves('list in a component: the component is in a branch', {
  source: `${kinds}
    function Row({ n }: any) { return <ul>{kinds.map((kind) => <li key={kind}>{kind}{n}</li>)}</ul>; }
    export function App() {
      let n = 1;
      return <main>{n > 0 ? <Row n={n} /> : <i>none</i>}<button onClick={() => { n++; }}>go</button></main>;
    }`,
  steps,
});

behaves('list in a component: a list in a row of the list', {
  source: `${kinds} const parts = ['x', 'y'];
    function Row({ n }: any) {
      return <ul>{kinds.map((kind) => <li key={kind}>{parts.map((part) => <b key={part}>{kind}{part}{n}</b>)}</li>)}</ul>;
    }
    export function App() {
      let n = 1;
      return <main><Row n={n} /><button onClick={() => { n++; }}>go</button></main>;
    }`,
  steps,
});

behaves('list in a component: a handler of a row finds the prop as it is when the event comes', {
  source: `${kinds} let log = '';
    function Row({ n }: any) {
      return <ul>{kinds.map((kind) => <li key={kind}><i onClick={() => { log += kind + n; }}>{kind}</i></li>)}</ul>;
    }
    export function App() {
      let n = 1;
      return <main><Row n={n} /><p>{log}</p><button onClick={() => { n++; }}>go</button></main>;
    }`,
  steps: [...steps, { click: 'i' }],
});
