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
      `(${this.test('one')} ? ${from} : ${this.source()}.rows)`,
      `${from}.reduce((all, ${row}) => ${this.test(row)} ? [...all, ${row}] : all, [])`,
    ]);
  }

  shown(list: string): string {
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
    return `
      import { $read, Group } from '@auwla/data';
      const requests = globalThis.__reachRequests;
      function word(text) { return 'w' + text; }
      function Row({ row, name }) { const all = row.name + name; return <li>{all}{row.score}</li>; }
      function Table({ rows, at }) { return <table title={at.name}>{rows.map((row) => <td>{row.name}{at.id === row.id ? '!' : ''}</td>)}</table>; }
      export function App() {
        const a = $read(requests.a.promise);
        const b = $read(requests.b.promise);
        const c = $read(requests.c.promise);
        let n = 0;
        let own = [{ id: 1, name: 'own', score: 1 }, { id: 2, name: 'two', score: 5 }];
        const none = [];
        const one = own[0];
        const box = { kept: ${this.source()}, at: n, own: word('box') };
        const user = () => ${this.source()};
        function marked(row) { return row.id === ${this.source()}.id; }
        function changed(row) { return ${this.test('row')} ? { ...row, name: ${this.source()}.name } : row; }
        ${lines.join('\n        ')}
        return <main><button onClick={() => { n++; own = [...own, { id: 9, name: 'new', score: n }]; }}>add</button>${parts.join('')}</main>;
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
  const directory = join(import.meta.dirname, '../../../tests/out/reach-random');
  mkdirSync(directory, { recursive: true });
  const modules = { './App.tsx': source, ...(everyGuard ? { './other.ts': 'export const run = (text) => eval(text);' } : {}) };
  const file = join(directory, `case-${loaded++}.js`);
  writeFileSync(file, compileModules(modules, { runtimePath: '@auwla/runtime/testing', entries: ['./App.tsx'] })['./App.tsx']!);

  const requests = { a: Promise.withResolvers(), b: Promise.withResolvers(), c: Promise.withResolvers() };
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
