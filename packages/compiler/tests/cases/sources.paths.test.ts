/**
 * A request that a component is given, and reads by a path: `props.count`, where `<Card count={count} />`. To the person who
 * writes the app that is the same as `{ count }`, so wherever a name gives the data of a request, a path does too, and where a
 * name hands the request on, or asks for its status, so does a path (wiki/compiler/sources.md, "Names and paths").
 */
import { expect } from 'bun:test';
import type { Step } from '../harness/case';
import { behaves } from '../harness/run';

const DATA = { count: 1, flag: false, text: 'A', list: ['x', 'y'], user: { id: 1, name: 'Ada' } };
const names = Object.keys(DATA) as (keyof typeof DATA)[];
const answers: Step[] = names.map((name) => ({ respond: `/${name}`, value: DATA[name] }));

/** A page whose `Card` is given a request in each attribute, or in one object of them. */
const page = (card: string, given = names.map((name) => `${name}={${name}}`).join(' ')) => `
  import { $fetch, $track, Group } from '@auwla/data';
  const same = (value) => value;
  ${card}
  export function App() {
    ${names.map((name) => `const ${name} = $fetch('/${name}');`).join('\n    ')}
    return <main><Group pending={() => <i>loading</i>} error={() => <i>failed</i>}><Card ${given} /></Group></main>;
  }`;

/** What `Card` shows of `props`, and the HTML of that once all has its answer. */
const USES: Readonly<Record<string, readonly [shown: string, html: string]>> = {
  'shown': ['{props.count}', '1'],
  'added to': ['{props.count + 1}', '2'],
  'written in a template': ['{`${props.text}!`}', 'A!'],
  'compared': ['{props.text === "A" ? "yes" : "no"}', 'yes'],
  'tested': ['{props.flag ? "on" : "off"}', 'off'],
  'negated': ['{!props.flag ? "off" : "on"}', 'off'],
  'before an and': ['{props.count && "on"}', 'on'],
  'before an or': ['{props.flag || "off"}', 'off'],
  'chosen of two': ['{props.flag ? props.text : props.count}', '1'],
  'spread in a list': ['{[...props.list].length}', '2'],
  'spread in an object': ['{JSON.stringify({ ...props.user })}', '{"id":1,"name":"Ada"}'],
  'given to a function of the language': ['{Math.max(props.count, 0)}', '1'],
  'made a text': ['{JSON.stringify(props.user)}', '{"id":1,"name":"Ada"}'],
  'given to a function of the app': ['{same(props.count) + 1}', '2'],
  'an entry of a list': ['{[props.count, props.text].join("-")}', '1-A'],
  'an entry of an object': ['{JSON.stringify({ at: props.count })}', '{"at":1}'],
  'asked for its type': ['{typeof props.count}', 'number'],
  'a key': ['{props.list[props.count]}', 'y'],
  'looked into': ['{"name" in props.user ? "yes" : "no"}', 'yes'],
  'an attribute of an element': ['<b title={props.text}>b</b>', '<b title="A">b</b>'],
  'a part of a class': ['<b class={["k", props.text].join(" ")}>b</b>', '<b class="k A">b</b>'],
  'read in each row': ['{props.list.map((one) => <b key={one}>{one + props.count}</b>)}', '<b>x1</b><b>y1</b>'],
};

function shows(title: string, source: string, html: string): void {
  behaves(title, {
    source,
    steps: answers,
    check(container, observation) {
      if (observation === answers.length) expect(container.querySelector('p')!.innerHTML.replace(/<!--.*?-->/g, '')).toBe(html);
    },
  });
}

for (const [use, [shown, html]] of Object.entries(USES)) {
  shows(`a request by a path: ${use}`, page(`function Card(props) { return <p>${shown}</p>; }`), html);
}

const ALL = `all={{ ${names.join(', ')} }}`;
const WAYS: Readonly<Record<string, (shown: string) => string>> = {
  'by another name for the props': (shown) => page(`function Card(props) { const all = props; return <p>${shown.replaceAll('props.', 'all.')}</p>; }`),
  'in the rest of the props': (shown) => page(`function Card({ other, ...rest }) { return <p>${shown.replaceAll('props.', 'rest.')}</p>; }`),
  'in an object in the props': (shown) => page(`function Card(props) { return <p>${shown.replaceAll('props.', 'props.all.')}</p>; }`, ALL),
  'by an optional path': (shown) => page(`function Card(props) { return <p>${shown.replaceAll('props.', 'props?.')}</p>; }`),
  'by a key in quotes': (shown) => page(`function Card(props) { return <p>${shown.replace(/props\.(\w+)/g, 'props["$1"]')}</p>; }`),
  'in a component inside': (shown) => page(`
    function Inner(props) { return <p>${shown}</p>; }
    function Card(props) { return <Inner count={props.count} flag={props.flag} text={props.text} list={props.list} user={props.user} />; }`),
  'in a component given all of them': (shown) => page(`
    function Inner(props) { return <p>${shown}</p>; }
    function Card(props) { return <Inner {...props} />; }`),
};

for (const [way, write] of Object.entries(WAYS)) {
  for (const use of ['shown', 'tested', 'made a text']) {
    const [shown, html] = USES[use]!;
    shows(`a request ${way}: ${use}`, write(shown), html);
  }
}

const VALUES: Readonly<Record<string, readonly [declared: string, shown: string, html: string]>> = {
  'or something else, given a name': ['const shown = props.flag || "none";', '{shown}', 'none'],
  'added to a name': ['let total = 5; total += props.count;', '{total}', '6'],
  'in a loop': ['const all = []; for (const one of props.list) all.push(one + "!");', '{all.join()}', 'x!,y!'],
  'in an if': ['let text = "on"; if (!props.flag) text = "off";', '{text}', 'off'],
  'taken apart': ['const { name } = props.user;', '{name}', 'Ada'],
};

for (const [use, [declared, shown, html]] of Object.entries(VALUES)) {
  shows(`a request by a path: ${use}`, page(`function Card(props) { ${declared} return <p>${shown}</p>; }`), html);
}

/** The request itself, which has a status before it has data. */
const STATUS: Readonly<Record<string, string>> = {
  'by a path': 'function Card(props) { return <p>{$track(props.user).pending ? "wait" : props.user.name}</p>; }',
  'by a name for the path': 'function Card(props) { const user = props.user; return <p>{$track(user).pending ? "wait" : user.name}</p>; }',
  'by a name given the path later': 'function Card(props) { let user = null; user = props.user; return <p>{$track(user).pending ? "wait" : user.name}</p>; }',
  'by a path in the rest of the props': 'function Card({ other, ...rest }) { return <p>{$track(rest.user).pending ? "wait" : rest.user.name}</p>; }',
  'by a function given the path': 'const waits = (request) => $track(request).pending; function Card(props) { return <p>{waits(props.user) ? "wait" : props.user.name}</p>; }',
};

for (const [way, card] of Object.entries(STATUS)) {
  behaves(`the status of a request ${way}`, {
    source: page(card),
    steps: [{ respond: '/user', value: DATA.user }],
    check(container, observation) {
      expect(container.querySelector('p')!.textContent).toBe(observation === 0 ? 'wait' : 'Ada');
    },
  });
}

behaves('a request by a path, in a handler', {
  source: page(`function Card(props) {
    let seen = '';
    return <p><button onClick={() => { seen = props.count + JSON.stringify(same(props.user)); }}>see</button>{seen}</p>;
  }`),
  steps: [...answers, { click: 'button' }],
  check(container, observation) {
    if (observation > answers.length) expect(container.querySelector('p')!.textContent).toBe('see1{"id":1,"name":"Ada"}');
  },
});
