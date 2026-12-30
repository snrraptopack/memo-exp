/**
 * Who asks for a request, and when it is asked for again: wiki/compiler/sources.md, "Requests made where they are used" and
 * "A request that needs another one". `features/sources/asked.dom.test.ts` counts what goes over the network.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const HELPERS = `
  import { $fetch, $track, Group } from '@auwla/data';
  const load = (id) => $fetch('/user/' + id);
  const nameOf = (user) => user.name;`;

for (const [form, declared, shown] of [
  ['read in place', '', '{$fetch("/user/1").name}'],
  ['made by a function', '', '{load(1).name}'],
  ['given to a function', '', '{nameOf($fetch("/user/1"))}'],
  ['read for another value', 'const name = $fetch("/user/1").name;', '{name}'],
  ['read by a function for another value', 'const name = nameOf(load(1));', '{name}'],
  ['named in a row', 'const ids = [1];', '{ids.map((id) => { const user = $fetch("/user/" + id); return <b key={id}>{user.name}</b>; })}'],
] as const) {
  const source = `${HELPERS}
    function User({ count }) {
      ${declared}
      return <Group pending={() => <i>loading</i>} error={() => <i>failed</i>}><p>${shown}, {count}</p></Group>;
    }
    export function App() {
      let count = 0;
      return <main><button onClick={() => count++} /><User count={count} /></main>;
    }`;

  behaves(`requests made where they are used: one ${form} is there for every later evaluation`, {
    source,
    steps: [{ respond: '/user/1', value: { name: 'Ada' } }, { click: 'button' }],
    check(container, observation) {
      expect(container.textContent).toBe(['loading, 0', 'Ada, 0', 'Ada, 1'][observation]!);
    },
  });

  behaves(`requests made where they are used: one ${form} that failed stays failed`, {
    source,
    steps: [{ rejectRequest: '/user/1', message: 'no' }, { click: 'button' }],
    check(container, observation) {
      expect(container.textContent).toBe(['loading, 0', 'failed, 0', 'failed, 1'][observation]!);
    },
  });
}

for (const [form, pair] of [
  ['its address read by name', 'const me = $fetch("/me"); const user = $fetch("/user/" + me.id);'],
  ['read by the function that makes it', 'const me = $fetch("/me"); const mine = () => load(me.id); const user = mine();'],
  ['its address read by a function', 'const me = $fetch("/me"); const who = () => me; const user = load(who().id);'],
] as const) {
  for (const [where, module, inside] of [['in a module', pair, ''], ['in a component', '', pair]] as const) {
    behaves(`a request that needs another one ${where}, ${form}: waits for it, follows it, and fails with it`, {
      source: `${HELPERS}
        ${module}
        export function App() {
          ${inside}
          let count = 0;
          return <main>
            <button id="again" onClick={() => { $track(me).refresh(); }} />
            <button id="edit" onClick={() => { me.id = 9; }} />
            <button id="count" onClick={() => count++}>{count}</button>
            <Group pending={() => <i>loading</i>} error={() => <i>failed</i>}><p>{user.name}</p></Group>
          </main>;
        }`,
      steps: [
        { rejectRequest: '/me', message: 'no' },
        { click: '#again' },
        { respond: '/me', value: { id: 7 } },
        { respond: '/user/7', value: { name: 'Ada' } },
        // Another answer leads to another address, and the same one to the same user.
        { click: '#again' },
        { respond: '/me', value: { id: 8 } },
        { respond: '/user/8', value: { name: 'Bo' } },
        { click: '#edit' },
        { respond: '/user/9', value: { name: 'Cy' } },
        { click: '#again' },
        { rejectRequest: '/me', message: 'no' },
        { click: '#count' },
        // Asked for again, the first one has its last answer in the meantime, and so has the second.
        { click: '#again' },
        { respond: '/me', value: { id: 9 } },
      ],
      check(container, observation) {
        expect(container.textContent).toBe([
          '0loading', '0failed', '0loading', '0loading', '0Ada',
          '0Ada', '0Ada', '0Bo',
          '0Bo', '0Cy',
          '0Cy', '0failed', '1failed', '1Cy', '1Cy',
        ][observation]!);
      },
    });
  }
}
