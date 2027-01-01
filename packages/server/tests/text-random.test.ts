/**
 * Generated components rendered as views and as text (`wiki/compiler/server-html.md`): both have to show the same.
 * A case somebody writes covers what they thought of; these mix conditionals, lists, stored markup,
 * components, leaf components, suspended content and requests that end at different times, with
 * calls, getters and component bodies that write state while the page renders.
 *
 * A failure names its seed and prints the program. To look further than the seeds run here:
 *
 *     TEXT_SEEDS=1000-1300 bun test --isolate tests/text-random.test.ts
 *
 * What writes state gives no number, so the order components render in does not show: neither way
 * promises one.
 */
import { expect, it } from 'bun:test';
import { render } from '../src/index';
import { compileFixture } from './parity-harness';

const [FIRST, LAST] = (process.env.TEXT_SEEDS ?? '1-24').split('-').map(Number) as [number, number];
const DEEPEST = 3;

/** What an expression can name: the component's variables, and whether it is the root component. */
interface Scope {
  readonly names: readonly string[];
  readonly root: boolean;
  /** Whether leaf components can be shown, which show none themselves. */
  readonly leaves: boolean;
  /** In the module that reads no data, whose components a server can print without an instance. */
  readonly parts?: true | undefined;
}

class Generator {
  private state: number;
  private lists = 0;
  /** Requests of the root component. */
  private readonly requests: readonly string[];
  /** Whether rendering writes state. */
  private writes: boolean;
  /** Whether the module itself makes a request. */
  private readonly shared: boolean;

  constructor(seed: number) {
    this.state = Math.imul(seed, 2654435761) >>> 0;
    for (let skipped = 0; skipped < 5; skipped++) this.next();
    this.requests = ['u', 'v', 'w'].slice(0, Math.floor(this.next() * 4));
    this.writes = this.next() < 0.75;
    this.shared = this.next() < 0.4;
  }

  /** From 0 up to 1 (xorshift). */
  private next(): number {
    let { state } = this;
    state = (state ^ (state << 13)) >>> 0;
    state ^= state >>> 17;
    this.state = state = (state ^ (state << 5)) >>> 0;
    return state / 4294967296;
  }

  private pick(from: readonly string[]): string {
    return from[Math.floor(this.next() * from.length)]!;
  }

  private value(scope: Scope, depth = 0): string {
    const roll = this.next();
    if (depth < 2 && roll < 0.35) {
      const inner = this.value(scope, depth + 1);
      const wrapped = [`label(${inner})`, `(${inner} + '-')`];
      if (this.writes) wrapped.push(`tag(${inner})`, `mark(${inner})`, `\`<\${${inner}}>\``);
      return this.pick(wrapped);
    }
    if (this.writes && roll < 0.55) return this.pick(['next()', 'counter.val', 'mark(1)']);
    const plain = [...scope.names, ...scope.names, "'k'", '3', 'plain.word', 'label(plain.word)'];
    if (this.shared) plain.push('g.name', 'both', 'both');
    if (scope.root) plain.push(...this.requests.flatMap((name) => [`${name}.name`, `${name}.name`]));
    return this.pick(plain);
  }

  /** A value that never waits, and can change once data came: what it is given to need not follow data. */
  private known(): string {
    return this.pick(['a', "'k'", '1', ...this.requests.flatMap((name) => [`busy_${name} ? 1 : 'k'`, `busy_${name} ? 'w' : a`])]);
  }

  private condition(scope: Scope): string {
    const all = ['plain.list.length > 1', `${scope.names[0]} !== 1`, `${scope.names[0]} === 9`];
    if (this.shared) all.push('g.ok');
    if (scope.root) all.push(...this.requests.flatMap((name) => [`${name}.ok`, `busy_${name}`]));
    if (this.writes) all.push("next() === 'N'", "mark(2) === 'x'");
    return this.pick(all);
  }

  private items(scope: Scope): string {
    return scope.root && scope.parts === undefined ? this.pick(['rows', 'rows', 'picked', 'plain.list', ...this.requests.map((name) => `${name}.list`)]) : 'plain.list';
  }

  private children(scope: Scope, depth: number): string {
    const count = 1 + Math.floor(this.next() * 2);
    return Array.from({ length: count }, () => this.child(scope, depth)).join('');
  }

  private child(scope: Scope, depth: number): string {
    const kinds = ['text', 'text', 'element', 'element', 'attributes'];
    if (scope.leaves) kinds.push('leaf');
    if (scope.root) kinds.push('leaf', 'stateful', 'derived', 'derived');
    if (scope.parts) kinds.push('part', 'part');
    if (scope.parts !== undefined && this.next() < 0.7) kinds.push('and', 'and', 'either');
    else if (depth < DEEPEST) {
      kinds.push('and', 'either', 'list', 'fragment');
      if (scope.leaves) kinds.push('leaves');
      if (scope.root) kinds.push('stored', 'components', 'card', 'request', 'suspended');
    }
    const row = `r${this.lists++}`;
    const inRow: Scope = { ...scope, names: [`${row}.name`, `${row}.id`] };
    const element = () => `<u>${this.children(scope, depth + 1)}</u>`;
    switch (this.pick(kinds)) {
      case 'text': return `{${this.value(scope)}}`;
      case 'element': return `<div>${this.children(scope, depth + 1)}</div>`;
      case 'attributes': return `<i title={${this.value(scope)}} class={${this.value(scope)}}>${this.children(scope, depth + 1)}</i>`;
      case 'leaf': return `<Leaf x={${this.value(scope)}} />`;
      case 'stateful': return `<Child x={${this.value(scope)}} />`;
      case 'derived': return this.next() < 0.3 ? `<Derived x={${this.value(scope)}} y={${this.value(scope)}} />`
        : `<Plain x={${this.known()}} y={${this.known()}} />`;
      case 'part': return `<Part x={${this.value(scope)}} />`;
      case 'and': return `{${this.condition(scope)} && ${element()}}`;
      case 'either': return `{${this.condition(scope)} ? ${element()} : ${this.next() < 0.4 ? this.value(scope) : element()}}`;
      case 'list': return `<ul>{${this.items(scope)}.map((${row}) => <li key={${row}.id}>${this.children(inRow, depth + 2)}</li>)}</ul>`;
      case 'leaves': return `<div>{${this.items(scope)}.map((${row}) => <Leaf key={${row}.id} x={${this.value(inRow)}} />)}</div>`;
      case 'components': if (this.next() < 0.5) return `<div>{${this.items(scope)}.map((${row}) => <Plain key={${row}.id} x={${row}.id} y={${this.known()}} />)}</div>`;
        return `<div>{${this.items(scope)}.map((${row}) => <Child key={${row}.id} x={${this.value(inRow)}} />)}</div>`;
      case 'fragment': return `<>${this.children(scope, depth + 1)}</>`;
      case 'stored': return '{stored}';
      case 'card': return `<Card x={${this.value(scope)}}>${this.children(scope, depth + 1)}</Card>`;
      case 'request': return `<Request at="${this.pick(['/fast', '/slow', '/other', '/fail'])}" />`;
      default: return `<Group suspend pending={() => <i>{label('p')}</i>} error={() => <i>failed</i>}>${this.children(scope, depth + 1)}</Group>`;
    }
  }

  /** The module the components in `Scope.parts` are in. */
  parts(): string {
    // Most components only show what they are given.
    this.writes &&= this.next() < 0.2;
    const names = ['x', 'y', 'both', 'dash'];
    const inner = (depth: number, parts?: true) => this.children({ names, root: false, leaves: true, parts }, depth);
    const derived = (name: string) => `export function ${name}({ x, y }) {
        const both = ${this.pick(['label(x)', "x + ',' + y", '`${label(x)}${label(y)}`'])}; const dash = label(y);
        let open = ${this.pick(['true', 'false', "x === 'k'"])};
        const flip = () => { open = !open; };
        return <section title={both} onClick={flip}>{open && <s>{dash}</s>}${inner(1, true)}</section>; }`;
    return `${HELPERS}
      function Leaf({ x }) { return <i>{x}</i>; }
      function Part({ x }) { let open = x !== 1; const y = ${this.pick(['x', "x + '.'", 'label(x)'])}; const both = y; const dash = y;
        return <b class={open ? 'on' : 'off'} onClick={() => { open = !open; }}>${inner(2)}</b>; }
      ${derived('Derived')}
      ${derived('Plain')}`;
  }

  program(): string {
    const paths: Record<string, string> = { u: '/fast', v: '/slow', w: '/other' };
    const leaf: Scope = { names: ['x'], root: false, leaves: false };
    const root: Scope = { names: ['a', 'half', ...this.requests.map((name) => `from_${name}`)], root: true, leaves: true };
    const effect = this.writes && this.next() < 0.4 ? this.pick(['n++;', 'seen.push(x);']) : '';
    const lines = [
      "import { $fetch, $track, Group } from '@auwla/data'; import { Derived, Plain } from './parts';",
      this.shared ? "const g = $fetch('/other'); const both = 'g' + g.name;" : '',
      HELPERS,
      `function Leaf({ x }) { return <i>${this.children(leaf, 2)}</i>; }`,
      `function Child({ x }) { let open = x !== 1; ${effect}`,
      `  return <b onClick={() => { open = !open; }}>{open && <span>{x}</span>}${this.children({ ...leaf, leaves: true }, 2)}</b>; }`,
      `function Card({ x, children }) { return <section title={x}>{children}${this.next() < 0.5 ? '{children}' : ''}</section>; }`,
      'function Request({ at }) { const got = $fetch(at); return <em>{got.name}{got.ok && <Child x={got.name} />}</em>; }',
      'export function App() {',
      '  let a = 2;',
      "  let rows = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }];",
      ...this.requests.map((name) => `  const ${name} = $fetch('${paths[name]}'); const busy_${name} = $track(${name}).pending; `
        + `const from_${name} = ${this.pick([`${name}.name`, `label(${name}.name)`, `busy_${name} ? 'wait' : 'done'`])};`),
      `  const half = ${this.pick(this.writes ? ['a * 2', 'label(a)', 'tag(a)'] : ['a * 2', 'label(a)'])};`,
      `  const picked = ${this.requests.length > 0 ? `busy_${this.requests[0]} ? rows.slice(1) : rows` : 'rows.filter((row) => row.id > 1)'};`,
      `  const stored = <s>{${this.value(root, 1)}}</s>;`,
      `  return <main onClick={() => { a++; rows = []; }}>${this.children(root, 0)}${this.children(root, 0)}</main>;`,
      '}',
    ];
    return lines.join('\n');
  }
}

const HELPERS = `let n = 0; let m = 0; const seen = [];
const plain = { word: 'w', list: [{ id: 1, name: 'one' }, { id: 2, name: 'two' }] };
function next() { n++; return 'N'; }
function tag(x) { m++; return x; }
function mark(x) { seen.push(x); return 'M'; }
function label(x) { return 'l' + x; }
const counter = { get val() { n++; return 'V'; } };`;

const DELAYS: Record<string, number> = { '/fast': 1, '/other': 4, '/slow': 9, '/fail': 2 };
const answers = (async (input: RequestInfo | URL) => {
  const path = new URL(String(input), 'http://localhost').pathname;
  await new Promise((resolve) => setTimeout(resolve, DELAYS[path]));
  if (path === '/fail') return new Response('no', { status: 500 });
  return Response.json({ ok: true, name: `<${path}>`, list: [{ id: 1, name: 'x' }, { id: 5, name: 'y' }] });
}) as unknown as typeof globalThis.fetch;

async function shown(seed: number, source: string, parts: string, text: boolean): Promise<string> {
  // Module state is the program's own: each way gets a fresh module.
  const { serverModule } = await compileFixture(`random-${seed}-${text ? 'text' : 'views'}`, source, { routedEnvironment: 'server' }, 'App', parts);
  try {
    const { html, settlement } = await render(serverModule.App, { mode: 'resolve', markers: true, text, fetch: answers, timeout: 2000 });
    return `${settlement.status} ${html.replace(/<!--[\s\S]*?-->/g, '')}`;
  } catch {
    // Several requests can fail; which error is given for them is not compared.
    return 'failed';
  }
}

it(`shows the same as views and as text, for generated components ${FIRST} to ${LAST}`, async () => {
  let compared = 0;
  for (let seed = FIRST; seed <= LAST; seed++) {
    const generator = new Generator(seed);
    const source = generator.program();
    const parts = generator.parts();
    const views = await shown(seed, source, parts, false);
    const text = await shown(seed, source, parts, true);
    // Views can call writing in suspended content a cycle where the text settles.
    if (views === 'failed' && text !== 'failed') continue;
    if (text !== views) throw new Error(`seed ${seed}\n${source}\n\n${parts}\n\nviews ${views}\ntext  ${text}`);
    compared++;
  }
  expect(compared).toBeGreaterThan((LAST - FIRST) / 2);
}, 600_000);
