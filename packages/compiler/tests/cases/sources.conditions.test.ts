/**
 * What a condition reads. A guard asks which values the code it stands before needs, and to know which side of a condition
 * that will be, it runs the condition's test ahead of the code. So the test waits for what it reads as the code does, whether
 * or not the same name is read beside it, and whether or not the compiler can name the request (wiki/compiler/sources.md,
 * "A branch asks only for what is not settled" and "Reads the compiler cannot name").
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

/** `text` is shown once each request of `needs` has its answer, and `loading` until then. */
interface Shape {
  readonly form: string;
  readonly declared?: string;
  readonly shown: string;
  readonly needs: string;
  readonly text: string;
}

const orders = [['a', 'b', 'c'], ['b', 'c', 'a']] as const;

function waits(title: string, declared: string, { form, declared: more = '', shown, needs, text }: Shape): void {
  for (const order of orders) {
    behaves(`${title}: ${form}, answered in the order ${order.join(', ')}`, {
      source: `
        import { $fetch, Group } from '@auwla/data';
        export function App() {
          ${declared}
          const b = $fetch('/b');
          const c = $fetch('/c');
          let n = 0;
          ${more}
          return <main>
            <button onClick={() => n++}>{n}</button>
            <Group pending={() => <i>loading</i>} error={() => <i>failed</i>}><p>${shown}</p></Group>
          </main>;
        }`,
      steps: [
        ...order.map((name) => ({ respond: `/${name}`, value: { ok: true, name: name.toUpperCase() } })),
        { click: 'button' },
      ],
      check(container, observation) {
        const answered = order.slice(0, observation) as readonly string[];
        const ready = [...needs].every((name) => answered.includes(name));
        expect(container.querySelector('p')!.textContent).toBe(ready ? text : 'loading');
      },
    });
  }
}

const named: Shape[] = [
  { form: 'with ?', shown: '{(a.ok ? b.name : "x") + a.name}', needs: 'ab', text: 'BA' },
  { form: 'with &&', shown: '{(a.ok && b.name) + a.name}', needs: 'ab', text: 'BA' },
  { form: 'with ||', shown: '{(a.off || b.name) + a.name}', needs: 'ab', text: 'BA' },
  { form: 'with ??', shown: '{(a.off ?? b.name) + a.name}', needs: 'ab', text: 'BA' },
  { form: 'in a literal', declared: 'const words = { text: a.ok ? b.name : "x", more: a.name };', shown: '{words.text + words.more}', needs: 'ab', text: 'BA' },
  { form: 'inside another condition', shown: '{(n > -1 ? (a.ok ? b.name : "x") : "y") + a.name}', needs: 'ab', text: 'BA' },
  { form: 'inside the condition of another request', shown: '{(b.ok ? (a.ok ? b.name + c.name : "x") : "y") + a.name}', needs: 'abc', text: 'BCA' },
  { form: 'in the test of another condition', shown: '{((a.ok ? b.ok : c.ok) ? c.name : "x") + a.name}', needs: 'abc', text: 'CA' },
  { form: 'with if', declared: 'let text = ""; if (n > -1) { text = a.name; if (a.ok) text += b.name; else text += c.name; }', shown: '{text}', needs: 'ab', text: 'AB' },
  { form: 'with switch', declared: 'let text = ""; if (n > -1) { text = a.name; switch (a.ok) { case b.ok: text += b.name; break; default: text += c.name; } }', shown: '{text}', needs: 'ab', text: 'AB' },
  { form: 'in two cases of one switch', declared: 'let text = ""; switch (true) { case a.off: text = c.name; break; case a.ok: text = a.name + b.name; break; default: text = "x"; }', shown: '{text}', needs: 'ab', text: 'AB' },
  { form: 'by a function', declared: 'const ok = () => a.ok;', shown: '{(ok() ? b.name : "x") + a.name}', needs: 'ab', text: 'BA' },
];

for (const shape of named) {
  waits('a condition on a request that is read beside it too', "const a = $fetch('/a');", shape);
}

const unnamed: Shape[] = [
  { form: 'with ?', shown: '{held[n % 1].ok ? b.name : "x"}', needs: 'ab', text: 'B' },
  { form: 'with &&', shown: '{held[n % 1].ok && b.name}', needs: 'ab', text: 'B' },
  { form: 'with ||', shown: '{held[n % 1].off || b.name}', needs: 'ab', text: 'B' },
  { form: 'with ??', shown: '{held[n % 1].off ?? b.name}', needs: 'ab', text: 'B' },
  { form: 'for another value', declared: 'const text = held[n % 1].ok ? b.name : "x";', shown: '{text}', needs: 'ab', text: 'B' },
  { form: 'inside another condition', shown: '{(n > -1 ? (held[n % 1].ok ? b.name : "x") : "y") + c.name}', needs: 'abc', text: 'BC' },
  { form: 'with if', declared: 'let text = "-"; if (held[n % 1].ok) text = b.name; else text = c.name;', shown: '{text}', needs: 'ab', text: 'B' },
  { form: 'with switch', declared: 'let text = "-"; switch (held[n % 1].ok) { case true: text = b.name; break; default: text = c.name; }', shown: '{text}', needs: 'ab', text: 'B' },
  { form: 'in a case', declared: 'let text = "-"; switch (n < 5) { case held[n % 1].ok: text = b.name; break; default: text = c.name; }', shown: '{text}', needs: 'ab', text: 'B' },
  { form: 'by a function', declared: 'const ok = () => held[n % 1].ok;', shown: '{ok() ? b.name : "x"}', needs: 'ab', text: 'B' },
  { form: 'in an attribute', shown: '<b title={held[n % 1].ok ? b.name : "x"}>{b.name}</b>', needs: 'ab', text: 'B' },
  { form: 'in a row', declared: 'const rows = [1].map((id) => ({ id, text: held[n % 1].ok ? b.name : "x" }));', shown: '{rows.map((row) => <b key={row.id}>{row.text}</b>)}', needs: 'ab', text: 'B' },
  { form: 'in a pattern', declared: 'const { name } = held[n % 1].ok ? b : c;', shown: '{name}', needs: 'ab', text: 'B' },
  { form: 'for the address of another request', declared: 'const next = $fetch(held[n % 1].ok ? "/b" : "/c");', shown: '{next.name}', needs: 'ab', text: 'B' },
];

for (const shape of unnamed) {
  waits('a condition on a request without a name', "const held = [$fetch('/a')];", shape);
}

behaves('a case that is fallen through to: what it tests is not read, so it is not waited for', {
  source: `
    import { $fetch, Group } from '@auwla/data';
    export function App() {
      const a = $fetch('/a');
      const b = $fetch('/b');
      let text = '';
      switch (a.kind) {
        case 'one': text = 'one';
        case b.kind: text += '!'; break;
        default: text = 'other';
      }
      return <Group pending={() => <i>loading</i>}><p>{text}</p></Group>;
    }`,
  steps: [
    { respond: '/a', value: { kind: 'one' } },
    { respond: '/b', value: { kind: 'two' } },
  ],
  check(container, observation) {
    expect(container.textContent).toBe(['loading', 'one!', 'one!'][observation]!);
  },
});

for (const [how, declared, test] of [
  ['with a name', "const a = $fetch('/a');", 'a.ok'],
  ['without a name', "const a = $fetch('/a'); const held = new Map([['a', $fetch('/a')]]);", 'held.get("a").ok'],
] as const) {
  behaves(`a condition on a request ${how}: fails with it, and comes back with it`, {
    source: `
      import { $fetch, $track, Group } from '@auwla/data';
      export function App() {
        ${declared}
        const b = $fetch('/b');
        return <main>
          <button onClick={() => { $track(a).refresh(); }} />
          <Group pending={() => <i>loading</i>} error={() => <i>failed</i>}><p>{(${test} ? b.name : 'x') + '!'}</p></Group>
        </main>;
      }`,
    steps: [
      { rejectRequest: '/a', message: 'no' },
      { click: 'button' },
      { respond: '/a', value: { ok: true } },
      { respond: '/b', value: { name: 'B' } },
      { click: 'button' },
      { respond: '/a', value: { ok: false } },
    ],
    check(container, observation) {
      expect(container.textContent).toBe(['loading', 'failed', 'loading', 'loading', 'B!', 'B!', 'x!'][observation]!);
    },
  });
}
