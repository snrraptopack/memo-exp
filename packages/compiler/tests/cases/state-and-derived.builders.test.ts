/**
 * A body statement that hands a value to the program's own function may build that value
 * (`wiki/compiler/state-and-derived.md`). Whether it did is read from the edit clock where only
 * compiled code can edit anything in the statement (`optimize/methods.ts`, `onlyReportedEdits`),
 * and from a snapshot elsewhere. Each case is a different way for the edit to happen. The
 * reference decides what is shown: a list the statement builds is made again with it, and one
 * that is state keeps what it was given.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const shown = (values: readonly string[]) => (container: HTMLElement, observation: number): void => {
  if (observation < values.length) expect(container.querySelector('p')?.textContent).toBe(values[observation]!);
};

/** `statement` runs in the body, after `list` and before the text is made from both. */
function building(name: string, helpers: string, statement: string, first: string, kinds = ['state', 'derived']) {
  for (const kind of kinds) {
    behaves(`builders: ${name}, a ${kind} list`, {
      source: `
        ${helpers}
        export function App() {
          let count = 1;
          let base = 1;
          const list = [{ n: ${kind === 'state' ? '0' : 'base * 0'} }];
          ${statement}
          const text = list.map((entry) => entry.n).join(',');
          return <main>
            <p>{text}|{String(size)}</p>
            <button id="go" onClick={() => { count++; }}>go</button>
            <button id="base" onClick={() => { base++; }}>base</button>
          </main>;
        }
      `,
      steps: [{ click: '#go' }, { click: '#base' }, { click: '#go' }],
      check: shown([first]),
    });
  }
}

building('a function that edits an object in the list',
  'function mark(list, n) { list[0].n = n; return n; }',
  'const size = mark(list, count);', '1|1');

building('a function that edits nothing',
  'function sum(list, n) { return list.reduce((total, entry) => total + entry.n, n); }',
  'const size = sum(list, count);', '0|1');

building('a function that hands a copy on to one that edits its objects', `
  function inner(entries, n) { for (const entry of entries) entry.n = n; }
  function outer(list, n) { inner(list.slice(), n); return list.length; }
`, 'const size = outer(list, count);', '1|1');

building('a copy handed over, whose objects are edited',
  'function outer(entries, n) { entries.forEach((entry) => { entry.n = n * 10; }); return entries.length; }',
  'const size = outer([...list, ...list], count);', '10|2');

building('a function that calls the callback it is given',
  'function twice(run) { run(); run(); return 2; }',
  'const size = twice(() => { list[0].n = count; });', '1|2');

building('a callback that hands the list on', `
  function twice(run) { run(); run(); return 2; }
  function mark(list, n) { list[0].n = n; }
`, 'const size = twice(() => mark(list, count));', '1|2');

building('a function that edits through a host method',
  'function put(list, n) { Reflect.set(list[0], "n", n); return n; }',
  'const size = put(list, count);', '1|1');

building('a function that catches a failure after an edit', `
  function fail(list, n) { list[0].n = n; throw new Error('no'); }
  function attempt(list, n) { try { fail(list, n); } catch { return -1; } return 0; }
`, 'const size = attempt(list, count);', '1|-1');

building('two functions in one statement, of which the second edits', `
  function length(list) { return list.length; }
  function mark(list, n) { list[0].n = n; return 1; }
`, 'const size = length(list) + mark(list, count);', '1|2');

building('an edit of the statement itself beside a call',
  'function twice(n) { return n * 2; }',
  'const size = (list[0].n = twice(count));', '2|2', ['state']);

building('a method that edits beside a call',
  'function twice(n) { return { n: n * 2 }; }',
  'const size = list.splice(0, 1, twice(count)).length;', '2|1');

// What a handler adds stays: the statement that only reads the list never makes it again.
behaves('builders: rows of given messages and written ones', {
  source: `
    function rowsOf(messages) { return messages.map((message, index) => ({ message, first: index === 0 })); }
    export function App({ sent = [{ id: 'a' }] }) {
      const written = [];
      const rows = rowsOf([...sent, ...written]);
      return <main><p>{rows.map((row) => row.message.id + (row.first ? '!' : '')).join(',')}</p>
        <button id="go" onClick={() => { written.push({ id: 'w' + written.length }); }}>go</button></main>;
    }
  `,
  steps: [{ click: '#go' }, { click: '#go' }],
  check: shown(['a!', 'a!,w0', 'a!,w0,w1']),
});

// The list lives in the module, and the statement that builds it too.
behaves('builders: a module\'s list filled by the program\'s own function', {
  source: `
    function fill(list, n) { list.push(n); return list.length; }
    const list = [1];
    const size = fill(list, 2);
    export function App() {
      return <main><p>{list.join(',')}|{size}</p></main>;
    }
  `,
  check: shown(['1,2|2']),
});
