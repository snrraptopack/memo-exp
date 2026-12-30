/**
 * A request that is a part of something: of the props, of what is left of them, of an object, a list or the arguments of a
 * function. Whichever way the app gets it out again, the page waits for it and shows its data (wiki/compiler/sources.md,
 * "Parts of values").
 */
import { expect } from 'bun:test';
import type { Step } from '../harness/case';
import { behaves } from '../harness/run';

const answers: Step[] = [
  { respond: '/b', value: { id: 2, name: 'B' } },
  { respond: '/a', value: { id: 1, name: 'A' } },
];

interface Page {
  /** Functions and components beside `App`. */
  readonly parts?: string;
  /** Statements in `App`. */
  readonly inside?: string;
  readonly shown: string;
  readonly text: string;
}

/** `a` and `b` are requests, and `row` is made of both, so it waits for them. */
function shows(title: string, { parts = '', inside = '', shown, text }: Page): void {
  behaves(title, {
    source: `
      import { $fetch, Group } from '@auwla/data';
      ${parts}
      export function App() {
        const a = $fetch('/a');
        const b = $fetch('/b');
        const row = { id: b.id, name: a.name };
        ${inside}
        return <main><Group pending={() => <i>loading</i>} error={() => <i>failed</i>}><p>${shown}</p></Group></main>;
      }`,
    steps: answers,
    check(container, observation) {
      if (observation === answers.length) expect(container.querySelector('p')!.textContent).toBe(text);
    },
  });
}

const INNER = 'function Inner(props) { return <b>{props.row.name}</b>; }';
const WHOLE = 'function Inner({ of }) { return <b>{of.row.name}{of.at.name}</b>; }';

/** What `<Card at={b} row={row} text="t" />` makes of its props. Each shows the name of `at` and that of `row`. */
const CARDS: Readonly<Record<string, string>> = {
  'by a name': 'function Card({ at, row }) { return <>{at.name}{row.name}</>; }',
  'what is left of them': 'function Card({ at, ...others }) { return <>{at.name}{others.row.name}</>; }',
  'what a declaration leaves of them': 'function Card(props) { const { at, ...others } = props; return <>{at.name}{others.row.name}</>; }',
  'what an assignment leaves of them': 'function Card(props) { let at; let others; ({ at, ...others } = props); return <>{at.name}{others.row.name}</>; }',
  'what is left of what is left': 'function Card({ at, ...others }) { const { text, ...left } = others; return <>{at.name}{left.row.name}</>; }',
  'a copy of them': 'function Card(props) { const all = { ...props, more: 1 }; return <>{all.at.name}{all.row.name}</>; }',
  'what is left, in a function': 'const said = (all) => all.row.name; function Card({ at, ...others }) { return <>{at.name}{said(others)}</>; }',
  'what is left, spread on a component': `${INNER} function Card({ at, ...others }) { return <>{at.name}<Inner {...others} /></>; }`,
  'what is left, in a derived value': 'function Card({ at, ...others }) { const said = at.name + others.row.name; return <>{said}</>; }',
  'what is left, in rows': 'function Card({ at, ...others }) { return <>{[1].map((id) => <b key={id}>{at.name}{others.row.name}</b>)}</>; }',
  'all of them, in an attribute': `${WHOLE} function Card(props) { return <>{props.at.name}<Inner of={props} /></>; }`,
  'all of them, in an object': 'function Card(props) { const held = { all: props }; return <>{held.all.at.name}{held.all.row.name}</>; }',
  'all of them, in a list': 'function Card(props) { const [all] = [props]; return <>{all.at.name}{all.row.name}</>; }',
  'all of them, chosen': 'function Card(props) { return <>{(props.text ? props : null).at.name}{(props ?? {}).row.name}</>; }',
  'all of them, given by a function': 'function Card(props) { const all = () => props; return <>{all().at.name}{all().row.name}</>; }',
  'all of them, to a function of many': 'const said = (...given) => given[0].at.name + given[0].row.name; function Card(props) { return <>{said(props)}</>; }',
  'all of them, held in rows': 'function Card(props) { const rows = [1].map(() => props); return <>{rows[0].at.name}{rows[0].row.name}</>; }',
  'by a key the code works out': 'function Card(props) { const key = "row"; return <>{props["at"].name}{props[key].name}</>; }',
  'by a key in a pattern': 'function Card(props) { const key = "row"; const { ["at"]: one, [key]: two } = props; return <>{one.name}{two.name}</>; }',
};

for (const [way, parts] of Object.entries(CARDS)) {
  shows(`requests in the props: ${way}`, { parts, shown: '<Card at={b} row={row} text="t" />', text: way === 'all of them, in an attribute' ? 'BAB' : 'BA' });
}

shows('requests in the props: down a tree', {
  parts: 'function Tree({ at, depth, ...others }) { return <>{others.row.name}{depth < 2 ? <Tree at={at} depth={depth + 1} {...others} /> : at.name}</>; }',
  shown: '<Tree at={b} row={row} depth={0} />',
  text: 'AAAB',
});
shows('requests in the props: down a tree, all of them', {
  parts: 'function Tree(props) { return <>{props.row.name}{props.depth < 2 ? <Tree {...props} depth={props.depth + 1} /> : props.at.name}</>; }',
  shown: '<Tree at={b} row={row} depth={0} />',
  text: 'AAAB',
});
shows('requests in the props: of a component by another name', {
  parts: 'function Card({ user }) { return <>{user.name}</>; } const Kept = Card;',
  shown: '<Kept user={a} />',
  text: 'A',
});

/** `<Card box={{ user: a, other: row }} list={[a, b]} />`. */
const NESTED: Readonly<Record<string, readonly [card: string, text: string]>> = {
  'by a path': ['function Card({ box, list }) { return <>{box.user.name}{box.other.name}{list[1].name}</>; }', 'AAB'],
  'by names in turn': ['function Card(props) { const { box } = props; const { user, other } = box; return <>{user.name}{other.name}</>; }', 'AA'],
  'by a name for a path': ['function Card(props) { const user = props.box.user; return <>{user.name}{props.list[1].name}</>; }', 'AB'],
};

for (const [way, [parts, text]] of Object.entries(NESTED)) {
  shows(`requests in an object in the props: ${way}`, { parts, shown: '<Card box={{ user: a, other: row }} list={[a, b]} />', text });
}

const LOCAL: Readonly<Record<string, Omit<Page, 'text'>>> = {
  'what is left of an object': { inside: 'const { one, ...left } = { one: b, two: a };', shown: '{left.two.name}{one.name}' },
  'an object in an object': { inside: 'const { box } = { box: { one: a, two: b } };', shown: '{box.one.name}{box.two.name}' },
  'what is left of a list': { inside: 'const [one, ...left] = [a, b];', shown: '{one.name}{left[0].name}' },
  'a loop over a list': { inside: 'const held = [a, b]; let said = ""; for (const one of held) said += one.name;', shown: '{said}' },
  'a loop over objects': { inside: 'const held = [{ user: a }, { user: b }]; let said = ""; for (const { user } of held) said += user.name;', shown: '{said}' },
  'a loop over what is left of objects': { inside: 'const held = [{ id: 1, user: a }, { id: 2, user: b }]; let said = ""; for (const { id, ...left } of held) said += left.user.name;', shown: '{said}' },
  'names given later': { inside: 'const held = { one: a, two: b }; let one = null; let left = {}; ({ one, ...left } = held);', shown: '{one.name}{left.two.name}' },
  'two names that change places': { inside: 'let one = b; let two = a; [one, two] = [two, one];', shown: '{one.name}{two.name}' },
  'an object a function gives': { inside: 'const held = () => ({ one: a, two: b }); const { one, two } = held();', shown: '{one.name}{two.name}' },
};

for (const [way, page] of Object.entries(LOCAL)) {
  shows(`requests in a value: ${way}`, { ...page, text: 'AB' });
}

/** `{said(a, b)}`. */
const GIVEN: Readonly<Record<string, string>> = {
  'by their index': 'const said = (...all) => all[0].name + all.at(1).name;',
  'by their names': 'const said = (...[one, two]) => one.name + two.name;',
  'mapped': 'const said = (...all) => all.map((one) => one.name).join("");',
  'mapped by a pattern': 'const said = (...all) => all.map(({ name }) => name).join("");',
  'added up': 'const said = (...all) => all.reduce((text, one) => text + one.name, "");',
  'in a loop': 'const said = (...all) => { let text = ""; for (const one of all) text += one.name; return text; };',
  'given on one by one': 'const inner = (one, two) => one.name + two.name; const said = (...all) => inner(...all);',
  'given on as a list': 'const inner = (list) => list[0].name + list[1].name; const said = (...all) => inner(all);',
};

for (const [way, parts] of Object.entries(GIVEN)) {
  shows(`requests among the arguments: ${way}`, { parts, shown: '{said(a, b)}', text: 'AB' });
}

/**
 * `<Card text={() => a.name} />`: a function that waits, whoever calls it. A condition whose test calls it is in
 * `given.dom.test.ts`, since the reference decides one before the function has its data.
 */
const FUNCTIONS: Readonly<Record<string, string>> = {
  'called by its name': 'function Card({ text }) { return <>{text()}</>; }',
  'called by its path': 'function Card(props) { return <>{props.text()}</>; }',
  'called in what is left of the props': 'function Card({ other, ...others }) { return <>{others.text()}</>; }',
  'given on': 'function Inner({ say }) { return <>{say()}</>; } function Card({ text }) { return <Inner say={text} />; }',
  'spread on': 'function Inner({ text }) { return <>{text()}</>; } function Card(props) { return <Inner {...props} />; }',
  'given to a function': 'const run = (say) => say(); function Card({ text }) { return <>{run(text)}</>; }',
  'read for another value': 'function Card({ text }) { const said = text(); return <>{said}</>; }',
};

for (const [way, parts] of Object.entries(FUNCTIONS)) {
  shows(`a function in the props that reads a request: ${way}`, { parts, shown: '<Card text={() => a.name} />', text: 'A' });
}

shows('a function child that reads a request', {
  parts: 'function Card({ children }) { return <>{children(1)}</>; }',
  shown: '<Card>{(id) => <b>{id}{a.name}</b>}</Card>',
  text: '1A',
});
shows('a function in the props that is given a request', {
  parts: 'function Card({ user, text }) { return <>{text(user)}</>; }',
  shown: '<Card user={a} text={(user) => user.name} />',
  text: 'A',
});
