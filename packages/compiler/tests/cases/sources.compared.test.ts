/**
 * A comparison with what a request gives. `watch === null` means the answer, also in the places where a strict
 * comparison is compiled to a keyed or a routed read, which looks at the binding itself
 * (`src/optimize/keyed-comparisons.ts`, `requestReads`). Each case runs with an answer of `null` and one that is not.
 */
import { behaves } from '../harness/run';

const effect = `$effect(() => {
  if (watch === null) { log.push('none'); return; }
  log.push('now ' + watch.now);
});`;

const group = (shown: string) => `<Group pending={() => <i>wait</i>} error={() => <i>failed</i>}>${shown}</Group>`;

function compares(title: string, source: string, more: { click: string }[] = []): void {
  for (const [name, value] of [['null', null], ['an object', { now: 5 }]] as const) {
    behaves(`${title}, the answer is ${name}`, {
      source: `import { $fetch, Group } from '@auwla/data'; const log: string[] = []; ${source}`,
      steps: [{ respond: '/watch', value }, ...more],
    });
  }
}

const rooms = `function Rooms({ watch }: any) { ${effect} return <p>{watch === null ? 'no watch' : watch.now}</p>; }`;

compares('an effect that first checks for null', `export function App() {
  const watch: any = $fetch('/watch');
  ${effect}
  return <main><b>{log.join()}</b></main>;
}`);

compares('the same in a component given the request, which waits', `${rooms}
export function App() {
  const watch: any = $fetch('/watch');
  return <main>${group('<Rooms watch={watch} suspend />')}<b>{log.join()}</b></main>;
}`);

compares('the same in a component given the request, which does not wait', `${rooms}
export function App() {
  const watch: any = $fetch('/watch');
  return <main><Rooms watch={watch} /><b>{log.join()}</b></main>;
}`);

compares('an effect that goes on only when it is not null', `export function App() {
  const watch: any = $fetch('/watch');
  $effect(() => { if (watch !== null) { log.push('now ' + watch.now); } });
  return <main><b>{log.join()}</b></main>;
}`);

compares('an effect that compares it with state', `export function App() {
  const watch: any = $fetch('/watch');
  let told: any = 0;
  $effect(() => { if (told !== watch) { told = watch; log.push(String(watch === null)); } });
  return <main><b>{log.join()}</b><button onClick={() => { told = 7; }}>x</button></main>;
}`, [{ click: 'button' }]);

compares('the rows of a list', `const kinds = [null, 5];
export function App() {
  const watch: any = $fetch('/watch');
  return <main>${group(`<ul>{kinds.map((kind) => <li key={kind}>
    {watch === kind ? 'same' : watch === null ? 'null' : watch.now}
  </li>)}</ul>`)}</main>;
}`);

compares('a request of the module', `const watch: any = $fetch('/watch');
export function App() {
  ${effect}
  return <main>${group(`<p>{watch === null ? 'no' : watch.now}</p>`)}<b>{log.join()}</b></main>;
}`);

behaves('the row whose key a request gives is marked', {
  source: `import { $fetch, Group } from '@auwla/data';
    export function App() {
      const chosen: any = $fetch('/chosen');
      let rows = [{ id: 1 }, { id: 2 }];
      return <main>${group(`<ul>{rows.map((row) => <li key={row.id} class={chosen === row.id ? 'on' : ''}>{row.id}</li>)}</ul>`)}
        <button onClick={() => { rows = [...rows, { id: 3 }]; }}>x</button></main>;
    }`,
  steps: [{ respond: '/chosen', value: 2 }, { click: 'button' }],
});

behaves('the row whose key a prop gives, a request in one place and state in the other', {
  source: `import { $fetch, Group } from '@auwla/data';
    function Rows({ on }: any) {
      let rows = [{ id: 1 }, { id: 2 }];
      return <ul>{rows.map((row) => <li key={row.id} class={row.id === on ? 'on' : ''}>{row.id}</li>)}
        <button onClick={() => { rows = [...rows, { id: 3 }]; }}>x</button></ul>;
    }
    export function App() {
      let picked = 1;
      const chosen: any = $fetch('/chosen');
      return <main>${group('<Rows on={chosen} suspend />')}<Rows on={picked} /><a onClick={() => { picked = 2; }}>p</a></main>;
    }`,
  steps: [{ click: 'a' }, { respond: '/chosen', value: 2 }, { click: 'a' }, { click: 'button' }],
});
