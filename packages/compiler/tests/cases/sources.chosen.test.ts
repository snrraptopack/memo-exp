/**
 * Data of a request that a condition chooses, `{open ? <Form /> : user.name}`, or that a component returns, as in
 * `function Name({ user }) { return user.name; }`. Each is shown by itself, and not as what stands between braces, so each
 * has to wait by itself (wiki/compiler/sources.md, "What is shown by itself"). All of these crashed while the request loaded.
 */
import { expect } from 'bun:test';
import type { Step } from '../harness/case';
import { behaves } from '../harness/run';

const DATA = { id: 1, name: 'Ada', none: '', rows: [{ id: 1, name: 'one' }, { id: 2, name: 'two' }] };

const page = (card: string, given = '<Card user={user} open={open} />') => `
  import { $fetch, Group } from '@auwla/data';
  function Form() { return <b>form</b>; }
  const nameOf = (one) => one.name;
  ${card}
  export function App() {
    const user = $fetch('/user');
    let open = false;
    return <main>
      <button onClick={() => { open = !open; }}>open</button>
      <Group pending={() => <i>loading</i>} error={() => <i>failed</i>}>${given}</Group>
    </main>;
  }`;

/** What `Card` returns, and the text of that with its data. */
const CARDS: Readonly<Record<string, readonly [card: string, text: string, given?: string]>> = {
  'text beside an element': ['function Card({ user, open }) { return <p>{open ? <b>form</b> : user.name}</p>; }', 'Ada'],
  'text beside a component': ['function Card({ user, open }) { return <p>{open ? <Form /> : user.name}</p>; }', 'Ada'],
  'text in the first place': ['function Card({ user, open }) { return <p>{!open ? user.name : <Form />}</p>; }', 'Ada'],
  'text by a path': ['function Card(props) { return <p>{props.open ? <Form /> : props.user.name}</p>; }', 'Ada'],
  'text with one that stands in for it': ['function Card({ user, open }) { return <p>{open ? <Form /> : user.none || "none"}</p>; }', 'none'],
  'one of two texts': ['function Card({ user, open }) { return <p>{open ? <Form /> : user.id === 1 ? user.name : user.id}</p>; }', 'Ada'],
  'one of two texts, by a request': ['function Card({ user, open }) { return <p>{open ? <Form /> : user.none ? "some" : "none"}</p>; }', 'none'],
  'text after an and': ['function Card({ user, open }) { return <p>{!open && (user.id > 1 ? <Form /> : user.name)}</p>; }', 'Ada'],
  'a list with text in it': ['function Card({ user, open }) { return <p>{open ? <Form /> : [user.name, "!"]}</p>; }', 'Ada!'],
  'rows': ['function Card({ user, open }) { return <p>{open ? <Form /> : user.rows.map((row) => <i key={row.id}>{row.name}</i>)}</p>; }', 'onetwo'],
  'rows after an and': ['function Card({ user, open }) { return <p>{!open && user.rows.map((row) => <i key={row.id}>{row.name}</i>)}</p>; }', 'onetwo'],
  'what a function makes of it': ['function Card({ user, open }) { return <p>{open ? <Form /> : nameOf(user)}</p>; }', 'Ada'],
  'what a function reads of it': ['function Card({ user, open }) { const said = () => user.name; return <p>{open ? <Form /> : said()}</p>; }', 'Ada'],
  'what a function in the props reads of it': ['function Card({ said, open }) { return <p>{open ? <Form /> : said()}</p>; }', 'Ada', '<Card said={() => user.name} open={open} />'],
  'a derived value': ['function Card({ user, open }) { const name = user.name; return <p>{open ? <Form /> : name}</p>; }', 'Ada'],
  'an attribute that waits': ['function Card({ name, open }) { return <p>{open ? <Form /> : name}</p>; }', 'Ada', '<Card name={user.name} open={open} />'],
  'returned text': ['function Card({ user }) { return user.name; }', 'Ada'],
  'a returned condition': ['function Card({ user, open }) { return open ? <Form /> : user.name; }', 'Ada'],
  'what an arrow returns': ['const Card = ({ user, open }) => open ? <Form /> : user.name;', 'Ada'],
  'a return beside one of markup': ['function Card({ user, open }) { if (open) return <Form />; return user.name; }', 'Ada'],
  'a returned condition beside markup': ['function Card({ user, open }) { if (open) return <Form />; return user.none ? "some" : user.name; }', 'Ada'],
  'a returned and beside markup': ['function Card({ user, open }) { if (open) return <Form />; return user.id && user.name; }', 'Ada'],
  'a return in a switch': ['function Card({ user, open }) { switch (open) { case true: return <Form />; default: return user.name; } }', 'Ada'],
  'a return after a value of its own': ['function Card({ user, open }) { if (open) return <Form />; const name = user.name; return name + "!"; }', 'Ada!'],
};

const steps: Step[] = [{ click: 'button' }, { click: 'button' }, { respond: '/user', value: DATA }, { click: 'button' }, { click: 'button' }];

for (const [what, [card, text, given]] of Object.entries(CARDS)) {
  behaves(`a request in what is shown by itself: ${what}`, {
    source: page(card, given),
    steps,
    check(container, observation) {
      const open = observation === 1 || observation === 4;
      const shown = what === 'returned text' || !open ? (observation < 3 ? 'loading' : text) : what.endsWith('after an and') ? 'false' : 'form';
      expect(container.querySelector('main')!.textContent.replace(/^\s*open\s*/, '').trim() || 'false').toBe(shown);
    },
  });
}

for (const what of ['text beside an element', 'rows', 'returned text', 'a return beside one of markup']) {
  behaves(`a request that fails in what is shown by itself: ${what}`, {
    source: page(CARDS[what]![0]),
    steps: [{ rejectRequest: '/user', message: 'no' }],
    check(container, observation) {
      expect(container.querySelector('i')!.textContent).toBe(observation === 0 ? 'loading' : 'failed');
    },
  });
}
