/**
 * What a library's calls change is looked at once, as the handler ends, and in an effect as it asks (`wiki/compiler/handlers.md`,
 * "A call is only noted"). Here a library changes what it was handed, or kept, in every order that could tell the difference.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

/** Compiled from text, so that the compiler sees none of it, as with a package. */
const LIBRARY = `const lib = new Function(\`
  const kept = [];
  let hidden = 0;
  return {
    bump(row) { row.n++; },
    keep(row) { kept.push(row); },
    bumpKept() { for (const row of kept) row.n++; },
    fail(row) { row.n++; throw new Error('no'); },
    async later(row) { await null; await null; row.n += 10; },
    hide() { hidden++; },
    hidden() { return hidden; },
    add(rows, row) { rows.push(row); },
    sort(rows) { rows.sort((a, b) => a.n - b.n); },
    each(rows, call) { rows.forEach(call); },
    sum(rows) { return rows.reduce((sum, row) => sum + row.n, 0); },
    swap(holder) { holder.in = { n: holder.in.n + 1 }; },
  };
\`)();`;

const ROWS = 'const rows = [{ n: 3 }, { n: 1 }, { n: 2 }];';
const NUMBERS = 'rows.map((row) => row.n).join()';
const TOTAL = 'const total = rows.reduce((sum, row) => sum + row.n, 0);';

interface Page {
  /** At the top of the file. */
  readonly module?: string;
  /** In the component. */
  readonly body?: string;
  /** What the page shows. */
  readonly view: string;
  /** What a click runs. */
  readonly click: string;
  /** What the page shows at first, and after each click. */
  readonly shown: readonly string[];
}

function shows(name: string, { module = '', body = '', view, click, shown }: Page): void {
  behaves(`foreign calls: ${name}`, {
    source: `
      ${LIBRARY}
      ${module}
      export function App() {
        let n = 0;
        ${body}
        return <main><p>{${view}}</p><button id="go" onClick={() => { ${click} }}>go</button></main>;
      }`,
    steps: shown.slice(1).map(() => ({ click: '#go' })),
    check(container, observation) {
      expect(container.querySelector('p')!.textContent).toBe(shown[observation]!);
    },
  });
}

shows('many in one handler', {
  body: ROWS, view: NUMBERS, click: 'for (const row of rows) { lib.bump(row); lib.bump(row); }', shown: ['3,1,2', '5,3,4', '7,5,6'],
});

shows('one that changes what the library kept', {
  // Kept at the first click: a call in the component's body is made again as what it reads changes.
  body: ROWS, view: NUMBERS, click: 'if (n === 0) lib.keep(rows[1]); lib.bumpKept(); n++; lib.bumpKept(2);', shown: ['3,1,2', '3,3,2', '3,5,2'],
});

shows('one that throws after its change', {
  body: ROWS, view: NUMBERS, click: 'try { lib.fail(rows[0]); } catch { lib.bump(rows[1]); }', shown: ['3,1,2', '4,2,2', '5,3,2'],
});

shows('an async one that nobody awaits', {
  body: ROWS, view: NUMBERS, click: 'lib.later(rows[0]);', shown: ['3,1,2', '13,1,2', '23,1,2'],
});

shows('an async one, and another call after it', {
  body: ROWS, view: NUMBERS, click: '(async () => { await lib.later(rows[0]); lib.bump(rows[0]); })();', shown: ['3,1,2', '14,1,2'],
});

shows('what the library keeps out of sight', {
  view: 'lib.hidden()', click: 'lib.hide(); lib.hide();', shown: ['0', '2', '4'],
});

shows('an edit of the page between two calls', {
  body: ROWS, view: NUMBERS, click: 'lib.bump(rows[0]); rows[0].n *= 2; lib.bump(rows[0]);', shown: ['3,1,2', '9,1,2', '21,1,2'],
});

shows('a row that one call adds and the next changes', {
  body: ROWS, view: NUMBERS, click: 'const row = { n: 0 }; lib.add(rows, row); lib.bump(row); row.n += 5;', shown: ['3,1,2', '3,1,2,6', '3,1,2,6,6'],
});

shows('a list put in order, then edited', {
  body: ROWS, view: NUMBERS, click: 'lib.sort(rows); rows[0].n = 9;', shown: ['3,1,2', '9,2,3', '9,3,9'],
});

shows('an object put in the place of another, which is changed after that', {
  body: 'const holder = { in: { n: 1 } };', view: 'holder.in.n',
  click: 'const was = holder.in; lib.swap(holder); lib.bump(holder.in); lib.bump(was);', shown: ['1', '3', '5'],
});

shows('a value derived in the component', {
  body: `${ROWS} ${TOTAL}`, view: 'total', click: 'lib.bump(rows[0]); lib.bump(rows[1]);', shown: ['6', '8', '10'],
});

shows('a value derived in the module, and one derived from it', {
  module: `${ROWS} ${TOTAL} const twice = total * 2;`, view: '`${total} ${twice}`', click: 'lib.bump(rows[0]); lib.bump(rows[1]);',
  shown: ['6 12', '8 16', '10 20'],
});

shows('a callback of the page within one', {
  body: `${ROWS} let sum = 0;`, view: '`${sum} ${rows[0].n}`', click: 'lib.each(rows, (row) => { lib.bump(row); sum += row.n; });',
  shown: ['0 3', '9 4', '21 5'],
});

shows('through a function of the page that also reads', {
  body: `${ROWS} const up = (row) => { lib.bump(row); return lib.sum(rows); }; let sum = 0;`, view: '`${sum} ${rows[0].n}`',
  click: 'sum = up(rows[0]) + up(rows[0]);', shown: ['0 3', '15 5', '19 7'],
});

// An effect that reads what is derived from the rows right after its call is in `features/handlers/mutations.test.ts`: the
// reference looks at a library's changes only once the effect is over.
shows('an effect whose own change does not run it again', {
  body: `${ROWS} $effect(() => { if (n > 0) lib.bump(rows[0]); });`, view: '`${rows[0].n} ${n}`', click: 'n++;', shown: ['3 0', '4 1', '5 2'],
});

shows('two effects, each with a row of its own', {
  body: `const one = { n: 3 }; const two = { n: 1 };
    $effect(() => { if (n > 0) lib.bump(one); }); $effect(() => { if (n > 0) lib.bump(two); });`,
  view: '`${one.n},${two.n}`', click: 'n++;', shown: ['3,1', '4,2', '5,3'],
});

shows('an effect whose call changes what the library kept', {
  body: `${ROWS} $effect(() => { if (n > 0) lib.bumpKept(); });`, view: NUMBERS, click: 'if (n === 0) lib.keep(rows[2]); n++;',
  shown: ['3,1,2', '3,1,3', '3,1,4'],
});
