/**
 * Objects that a library made, held outside a component: at the top of a file, in a function, in another file
 * (`wiki/compiler/state-and-derived.md`, "What a library made"). The rules are those of
 * `state-and-derived.library-objects.test.ts`.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const THINGS = `const lib = new Function(\`
  class Thing {
    constructor(of = null) { this.of = of; this.turn = 0; this.parent = null; this.items = []; }
    add(thing) { thing.parent = this; this.items.push(thing); }
    keep(thing) { this.items.push(thing); }
    look(thing) { this.at = thing.turn; }
  }
  return { Thing };
\`)();`;

/** One click after another on `#go`, with the text of the paragraph at first and after each. */
function clicked(name: string, source: string, shown: readonly string[], modules?: Record<string, string>): void {
  behaves(name, {
    source,
    ...(modules === undefined ? {} : { modules }),
    steps: shown.slice(1).map(() => ({ click: '#go' })),
    check: (root, index) => expect(root.querySelector('p')!.textContent).toBe(shown[index]!),
  });
}

/** `export function App`, with `body` in it. */
function app(view: string, click: string, body = ''): string {
  return `export function App() {
  ${body}
  return <main><p>{${view}}</p><button id="go" onClick={() => { ${click} }}>go</button></main>;
}`;
}

const TURNS = ['0:0', '1:1', '2:2', '3:3'];

for (const { how, body, first } of [
  { how: 'that adding changed both of', body: 'const first = new lib.Thing(); const box = new lib.Thing(); first.add(box);', first: 'first' },
  { how: 'of which one holds the other', body: 'const first = new lib.Thing(); const box = new lib.Thing(); first.keep(box);', first: 'first' },
  { how: 'of which one was made with the other', body: 'const first = new lib.Thing(); const box = new lib.Thing(first);', first: 'first' },
  { how: 'of which one looked at the other', body: 'const first = new lib.Thing(); const box = new lib.Thing(); box.look(first);', first: 'first' },
]) {
  const view = `\`\${${first}.turn}:\${box.turn}\``;
  const click = `${first}.turn++; box.turn++;`;

  clicked(`two objects of a module ${how} keep their changes`, `${THINGS}\n${body}\n${app(view, click)}`, TURNS);

  clicked(`two objects of a function ${how} keep their changes`, `${THINGS}
function make() {
  ${body}
  return { text: () => ${view}, go: () => { ${click} } };
}
${app('made.text()', 'made.go();', 'const made = make();')}`, TURNS);

  clicked(`two objects behind a getter ${how} keep their changes`, `${THINGS}
function make() {
  ${body}
  return { get text() { return ${view}; }, go: () => { ${click} } };
}
${app('made.text', 'made.go();', 'const made = make();')}`, TURNS);
}

const PAINT = `${THINGS}
export const paint = new lib.Thing();
export const turn = () => { paint.turn++; };
export { lib };`;
const BOX = 'const box = new lib.Thing(paint);';

clicked('a component\'s object made with one of another file keeps its changes', `import { paint, lib, turn } from './paint';
${app('`${paint.turn}:${box.turn}`', 'turn(); box.turn++;', BOX)}`, TURNS, { './paint.ts': PAINT });

clicked('a module\'s object made with one of another file keeps its changes', `import { paint, lib, turn } from './paint';
${BOX}
${app('`${paint.turn}:${box.turn}`', 'turn(); box.turn++;')}`, TURNS, { './paint.ts': PAINT });

clicked('a component\'s object made with one of its module keeps its changes', `${THINGS}
const paint = new lib.Thing();
${app('`${paint.turn}:${box.turn}`', 'paint.turn++; box.turn++;', BOX)}`, TURNS);

// `color` makes the paint again, so the box that holds the paint is made again too.
const COLOR = 'const paint = new lib.Thing(color);';
const AGAIN = ['1:0', '1:1', '2:0', '2:1'];
const VIEW = '`${box.of.of}:${box.turn}`';

clicked('state makes a module\'s object again, and the one made with it', `${THINGS}
let color = 1; ${COLOR} ${BOX}
${app(VIEW, 'if (box.turn === 1) color++; else box.turn++;')}`, AGAIN);

clicked('state makes a component\'s object again, and the one made with it', `${THINGS}
${app(VIEW, 'if (box.turn === 1) color++; else box.turn++;', `let color = 1; ${COLOR} ${BOX}`)}`, AGAIN);

clicked('state makes a module\'s object again, and a component\'s made with it', `${THINGS}
let color = 1; ${COLOR}
${app(VIEW, 'if (box.turn === 1) color++; else box.turn++;', BOX)}`, AGAIN);

const COLORED = `${THINGS}
export let color = 1;
export const next = () => { color++; };
export ${COLOR}
export { lib };`;

clicked('state of another file makes its object again, and a module\'s made with it', `import { paint, lib, next } from './paint';
${BOX}
${app(VIEW, 'if (box.turn === 1) next(); else box.turn++;')}`, AGAIN, { './paint.ts': COLORED });

clicked('state of another file makes its object again, and a component\'s made with it', `import { paint, lib, next } from './paint';
${app(VIEW, 'if (box.turn === 1) next(); else box.turn++;', BOX)}`, AGAIN, { './paint.ts': COLORED });

clicked('what a table of a module gives is asked again after a change to the table', `const Table = new Function(\`return class Table {
  constructor() { this.rows = [2, 1, 3]; }
  sort() { this.rows.sort(); }
  shown() { return this.rows.map((row) => row * 2); }
}\`)();
const table = new Table(); const rows = table.shown();
${app('String(rows)', 'table.sort();')}`, ['4,2,6', '2,4,6', '2,4,6']);
