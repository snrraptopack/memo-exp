/**
 * Writes `src/film/film-data.json`, what both films of the home page are drawn from:
 *
 *     bun film/build.ts
 *
 * The code is typed here, key by key. What the browsers show is not made up: `record.ts` ran the
 * same files (`steps/`) as a real app and kept its pages in `record.json`, with the devtools over
 * them, the report they copied, and what `auwla check` printed. After a change to a file
 * in `steps/`, run it again. A change of a chapter's name or of the camera needs only this script.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { BrowserId, Chapter, FilmData } from '../src/film/data';
import { Clock, Editor, Painter, round } from './editor';
import type { Recording, Snapshot, ToolsSnapshot } from './record';

type Camera = FilmData['camera'][number]['to'];

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r/g, '');
const step = (name: string) => read(`steps/${name}`).trimEnd();
const record = JSON.parse(read('record.json')) as Recording;

const clock = new Clock();
const painter = await Painter.open();
const editor = new Editor(clock, painter);

const tabs: FilmData['tabs'] = { A: [], B: [] };
const mouse: FilmData['mouse'] = { A: [], B: [] };
const chrome: FilmData['chrome'] = { A: [], B: [] };
const camera: FilmData['camera'] = [];
const chapters: Chapter[] = [];
const notes: FilmData['notes'] = [];
const term: FilmData['term'] = [];
const panel: FilmData['panel'] = [];
const tree: FilmData['tree'] = [];

/* ---------- the camera, and what stands beside the windows ---------- */

/** Looks at the editor: near, near from the other side, and as a whole. `p` is the view on a phone. */
const EDITOR: Camera = { win: 'ed', u: -170, v: -150, w: 1330, h: 715, yaw: 13, pitch: 5, p: { u: -130, v: -120, w: 960, h: 800, yaw: 6 } };
const EDITOR_LEFT: Camera = { win: 'ed', u: -150, v: -150, w: 1330, h: 715, yaw: -9, pitch: 4, p: { u: -130, v: -110, w: 960, h: 820, yaw: -5 } };
const WHOLE_EDITOR: Camera = { win: 'ed', u: 0, v: 20, w: 1700, h: 1120, yaw: 22, pitch: 8, p: { u: -260, v: 0, w: 1250, h: 1060, yaw: 10 } };
const TERMINAL: Camera = { win: 'ed', u: 130, v: -50, w: 1440, h: 930, yaw: -7, pitch: 4, p: { u: 150, v: -30, w: 1340, h: 1000, yaw: -4 } };
/** The browser with its lower edge over the film's controls: the devtools are there. */
const DEVTOOLS: Camera = { win: 'A', u: 0, v: 85, w: 1400, h: 1310, yaw: 8, pitch: 3, p: { v: -10, w: 1340, h: 1180, yaw: 4 } };
const BROWSER: Camera = { win: 'A', u: 0, v: -10, w: 1400, h: 1130, yaw: 8, pitch: 3, p: { w: 1340, h: 1180, yaw: 4 } };
const BOTH_BROWSERS: Camera = { win: 'AB', u: -45, v: 0, w: 2880, h: 1150, yaw: 4, pitch: 3, p: { w: 1380, h: 2420, yaw: 4 } };
const EVERYTHING: Camera = { win: 'all', u: 90, v: 110, w: 4700, h: 1560, yaw: 15, pitch: 8, p: { w: 2750, h: 2900, yaw: 12 } };

/** Flies to a view within `seconds`. The film goes on meanwhile. */
function look(to: Camera, seconds: number, from = clock.now): void {
  camera.push({ a: round(from), b: round(from + seconds), to, ease: 'move' });
}

function chapter(name: string, color: string): void {
  chapters.push({ t: clock.time, name, color });
}

/** The words over the film. Empty takes them away. */
function note(text: string): void {
  notes.push({ t: clock.time, text });
}

function print(...lines: string[]): void {
  for (const line of lines) {
    term.push({ t: clock.time, s: line });
  }
}

/** What Vite prints as a file is saved. */
function printUpdate(time: string, path = '/src/App.auwla', side = '(client)', what = 'hmr update'): void {
  print(
    `<b class=dim>${time}</b> <b class=cy>[vite]</b> <b class=dim>${side}</b> `
      + `<b class=gr>${what}</b> <b class=dim>${path}</b>`,
  );
}

/* ---------- the browsers ---------- */

function snapshot(tab: BrowserId, label: string, index = -1): Snapshot {
  const found = record.tabs[tab][label]?.at(index);
  if (!found) {
    throw new Error(`Not in the recording: ${tab} ${label} ${index}`);
  }
  return found;
}

function show(tab: BrowserId, label: string, index = -1): void {
  const { h, focus } = snapshot(tab, label, index);
  tabs[tab].push({ t: clock.time, h, ...(focus ? { f: 1 } : {}) });
}

function movePointer(tab: BrowserId, x: number, y: number, seconds: number): void {
  const last = mouse[tab].at(-1);
  mouse[tab].push({ t: clock.time, x: last?.x ?? 560, y: last?.y ?? 480 });
  clock.wait(seconds);
  mouse[tab].push({ t: clock.time, x, y });
}

function click(tab: BrowserId, then: () => void): void {
  const { x, y } = mouse[tab].at(-1)!;
  mouse[tab].push({ t: clock.time, x, y, p: 1 });
  clock.wait(0.09);
  then();
  mouse[tab].push({ t: clock.time, x, y });
}

/** Clicks into the field, and types what was typed in the recording. */
function write(tab: BrowserId, label: string, speed = 15): void {
  const [x, y] = snapshot(tab, label, 0).input!;
  movePointer(tab, x - 90, y + 4, 0.55);
  click(tab, () => show(tab, label, 0));
  clock.wait(0.15);
  for (let index = 1; index < record.tabs[tab][label]!.length; index++) {
    clock.wait((0.6 + clock.dice() * 0.8) / speed);
    show(tab, label, index);
  }
}

/** Presses the page's button. */
function press(tab: BrowserId, label: string, index = -1, seconds = 0.5): void {
  const [x, y] = snapshot(tab, label, index).button!;
  movePointer(tab, x + 6, y + 5, seconds);
  click(tab, () => show(tab, label, index));
}

function refresh(tab: BrowserId, label: string): void {
  movePointer(tab, 88, -24, 0.7);
  click(tab, () => {
    chrome[tab].push({ t: clock.time, r: 1 });
    tabs[tab].push({ t: clock.time, h: -1 });
  });
  clock.wait(0.45);
  show(tab, label);
  chrome[tab].push({ t: clock.time, r: 0 });
}

/* ---------- the devtools over the first browser ---------- */

function toolsSnapshot(label: string, index = -1): ToolsSnapshot {
  const found = record.tools.steps[label]?.at(index);
  if (!found) {
    throw new Error(`Not in the recording: the devtools, ${label} ${index}`);
  }
  return found;
}

function toolsAt(label: string, place: keyof ToolsSnapshot['at']): [number, number] {
  return toolsSnapshot(label).at[place]!;
}

/** Shows the devtools over the page that is open. */
function showTools(label: string, index = -1): void {
  const { d, note: text } = toolsSnapshot(label, index);
  tabs.A.push({ t: clock.time, h: tabs.A.at(-1)!.h, d, ...(text ? { n: text } : {}) });
}

function closeTools(): void {
  tabs.A.push({ t: clock.time, h: tabs.A.at(-1)!.h });
}

/** Clicks `place`, as it was at step `label`, after which the devtools look as at step `then`. */
function useTools(label: string, place: keyof ToolsSnapshot['at'], then: string, seconds: number, index = -1): void {
  movePointer('A', ...toolsAt(label, place), seconds);
  click('A', () => showTools(then, index));
}

/* ---------- a coding agent in the terminal ---------- */

/** So many letters fit in a line of the terminal when it fills the editor. */
const TERMINAL_WIDTH = 86;

const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** `line` broken between words where the terminal ends, each part as far in as the first. */
function broken(line: string): string[] {
  const indent = /^ */.exec(line)![0];
  const lines = [''];
  for (const word of line.split(/(?<= )(?! )/)) {
    if (lines.at(-1)!.length + word.trimEnd().length > TERMINAL_WIDTH) {
      lines.push(indent);
    }
    lines[lines.length - 1] += word;
  }
  return lines;
}

function fillEditor(isBig: boolean): void {
  panel.push({ t: clock.time, big: Number(isBig) });
}

/** An empty terminal that fills the editor. */
function openTerminal(): void {
  fillEditor(true);
  term.push({ t: clock.time, s: '<b class=dim>C:\\my-app</b>', c: 1 }, { t: clock.time, s: '' });
}

/** What a person writes to the agent. */
function ask(text: string): void {
  print(`<b class=ye>›</b> <b class=wh>${text}</b>`);
}

/** What the agent says it did. */
function say(text: string): void {
  print('', `<b class=gr>●</b> ${text}`);
}

/** Pastes the devtools' report: its start, as far as the part that was selected, and how much more there is. */
function paste(report: string): void {
  const lines = report.trimEnd().split('\n');
  const shown = lines.findIndex((line) => line.startsWith('- Element:')) + 1;
  for (const [index, line] of lines.slice(0, shown).entries()) {
    const [first, ...rest] = broken(line).map(escaped);
    print(`${index === 0 ? '<b class=ye>›</b> ' : '  '}${first!.replace(/\*\*(.+?)\*\*(.*)/, '<b class=wh>$1$2</b>')}`, ...rest.map((more) => `  ${more}`));
  }
  print(`  <b class=dim>… and ${lines.length - shown} lines more</b>`);
}

/** The agent runs `auwla check`. Of what the build prints between its parts, only that it is done. */
function runCheck(printed: readonly string[]): void {
  print('', '<b class=gr>●</b> npx auwla check');
  const opening = printed.findIndex((line) => line.startsWith('Opening '));
  for (const line of [printed[0]!, printed.find((one) => one.startsWith('✓ built'))!]) {
    clock.wait(0.5);
    print(`  <b class=dim>${line}</b>`);
  }
  clock.wait(0.3);
  print(`  <b class=dim>${printed[opening]}</b>`);
  clock.wait(1);
  for (const line of printed.slice(opening + 1)) {
    print(...broken(line).map((one) => `  ${escaped(one)
      .replace(/^( +\/ +)(\d+)(?= )/, '$1<b class=gr>$2</b>')
      .replace(/^(Nothing to fix\.)$/, '<b class=gr>$1</b>')
      .replace(/^(\S.*)$/, '<b class=wh>$1</b>')}`));
  }
}

/* ==================== the film ==================== */

chapter('A counter', '#ffd02e');
tree.push({ t: 0, n: 0 });
print('<b class=gr>PS C:\\my-app&gt;</b> npm run dev', '', 'Auwla (node): http://127.0.0.1:5199');
editor.open('App.auwla');
look(WHOLE_EDITOR, 0.001);
look(EDITOR, 1.6, 0.5);
clock.wait(1.3);
editor.type('export function App() {\nlet count = 0;\n\nreturn (\n<main>\n<h1>');
editor.suggest('cou', 'count', 'v', [['k', 'continue']]);
editor.end();
editor.type('\n<button @click={count++}>"Add one"');
editor.save(step('1.auwla'));
printUpdate('12:39:12 am');
show('A', 'count', 0);
clock.wait(0.25);

look(BROWSER, 1.25);
clock.wait(0.75);
press('A', 'count', 1, 0.8);
clock.wait(0.35);
press('A', 'count', 2, 0.1);
clock.wait(0.25);
press('A', 'count', 3, 0.1);
clock.wait(0.8);

chapter('A to-do list', '#62b6ff');
look(EDITOR, 1.2);
clock.wait(0.8);
editor.speed = 34;
editor.cut('let count = 0;');
editor.type("const todos: { text: string }[] = [];\nlet text = '';\n\nfunction add() {\n");
editor.suggest('tod', 'todos', 'v');
editor.type(".push({ text });\ntext = '';");
editor.cut('count');
editor.type('"To-do"');
editor.cut('<button @click={count++}>"Add one"</button>');
editor.type('<form @submit.prevent={add}>\n<input bind=text placeholder="What needs doing?" />\n<button>"Add"');
editor.end();
editor.down();
editor.type('\n<ul>\nfor (const todo of ');
editor.suggest('tod', 'todos', 'v');
editor.end();
editor.type(' {\n<li>todo.');
editor.suggest('te', 'text', 'p');
editor.save(step('2.auwla'));
printUpdate('12:39:15 am');
show('A', 'todo');
clock.wait(0.25);

look(BROWSER, 1.25);
clock.wait(0.8);
write('A', 'type1');
press('A', 'add1');
clock.wait(0.25);
write('A', 'type2');
press('A', 'add2');
clock.wait(0.6);
refresh('A', 'lost');
clock.wait(1.1);

chapter('Saved on the server', '#ff8f5a');
look(WHOLE_EDITOR, 1.3);
clock.wait(1.1);
tree.push({ t: clock.time, n: 1, v: '' });
for (let length = 1; length <= 'todos.ts'.length; length++) {
  clock.wait(0.07);
  tree.push({ t: clock.time, n: 1, v: 'todos.ts'.slice(0, length) });
}
clock.wait(0.2);
tree.push({ t: clock.time, n: 2 });
editor.open('todos.ts');
editor.speed = 33;
look(EDITOR, 1.3);
clock.wait(0.2);
editor.type('import { ');
editor.suggest('Dat', 'DatabaseSync', 'c', [['f', 'Date']]);
editor.type(" } from 'node:sqlite';\nimport { ");
editor.suggest('def', 'define', 'v');
editor.type(" } from '../define';\n\nconst db = new ");
editor.suggest('Dat', 'DatabaseSync', 'c', [['f', 'Date']]);
editor.type("('todos.db');\ndb.exec('create table if not exists todos (text)');\n\nexport const getTodos = define.");
editor.suggest('fu', 'function', 'm');
editor.type('({\nasync get() {\nconst rows = db.');
editor.suggest('pr', 'prepare', 'm');
editor.type("('select text from todos').all();\nreturn rows as { text: string }[];");
editor.down();
editor.type(',');
editor.down();
editor.type('\n\nexport const addTodo = define.');
editor.suggest('fu', 'function', 'm');
editor.type('({\nasync post(context, text: string) {\ndb.');
editor.suggest('pr', 'prepare', 'm');
editor.type("('insert into todos values (?)').run(text);");
editor.down();
editor.type(',');
editor.save(step('3.ts'));
printUpdate('12:39:20 am', 'server/functions/todos.ts', '(ssr)', 'page reload');
clock.wait(0.3);

// The page imports the two functions, and calls them.
editor.open('App.auwla');
look(EDITOR_LEFT, 1.1);
clock.wait(1.2);
editor.top();
editor.speed = 24;
note('Import them like any function.');
editor.type('import { ');
editor.suggest('addT', 'addTodo', 'f');
editor.type(', ');
editor.suggest('getT', 'getTodos', 'f');
editor.type(" } from '#server-");
editor.suggest('f', 'functions/todos', 'k');
editor.end();
editor.type(';');
clock.wait(1);
note('');
editor.cut('const todos: { text: string }[] = [];');
editor.type('const todos = ');
editor.suggest('getT', 'getTodos', 'f');
editor.type('();');
clock.wait(0.5);
editor.goTo('function add() {', 'before');
editor.type('async ');
editor.goTo('todos.push({ text });');
editor.type('\nawait ');
editor.suggest('addT', 'addTodo', 'f');
editor.type('(text);');
clock.wait(0.3);
editor.save(step('3.auwla'));
clock.wait(0.6);
printUpdate('12:39:20 am');
show('A', 'server');
clock.wait(0.2);

look(BROWSER, 1.25);
clock.wait(0.8);
write('A', 'type3', 18);
press('A', 'add3');
clock.wait(0.2);
write('A', 'type3b', 18);
press('A', 'add3b');
clock.wait(0.5);
refresh('A', 'kept');
clock.wait(1.2);

chapter('A second tab', '#ff9ec4');
show('B', 'open');
look(BOTH_BROWSERS, 1.5);
clock.wait(1.4);
write('A', 'type4', 18);
press('A', 'add4');
clock.wait(1.9);

chapter('Live in both', '#36d27f');
look(EDITOR, 1.3);
clock.wait(0.9);
editor.open('todos.ts');
editor.speed = 22;
clock.wait(0.3);
editor.goTo('string }[];\n  },');
editor.type("\n\nlive: () => ['todos'],");
editor.goTo('.run(text);\n  },');
editor.type("\n\nupdates: () => ['todos'],");
editor.save(step('4.ts'));
clock.wait(0.85);
show('A', 'live');
show('B', 'live');
printUpdate('12:39:30 am');

// And the page: as it was.
editor.open('App.auwla');
editor.rest();
look(EDITOR_LEFT, 1);
clock.wait(1.1);
note('Here, you do nothing.');
clock.wait(2.6);
note('');
look(BOTH_BROWSERS, 1.5);
clock.wait(1.9);
write('A', 'type5', 18);
press('A', 'add5');
show('B', 'got5');
clock.wait(0.8);
write('B', 'type6', 18);
press('B', 'add6');
show('A', 'got6');
clock.wait(1);

chapter('Show your agent', '#c4a6ff');
showTools('ready');
look(DEVTOOLS, 1.3);
clock.wait(1.2);
useTools('ready', 'launcher', 'on', 0.7);
clock.wait(0.45);
const [headingX, headingY] = toolsAt('ready', 'heading');
movePointer('A', headingX - 150, headingY, 0.75);
showTools('over');
clock.wait(0.4);
click('A', () => showTools('picked'));
clock.wait(0.9);
useTools('picked', 'note', 'note', 0.6, 0);
clock.wait(0.2);
for (let index = 1; index < record.tools.steps.note!.length; index++) {
  clock.wait((0.6 + clock.dice() * 0.8) / 15);
  showTools('note', index);
}
clock.wait(0.5);
useTools('picked', 'copy', 'copied', 0.6);
clock.wait(1.4);

// The report goes to a coding agent, in a terminal of its own.
openTerminal();
look(TERMINAL, 1.3);
clock.wait(0.7);
closeTools();
clock.wait(1);
paste(record.tools.report);
clock.wait(3.2);

fillEditor(false);
editor.open('App.auwla');
editor.goTo('<h1>"To-do"</h1>');
look(EDITOR_LEFT, 1.1);
clock.wait(1.3);
editor.change('"To-do"', '`${todos.length} to do`');
say('Edited src/App.auwla');
clock.wait(1.3);
editor.save(step('5.auwla'));
show('A', 'counted');
show('B', 'counted');
clock.wait(0.2);
look(BOTH_BROWSERS, 1.5);
clock.wait(1.7);
write('A', 'type7', 18);
press('A', 'add7');
show('B', 'got7');
clock.wait(1.5);

chapter('Checked', '#ffd02e');
openTerminal();
ask('Check it before it goes online.');
look(TERMINAL, 1.4);
clock.wait(1.5);
runCheck(record.checks[0]!);
clock.wait(3);

fillEditor(false);
editor.goTo('<main>');
look(EDITOR_LEFT, 1);
clock.wait(1.2);
editor.change('<main>', '<main>\n      <head>\n        <meta name="description" content="A to-do list for two." />\n      </head>');
say('Edited src/App.auwla');
clock.wait(1.4);
editor.save(step('6.auwla'));
openTerminal();
ask('And now?');
look(TERMINAL, 1);
clock.wait(0.8);
runCheck(record.checks[1]!);
clock.wait(2.6);
look(EVERYTHING, 2.4);
clock.wait(5);

/* ---------- written down ---------- */

/** The devtools' styles for a window inside the page: its size is the recorded one, and its colors don't follow the visitor's. */
function toolsCss(css: string): string {
  const light = css.replace(/@media \(prefers-color-scheme: dark\) \{[^]*?\n\}/, '');
  if (light === css) {
    throw new Error('The devtools\' dark colors are written in another way now.');
  }
  return light.replaceAll('100vh', '560px').replaceAll('100vw', '720px');
}

/** For the second film: three items typed one after the other, in one browser. */
const again = ([['A', 'type4', 'add4'], ['A', 'type5', 'add5'], ['B', 'type6', 'add6']] as const).map(
  ([tab, typed, added]) => [...record.tabs[tab][typed]!, ...record.tabs[tab][added]!].map((one) => one.h),
);

const data: FilmData = {
  again,
  first: snapshot('A', 'kept', 0).h,
  length: clock.time,
  lines: painter.lines,
  colors: painter.colors,
  editor: editor.states,
  tabs,
  mouse,
  chrome,
  camera,
  term,
  panel,
  chapters,
  tree,
  notes,
  pages: record.pages,
  // The app sizes its body; the film shows the page inside a box.
  css: read('style.css').replace('body {', '.page {'),
  tools: record.tools.looks,
  toolsCss: toolsCss(record.tools.css),
};

writeFileSync(new URL('../src/film/film-data.json', import.meta.url), JSON.stringify(data) + '\n');
console.log(`${data.length} seconds, ${editor.states.length} keys:`, chapters.map(({ t, name }) => `${t} ${name}`).join(', '));
