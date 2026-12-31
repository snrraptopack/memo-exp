/**
 * The proof of what can wait (`reach.ts`) against no proof at all, on generated programs: lists made
 * from several requests by array methods, functions, branches and objects, shown as rows and
 * components. A graph with `eval` in it keeps every guard, so the same program compiled beside such
 * a module is the reference. Both must show the same page before any answer, after each answer in
 * any order, after a failure, and after a click.
 *
 * `REACH_SEEDS=1-2000` runs more of them.
 */
import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../../tests/harness/compilers';
import { compileModules } from '../../pipeline';

const [FIRST, LAST] = (process.env.REACH_SEEDS ?? '1-60').split('-').map(Number) as [number, number];
const SOURCES = ['a', 'b', 'c'] as const;
const hosts: HTMLElement[] = [];

afterEach(() => {
  clearCompiledApps();
  for (const host of hosts.splice(0)) host.remove();
});

class Generator {
  #state: number;
  #count = 0;

  constructor(seed: number) {
    this.#state = Math.imul(seed, 2654435761) >>> 0 || 1;
    for (let skipped = 0; skipped < 5; skipped++) this.next();
  }

  /** From 0 up to 1 (xorshift). */
  next(): number {
    let state = this.#state;
    state = (state ^ (state << 13)) >>> 0;
    state ^= state >>> 17;
    this.#state = state = (state ^ (state << 5)) >>> 0;
    return state / 4294967296;
  }

  pick<T>(from: readonly T[]): T {
    return from[Math.floor(this.next() * from.length)]!;
  }

  source(): string {
    return this.pick(SOURCES);
  }

  /** Text or a number read from a row, a request or state. */
  value(row: string): string {
    return this.pick([`${row}.name`, `${row}.id`, `${row}.score`, `${this.source()}.name`, 'n', "'k'", `word(${row}.name)`, 'box.kept.name', 'box.own',`user().name`]);
  }

  test(row: string): string {
    return this.pick([`${row}.id === ${this.source()}.id`, `${row}.score > 2`, 'n > 0', `${this.source()}.ok`, `${row}.name !== ${this.source()}.name`, `marked(${row})`]);
  }

  /** What a callback makes of a row: another row. */
  row(row: string): string {
    return this.pick([
      row,
      `({ ...${row}, name: ${this.value(row)} })`,
      `${this.test(row)} ? { ...${row}, name: ${this.value(row)} } : ${row}`,
      `${this.test(row)} ? ${row} : { ...${row}, score: ${this.source()}.score }`,
      `{ if (${this.test(row)}) { return { ...${row}, name: ${this.source()}.name }; } const kept = { ...${row} }; return kept; }`,
      `{ const near = ${this.source()}; return { ...${row}, name: near.name + ${row}.id }; }`,
    ]);
  }

  /** An array of rows. */
  rows(known: readonly string[], depth = 0): string {
    const row = `r${this.#count++}`;
    const from = depth < 2 && this.next() < 0.45 ? this.rows(known, depth + 1)
      : this.pick([...known, ...known, `${this.source()}.rows`, `${this.source()}.rows`, 'own', 'none']);
    return this.pick([
      `${from}.map((${row}) => ${this.row(row)})`,
      `${from}.map((${row}) => ${this.row(row)})`,
      `${from}.map(changed)`,
      `${from}.filter((${row}) => ${this.test(row)})`,
      `${from}.flatMap((${row}) => ${this.test(row)} ? [${row}] : [])`,
      `${from}.toSorted((left, right) => left.score - right.score || left.id - right.id)`,
      `${from}.slice(${this.pick(['0', '1'])})`,
      `[...${from}]`,
      `[...${from}, ...added]`,
      `[...added, ...${from}, ...${this.source()}.rows]`,
      `runs([...${from}, ...added]).map((${row}) => ({ ...${row}.row, name: ${row}.name ?? '-' }))`,
      `(${this.test('one')} ? ${from} : ${this.source()}.rows)`,
      `${from}.reduce((all, ${row}) => ${this.test(row)} ? [...all, ${row}] : all, [])`,
    ]);
  }

  /** Text made by a function, which waits for the requests that it reads or is given. */
  made(row: string): string {
    return this.pick([`label(${row})`, `label(${row})`, `nameOf(${this.source()})`, `nameOf(${this.test(row)} ? ${this.source()} : ${this.source()})`,
      `nameOf(better(${this.source()}, ${this.source()}))`, `tagged(${row}).name`, `${this.test(row)} ? label(${row}) : null`, this.value(row)]);
  }

  /** What such functions make, in literals, in lists and as props. */
  shownMade(list: string): string {
    const row = `r${this.#count++}`;
    return this.pick([
      `<p>{runs(${list}).map((${row}) => ${row}.name ?? '-').join(',')}</p>`,
      `<ul>{runs(${list}).map((${row}) => <li key={${row}.row.id}>{${row}.name}{${row}.row.name}{${this.made(`${row}.row`)}}</li>)}</ul>`,
      `<p>{[${this.made('one')}, ${this.made('one')}].map((text) => 'x' + text).join(',')}</p>`,
      `<p>{[label(one), nameOf(${this.source()})].map((text) => String(text).length).join(',')}</p>`,
      `<p>{[${this.made('one')}, ${this.made('one')}].join('-')}</p>`,
      `<p>{[...${list}, tagged(one)].reverse().map((${row}) => ${row}.name).join(',')}</p>`,
      `<p>{[...${list}, { ...one, name: ${this.made('one')} }].sort((left, right) => left.id - right.id)[0].name}</p>`,
      `<p title={${this.made('one')}}>{words.text}{words.list[1]}{words.by.name}</p>`,
      `<Card row={one} text={${this.made('one')}} at={${this.source()}} kept={box.kept} />`,
      `<Card row={tagged(one)} text={words.text} at={better(${this.source()}, ${this.source()})} kept={words.by} />`,
      `<ul>{runs(${list}).map((${row}) => <Card key={${row}.row.id} row={${row}.row} text={${row}.name} at={${this.source()}} kept={${row}} />)}</ul>`,
    ]);
  }

  /** Data that no markup stands around: an arm of a condition, or what a component returns. */
  shownByItself(list: string): string {
    const row = `r${this.#count++}`;
    return this.pick([
      `<p>{${this.test('one')} ? <b>yes</b> : ${this.value('one')}}</p>`,
      `<p>{${this.made('one')} || <b>none</b>}</p>`,
      `<p>{${this.test('one')} ? ${list}.map((${row}) => ${this.value(row)}) : <b>no</b>}</p>`,
      `<p>{${this.test('one')} && ${list}.map((${row}) => <b key={${row}.id}>{${this.value(row)}}</b>)}</p>`,
      `<p>{${this.test('one')} ? <Said row={one} at={${this.source()}} text="t" /> : ${this.test('one')} ? <b>two</b> : ${this.value('one')}}</p>`,
      `<Said row={${this.source()}} at={${this.source()}} text={${this.made('one')}} />`,
      `<Either row={${this.source()}} at={${this.source()}} text={${this.value('one')}} />`,
      `<Rest row={one} at={${this.source()}} text={${this.made('one')}} />`,
      `<ul>{${list}.map((${row}) => <Said key={${row}.id} row={${row}} at={${this.source()}} text={${this.value(row)}} />)}</ul>`,
    ]);
  }

  shown(list: string): string {
    const kind = this.next();
    if (kind < 0.4) return this.shownMade(list);
    if (kind < 0.7) return this.shownByItself(list);
    const row = `r${this.#count++}`;
    return this.pick([
      `<ul>{${list}.map((${row}) => <li key={${row}.id}>{${this.value(row)}}{${this.test(row)} && <b>{${this.value(row)}}</b>}</li>)}</ul>`,
      `<ul>{${list}.map((${row}) => <Row key={${row}.id} row={${row}} name={${this.value(row)}} />)}</ul>`,
      `<p>{${list}.map((${row}) => ${this.value(row)}).join(',')}</p>`,
      `<p title={${this.value('one')}}>{${list}.length}</p>`,
      `<Table rows={${list}} at={${this.source()}} />`,
    ]);
  }

  /** A failure nothing shows is thrown as the page updates, so where a request `fails` all of it is in a `Group`. */
  program(fails: boolean): string {
    const lists: string[] = [];
    const lines = Array.from({ length: 1 + Math.floor(this.next() * 3) }, (_, index) => {
      const line = `const l${index} = ${this.rows(lists)};`;
      lists.push(`l${index}`);
      return line;
    });
    const parts = Array.from({ length: 2 }, () => {
      const inner = this.shown(this.pick(lists));
      return fails || this.next() < 0.5 ? `<Group pending={() => <i>wait</i>} error={() => <i>failed</i>}>${inner}</Group>` : inner;
    });
    // One of the requests can be the module's.
    const shared = this.next() < 0.3 ? this.source() : null;
    const request = (name: string) => `const ${name} = $read(requests.${name}.promise);`;
    return `
      import { $read, Group } from '@auwla/data';
      const requests = globalThis.__reachRequests;
      ${shared === null ? '' : request(shared)}
      function word(text) { return 'w' + text; }
      function nameOf(given) { return given.name; }
      function better(first, second) { return first.ok ? first : second; }
      function Row({ row, name }) { const all = row.name + name; return <li>{all}{row.score}</li>; }
      function Table({ rows, at }) { return <table title={at.name}>{rows.map((row) => <td>{row.name}{at.id === row.id ? '!' : ''}</td>)}</table>; }
      function describe(props) { return props.at.name + props.row.name; }
      function Card(props) {
        const { row, text, at, kept } = props;
        const all = props;
        const { at: near, ...others } = all;
        const said = { text, by: kept.name, near: near.name };
        return <section title={text}>{row.name}{said.text}{said.by}{said.near}{at.id}{others.row.id}{${this.pick(['describe(props)', 'describe(all)', "''"])}}</section>;
      }
      function Said(props) { if (props.at.ok) return <i title={props.text}>{props.text}{props.at.score + 1}</i>; return props.row.name; }
      const Either = (props) => props.row.ok ? <b class={props.at.name}>{[...props.at.rows].length}{props.at.id}</b> : props.text;
      function Rest({ row, ...others }) { return others.at.ok ? others.text : <b>{others.at.name}{row.name}{others.text}</b>; }
      export function App() {
        ${SOURCES.filter((name) => name !== shared).map(request).join('\n        ')}
        let n = 0;
        let own = [{ id: 1, name: 'own', score: 1 }, { id: 2, name: 'two', score: 5 }];
        const none = [];
        const added = [];
        const one = own[0];
        const box = { kept: ${this.source()}, at: n, own: word('box') };
        const user = () => ${this.source()};
        function marked(row) { return row.id === ${this.source()}.id; }
        function changed(row) { return ${this.test('row')} ? { ...row, name: ${this.source()}.name } : row; }
        function label(row) { return ${this.value('row')}; }
        function tagged(row) { return { ...row, name: ${this.pick(['label(row)', `${this.test('row')} ? label(row) : null`, `nameOf(${this.source()})`])} }; }
        function runs(rows) {
          return rows.map((row, index) => {
            const before = rows[index - 1];
            const starts = before === undefined || ${this.test('row')};
            return { row, name: starts ? label(row) : null, score: index };
          });
        }
        const words = { text: ${this.made('one')}, list: [${this.made('one')}, ${this.made('one')}], by: ${this.source()} };
        ${lines.join('\n        ')}
        return <main><button onClick={() => { n++; own = [...own, { id: 9, name: 'new', score: n }]; added.push({ id: 20 + n, name: 'added', score: n }); }}>add</button>${parts.join('')}</main>;
      }`;
  }
}

const ANSWERS = {
  a: { id: 1, name: 'A', score: 3, ok: true, rows: [{ id: 1, name: 'a1', score: 1 }, { id: 2, name: 'a2', score: 4 }] },
  b: { id: 2, name: 'B', score: 0, ok: false, rows: [{ id: 2, name: 'b2', score: 2 }] },
  c: { id: 7, name: 'C', score: 9, ok: true, rows: [] },
};

let loaded = 0;

/** What the page shows before and after each step. */
async function observe(source: string, order: readonly (keyof typeof ANSWERS)[], fails: boolean, everyGuard: boolean): Promise<string[]> {
  // Several ranges of programs can run at the same time.
  const directory = join(import.meta.dirname, `../../../tests/out/reach-random-${FIRST}`);
  mkdirSync(directory, { recursive: true });
  const modules = { './App.tsx': source, ...(everyGuard ? { './other.ts': 'export const run = (text) => eval(text);' } : {}) };
  const file = join(directory, `case-${loaded++}.js`);
  writeFileSync(file, compileModules(modules, { runtimePath: '@auwla/runtime/testing', entries: ['./App.tsx'] })['./App.tsx']!);

  const requests = { a: Promise.withResolvers(), b: Promise.withResolvers(), c: Promise.withResolvers() };
  // A module's request starts when something reads it. If nothing on the page does, its failure is nobody's.
  for (const { promise } of Object.values(requests)) promise.catch(() => {});
  (globalThis as unknown as { __reachRequests: typeof requests }).__reachRequests = requests;
  setScheduler((run) => run());
  const seen: string[] = [];
  const { App } = await import(pathToFileURL(file).href) as { App: (id: string, parent: null) => Node };
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const look = async () => {
    for (let turn = 0; turn < 12; turn++) await Promise.resolve();
    seen.push(host.innerHTML.replace(/<!--[\s\S]*?-->/g, ''));
  };
  try {
    host.append(App(`reach-${loaded}`, null));
    await look();
    for (const [index, name] of order.entries()) {
      if (index === 1) host.querySelector('button')?.click();
      if (fails && index === 1) requests[name].reject(new Error('no'));
      else requests[name].resolve(ANSWERS[name]);
      await look();
    }
    host.querySelector('button')?.click();
    await look();
  } catch (error) {
    seen.push(`threw ${(error as Error).message}`);
  }
  return seen;
}

it(`shows what it shows with every guard kept, for programs ${FIRST} to ${LAST}`, async () => {
  let finished = 0;
  for (let seed = FIRST; seed <= LAST; seed++) {
    const generator = new Generator(seed);
    const fails = generator.next() < 0.3;
    const source = generator.program(fails);
    const order = generator.pick([['a', 'b', 'c'], ['a', 'c', 'b'], ['b', 'a', 'c'], ['b', 'c', 'a'], ['c', 'a', 'b'], ['c', 'b', 'a']] as const);
    const kept = await observe(source, order, fails, true);
    const proved = await observe(source, order, fails, false);
    if (proved.join('\n') !== kept.join('\n')) {
      throw new Error(`seed ${seed}, answers ${order.join()}${fails ? ', the second fails' : ''}\n${source}\n\nevery guard:\n${kept.join('\n')}\n\nproved:\n${proved.join('\n')}`);
    }
    if (!proved.at(-1)!.startsWith('threw')) finished++;
  }
  expect(finished).toBeGreaterThan((LAST - FIRST) * 0.9);
}, 600_000);
