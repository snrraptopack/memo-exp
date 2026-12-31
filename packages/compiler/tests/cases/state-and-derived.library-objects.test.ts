/**
 * Objects that a library made, and a component holds: a 3D scene, a map, a table
 * (`wiki/compiler/state-and-derived.md`, "What a library made").
 *
 * - Such an object is made again only when the program's own data that it was made from changed, never because another of
 *   the library's objects did. So a change that a click makes to one stays.
 * - One that nothing shows is not compared. It is again from the moment that something does.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const THINGS = `const lib = new Function(\`
  class Thing {
    constructor(of = null) { this.of = of; this.turn = 0; this.parent = null; this.items = []; }
    add(thing) { thing.parent = this; this.items.push(thing); }
    keep(thing) { this.items.push(thing); }
    look(thing) { this.at = thing.turn; }
    spin() { this.turn++; for (const item of this.items) item.turn++; }
  }
  return {
    Thing, fill(out, from) { out.push(...from); },
    make(of) { return new Thing(of); }, row() { return { turn: 0, items: [] }; }, put(into, one) { into.items.push(one); },
    numbers(...all) { return all; }, sum(all) { return all.reduce((left, right) => left + right, 0); },
  };
\`)();`;

const TABLE = `const Table = new Function(\`return class Table {
  constructor() { this.rows = [2, 1, 3]; this.made = 0; this.options = null; }
  set(options) { this.options = options; }
  sort() { this.rows.sort(); }
  shown() { return this.rows.map((row) => row * (this.options ? this.options.by : 1)); }
  action() { this.made++; return { of: this, runs: 0 }; }
}\`)();`;

interface Held {
  readonly library?: string;
  /** Statements of the component. */
  readonly body: string;
  readonly view: string;
  /** What a click does. */
  readonly click: string;
  /** The text at first, and after each click. */
  readonly shown: readonly string[];
}

function held(name: string, { library = THINGS, body, view, click, shown }: Held): void {
  behaves(name, {
    source: `${library}
export function App() {
  let n = 0;
  ${body}
  return <main><p>{${view}}</p><button id="go" onClick={() => { ${click} }}>go</button></main>;
}`,
    steps: shown.slice(1).map(() => ({ click: '#go' })),
    check: (root, index) => expect(root.querySelector('p')!.textContent).toBe(shown[index]!),
  });
}

held('a change to an object stays, where adding it changed both', {
  body: 'const world = new lib.Thing(); const box = new lib.Thing(); world.add(box);',
  view: 'box.turn', click: 'box.turn++;', shown: ['0', '1', '2', '3'],
});

held('a change to an object stays, where the other only holds it', {
  body: 'const world = new lib.Thing(); const box = new lib.Thing(); world.keep(box);',
  view: '`${world.turn}:${box.turn}`', click: 'world.turn++; box.turn++;', shown: ['0:0', '1:1', '2:2', '3:3'],
});

held('an object is not made again as the one it was made with changes', {
  body: 'const paint = new lib.Thing(); const box = new lib.Thing(paint);',
  view: '`${paint.turn}:${box.turn}`', click: 'paint.turn++; box.turn++;', shown: ['0:0', '1:1', '2:2', '3:3'],
});

held('an object is not made again as the one it looked at changes', {
  body: 'const world = new lib.Thing(); const eye = new lib.Thing(); eye.look(world);',
  view: '`${world.turn}:${eye.turn}`', click: 'world.turn++; eye.turn++;', shown: ['0:0', '1:1', '2:2', '3:3'],
});

held('a list of the program that a library filled from another follows it', {
  body: 'const list = []; const out = []; lib.fill(list, [1]); lib.fill(out, list);',
  view: '`${list}:${out}`', click: 'list.push(2);', shown: ['1:1', '1,2:1,2', '1,2,2:1,2,2'],
});

held('objects made in a loop keep their changes', {
  body: `const world = new lib.Thing(); const boxes = [];
  for (let i = 0; i < 3; i++) { const box = new lib.Thing(); boxes.push(box); world.add(box); }`,
  view: '`${world.items.length}:${boxes.map((box) => box.turn)}`',
  click: 'boxes[1].turn++; world.turn++;', shown: ['3:0,0,0', '3:0,1,0', '3:0,2,0'],
});

held('many objects that hold each other keep their changes', {
  body: `const paint = new lib.Thing(); const box = new lib.Thing(paint); const ball = new lib.Thing(paint);
  const world = new lib.Thing(); const eye = new lib.Thing();
  world.add(box); world.add(ball); world.add(eye); eye.look(world);`,
  view: '`${paint.turn}:${box.turn}:${ball.turn}:${world.items.length}:${eye.at}`',
  click: 'paint.turn++; box.turn += 2; world.turn++;', shown: ['0:0:0:3:0', '1:2:0:3:0', '2:4:0:3:0'],
});

const FUNCTIONS = `${THINGS}
const paint = (color) => new lib.Thing(color);
function pair(color) { const inner = paint(color); const outer = new lib.Thing(inner); outer.keep(inner); return outer; }`;

for (const { how, body, box = 'box' } of [
  { how: 'that a function of the program gave', body: 'const box = paint("red"); const world = new lib.Thing(); world.keep(box);' },
  { how: 'that a longer function gave', body: 'const box = pair("red"); const world = new lib.Thing(box);' },
  { how: 'that a function of the library gave', body: 'const box = lib.make(); const world = new lib.Thing(); world.keep(box);' },
  { how: 'that are plain data of the library', body: 'const box = lib.row(); const world = lib.row(); lib.put(world, box);' },
  { how: 'in a list', body: 'const boxes = [new lib.Thing(), new lib.Thing()]; const world = new lib.Thing(); for (const one of boxes) world.keep(one);', box: 'boxes[0]' },
  { how: 'in a list that the library is given', body: 'const boxes = [new lib.Thing(), new lib.Thing()]; const world = new lib.Thing(); world.keep(boxes);', box: 'boxes[0]' },
  { how: 'in an object', body: 'const all = { box: paint("red"), ball: new lib.Thing() }; const world = new lib.Thing(); world.keep(all.box);', box: 'all.box' },
]) {
  held(`objects ${how} keep their changes`, {
    library: FUNCTIONS, body,
    view: `\`\${world.turn}:\${${box}.turn}\``, click: `world.turn++; ${box}.turn++;`, shown: ['0:0', '1:1', '2:2', '3:3'],
  });
}

held('a list of objects that the program adds to is gone through again', {
  body: 'const boxes = [new lib.Thing()]; const world = new lib.Thing(); for (const one of boxes) world.keep(one);',
  view: '`${boxes.length}:${world.items.length}`', click: 'boxes.push(new lib.Thing());', shown: ['1:1', '2:2', '3:3'],
});

held('what a library worked out from its own list follows the list', {
  body: 'const numbers = lib.numbers(1, 2); const sum = lib.sum(numbers);',
  view: 'sum', click: 'numbers.push(4);', shown: ['3', '7', '11'],
});

/** An effect with the objects of `body`, and a paragraph of how often it ran, and what it shows. */
function effect(name: string, { body, run, view, click, shown }: Omit<Held, 'library'> & { readonly run: string }): void {
  held(name, {
    library: FUNCTIONS,
    body: `let runs = ''; ${body} $effect(() => { runs += '.'; ${run} });`,
    view: `\`\${runs}\${${view}}\``, click, shown,
  });
}

effect('what an effect set up with an object is not set up again as the object changes', {
  body: 'const box = new lib.Thing(); const world = new lib.Thing(box);',
  run: 'const view = new lib.Thing(world); return () => { view.turn++; };',
  view: 'world.of.turn', click: 'box.turn++; world.turn++;', shown: ['.0', '.1', '.2', '.3'],
});

effect('what an effect set up with a list of objects is not set up again as one of them changes', {
  body: 'const boxes = [new lib.Thing(), new lib.Thing()];',
  run: 'const view = new lib.Thing(); view.keep(boxes); return () => { view.turn++; };',
  view: 'boxes[0].turn', click: 'boxes[0].turn++;', shown: ['.0', '.1', '.2', '.3'],
});

effect('what an effect set up with an object is set up again with another object', {
  body: 'const box = new lib.Thing(n);',
  run: 'const view = new lib.Thing(box); return () => { view.turn++; };',
  view: 'box.of', click: 'n++;', shown: ['.0', '..1', '...2'],
});

effect('an effect that gives no cleanup runs again as an object it hands on changes', {
  body: 'const box = new lib.Thing(); const view = new lib.Thing();',
  run: 'view.look(box);',
  view: 'box.turn', click: 'box.turn++;', shown: ['.0', '..1', '...2'],
});

effect('an effect that sets something up and reads an object runs again as that changes', {
  body: 'const box = new lib.Thing();',
  run: 'const view = new lib.Thing(box); view.at = box.turn; return () => { view.turn++; };',
  view: 'box.turn', click: 'box.turn++;', shown: ['.0', '..1', '...2'],
});

effect('what an effect set up with data of the program is set up again as that changes', {
  body: 'const row = { turn: 0 };',
  run: 'const view = new lib.Thing(row); return () => { view.turn++; };',
  view: 'row.turn', click: 'row.turn++;', shown: ['.0', '..1', '...2'],
});

held('state that an object was made from makes it again, and what holds it', {
  body: 'const world = new lib.Thing(); const box = new lib.Thing(n); world.add(box);',
  view: '`${box.of}:${box.turn}:${world.items.length}`',
  click: 'if (box.turn === 1) n++; else box.turn++;', shown: ['0:0:1', '0:1:1', '1:0:1'],
});

held('what a table gives is asked again after a change to the table', {
  library: TABLE,
  body: 'const table = new Table(); table.set({ by: 2 }); const rows = table.shown();',
  view: 'String(rows)', click: 'table.sort();', shown: ['4,2,6', '2,4,6', '2,4,6'],
});

held('a table whose options follow state is set again, and asked again', {
  library: TABLE,
  body: 'const table = new Table(); table.set({ by: n + 1 }); const rows = table.shown();',
  view: 'String(rows)', click: 'if (table.rows[0] === 1) n++; else table.sort();', shown: ['2,1,3', '1,2,3', '4,2,6'],
});

held('a call that changes the table it is asked of runs once', {
  library: TABLE,
  body: 'const table = new Table(); const first = table.action(); const second = table.action(); const rows = table.shown();',
  view: '`${table.made}:${first.runs}:${second.runs}:${rows}`',
  click: 'first.runs++; table.sort();', shown: ['2:0:0:2,1,3', '2:1:0:1,2,3', '2:2:0:1,2,3'],
});

held('a row of the program shows what an object that nobody shows did to it', {
  body: 'const row = { turn: 0 }; const world = new lib.Thing(); world.keep(row);',
  view: 'row.turn', click: 'world.spin();', shown: ['0', '1', '2', '3'],
});

held('an object that comes to be shown is followed from then on', {
  body: 'const box = new lib.Thing(); let shown = null;',
  view: 'shown === null ? "none" : shown.turn',
  click: 'if (n++ === 1) shown = box; box.spin();', shown: ['none', 'none', '2', '3', '4'],
});

held('an object stored in a row that is shown is followed from then on', {
  body: 'const box = new lib.Thing(); const row = { thing: null };',
  view: 'row.thing === null ? "none" : row.thing.turn',
  click: 'if (n++ === 1) row.thing = box; box.spin();', shown: ['none', 'none', '2', '3', '4'],
});

behaves('an object handed to another component is followed there', {
  source: `${THINGS}
function Turn(props) { return <p>{props.thing.turn}</p>; }
export function App() {
  let open = false;
  const box = new lib.Thing();
  return <main>{open ? <Turn thing={box} /> : <p>closed</p>}
    <button id="spin" onClick={() => { box.spin(); }}>spin</button><button id="open" onClick={() => { open = !open; }}>open</button></main>;
}`,
  steps: ['#spin', '#open', '#spin', '#open', '#spin', '#open'].map((click) => ({ click })),
  check: (root, index) => expect(root.querySelector('p')!.textContent).toBe(['closed', 'closed', '1', '2', 'closed', 'closed', '3'][index]!),
});

behaves('an effect that reads an object runs again after a library changed it', {
  source: `${THINGS}
export function App() {
  let seen = '';
  const box = new lib.Thing();
  $effect(() => { seen += box.turn; });
  return <main><p>{seen}</p><button id="go" onClick={() => { box.spin(); }}>go</button></main>;
}`,
  steps: [{ click: '#go' }, { click: '#go' }],
  check: (root, index) => expect(root.querySelector('p')!.textContent).toBe(['0', '01', '012'][index]!),
});

behaves('shared state that holds an object is followed once a component reads it', {
  source: `${THINGS}
const box = new lib.Thing();
const spin = () => { box.spin(); };
function Turn() { return <p>{box.turn}</p>; }
export function App() {
  let open = false;
  return <main>{open ? <Turn /> : <p>closed</p>}
    <button id="spin" onClick={spin}>spin</button><button id="open" onClick={() => { open = !open; }}>open</button></main>;
}`,
  steps: ['#spin', '#open', '#spin', '#spin'].map((click) => ({ click })),
  check: (root, index) => expect(root.querySelector('p')!.textContent).toBe(['closed', 'closed', '1', '2', '3'][index]!),
});

behaves('an object that only a callback read is followed once an effect reads it through that callback', {
  source: `${THINGS}
export function App() {
  let watching = false;
  let seen = '';
  const box = new lib.Thing();
  const look = () => box.turn;
  $effect(() => { if (watching) seen += look(); });
  return <main><p>{seen}</p>
    <button id="spin" onClick={() => { box.spin(); }}>spin</button><button id="watch" onClick={() => { watching = true; }}>watch</button></main>;
}`,
  steps: ['#spin', '#watch', '#spin', '#spin'].map((click) => ({ click })),
  check: (root, index) => expect(root.querySelector('p')!.textContent).toBe(['', '', '1', '12', '123'][index]!),
});
