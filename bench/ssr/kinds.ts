/**
 * Kinds of pages, each rendered as views and as text (`wiki/compiler/server-html.md`): one small application per
 * kind of work an app does, so a gain on one page is not taken for a gain on all.
 *
 *   bun run bench:ssr:kinds            # each kind both ways, in turns
 *   bun run bench:ssr:kinds --quick    # one short round, to check the HTML
 *   bun run bench:ssr:kinds --node     # the same under Node
 *
 * The gate is that both give the same HTML. Each page is encoded to bytes, as a server writing it
 * does. A process renders one kind one way. Both ways in one process would run code the engine
 * compiled for both, and one kind rendered for seconds after another can leave V8 allocating every
 * page in its old space, where collecting costs as much as rendering (`wiki/compiler/server-html.md`, "Memory").
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const outDir = join(import.meta.dirname, 'dist', 'kinds');
const args = process.argv.slice(2);
const quick = args.includes('--quick');

const items = (count: number) => `Array.from({ length: ${count} }, (_, i) => ({ id: i + 1, name: 'Item ' + (i + 1), price: (i * 37) % 100, tags: ['new', 'sale'].slice(i % 3), done: i % 2 === 0 }))`;

/** Name, how many components one page mounts, and its source. */
const KINDS: readonly { readonly name: string; readonly components: number; readonly source: string }[] = [
  {
    name: 'article: static markup', components: 4,
    source: `
      function Note({ children }) { return <aside class="note"><p>{children}</p></aside>; }
      export function App() {
        const title = 'How a page is written';
        return <article><h1>{title}</h1>${'<p>A paragraph of an article, long enough to be a line or two of text on the page.</p>'.repeat(20)}
          <Note>One</Note><Note>Two</Note><Note>Three</Note></article>;
      }`,
  },
  {
    name: 'table: 200 rows with buttons', components: 1,
    source: `
      export function App() {
        let selected = 0;
        let rows = ${items(200)};
        const remove = (id) => { rows = rows.filter((row) => row.id !== id); };
        return <table><tbody>{rows.map((row) => <tr key={row.id} class={selected === row.id ? 'on' : ''}>
          <td>{row.id}</td><td><a onClick={() => { selected = row.id; }}>{row.name}</a></td>
          <td><button onClick={() => remove(row.id)}>x</button></td></tr>)}</tbody></table>;
      }`,
  },
  {
    name: 'cards: 100 stateful components', components: 301,
    source: `
      function Badge({ text }) { return <b class="badge">{text}</b>; }
      function Price({ value }) { const shown = '$' + value.toFixed(2); return <span>{shown}</span>; }
      function Card({ item }) {
        let open = false;
        return <section class={open ? 'open' : 'shut'}><h2>{item.name}</h2><Price value={item.price} />
          <Badge text={item.done ? 'done' : 'todo'} /><button onClick={() => { open = !open; }}>more</button>
          {open ? <p>Details</p> : null}</section>;
      }
      export function App() {
        const all = ${items(100)};
        return <main>{all.map((item) => <Card key={item.id} item={item} />)}</main>;
      }`,
  },
  {
    name: 'todo: list, filter, form', components: 32,
    source: `
      function Todo({ item, toggle }) {
        return <li class={item.done ? 'done' : ''}><input type="checkbox" checked={item.done} onChange={() => toggle(item.id)} />
          <span>{item.name}</span>{item.tags.length > 0 && <small>{item.tags.join(', ')}</small>}</li>;
      }
      function Footer({ left, filter }) { return <footer><strong>{left}</strong> left, showing {filter}</footer>; }
      export function App() {
        let todos = ${items(30)};
        let draft = '';
        let filter = 'all';
        const shown = todos.filter((todo) => filter === 'all' || todo.done);
        const left = todos.filter((todo) => !todo.done).length;
        const toggle = (id) => { todos = todos.map((todo) => todo.id === id ? { ...todo, done: !todo.done } : todo); };
        return <main><form onSubmit={(event) => event.preventDefault()}><input value={draft} onInput={(event) => { draft = event.target.value; }} /></form>
          <select value={filter} onChange={(event) => { filter = event.target.value; }}><option value="all">All</option><option value="done">Done</option></select>
          <ul>{shown.map((todo) => <Todo key={todo.id} item={todo} toggle={toggle} />)}</ul><Footer left={left} filter={filter} /></main>;
      }`,
  },
  {
    name: 'tree: 121 nested components', components: 122,
    source: `
      function Node({ node }) {
        let open = true;
        return <li><span onClick={() => { open = !open; }}>{node.name}</span>
          {open && node.children.length > 0 && <ul>{node.children.map((child) => <Node key={child.name} node={child} />)}</ul>}</li>;
      }
      const make = (name, depth) => ({ name, children: depth === 0 ? [] : [0, 1, 2].map((i) => make(name + '.' + i, depth - 1)) });
      export function App() { const root = make('root', 4); return <ul><Node node={root} /></ul>; }`,
  },
  {
    name: 'data: a request, 50 rows, details', components: 53,
    source: `
      import { $read } from '@auwla/data';
      const load = async () => ({ title: 'Records', rows: ${items(50)} });
      function Row({ row }) { return <li><a href={'/records/' + row.id}>{row.name}</a><em>{row.price}</em></li>; }
      function Summary({ rows }) { const total = rows.reduce((sum, row) => sum + row.price, 0); return <p>{rows.length} rows, {total} in all</p>; }
      export function App() {
        const page = $read(load());
        let query = '';
        const shown = page.rows.filter((row) => row.name.includes(query));
        return <main><h1>{page.title}</h1><input value={query} onInput={(event) => { query = event.target.value; }} />
          <ul>{shown.map((row) => <Row key={row.id} row={row} />)}</ul><Summary rows={shown} /></main>;
      }`,
  },
];

type Way = 'views' | 'text';

interface Measured {
  readonly html: string;
  /** Microseconds a page took, one for each round. */
  readonly rounds: number[];
}

async function build(): Promise<void> {
  const { compileModules } = await import('@auwla/compiler');
  mkdirSync(outDir, { recursive: true });
  for (const [index, { source }] of KINDS.entries()) {
    const output = compileModules({ './App.tsx': source }, {
      entries: ['./App.tsx'], routedEnvironment: 'server', runtimePath: '@auwla/runtime', resolveImport: () => false,
    });
    writeFileSync(join(outDir, `kind-${index}.js`), output['./App.tsx']!);
  }
}

/** One process: renders a kind one way, and leaves what it measured in a file. */
async function run(way: Way, index: number): Promise<void> {
  const { render } = await import('@auwla/server');
  const encode = new TextEncoder();
  const { App } = await import(pathToFileURL(join(outDir, `kind-${index}.js`)).href) as { App: Parameters<typeof render>[0] };
  const page = async () => (await render(App, { mode: 'resolve', markers: true, text: way === 'text' })).html;
  const round = async (pages: number): Promise<number> => {
    const start = performance.now();
    for (let done = 0; done < pages; done++) {
      encode.encode(await page());
      // Each request of a server is a turn of its own. Without one the engine keeps what a
      // `WeakRef` of a finished page points at, and collecting that costs more than the page.
      await new Promise(setImmediate);
    }
    return (performance.now() - start) * 1000 / pages;
  };
  const html = await page();
  await round(quick ? 1 : 20);
  // A round lasts about a tenth of a second whatever the page.
  const pages = quick ? 5 : Math.max(5, Math.round(100_000 / await round(20)));
  for (let warm = 0; warm < (quick ? 0 : 12); warm++) await round(pages);
  const rounds: number[] = [];
  for (let done = 0; done < (quick ? 1 : 10); done++) rounds.push(await round(pages));
  writeFileSync(join(outDir, 'measured.json'), JSON.stringify({ html, rounds }));
}

function measure(way: Way, index: number): Measured {
  const command = args.includes('--node') ? 'node' : process.execPath;
  const child = spawnSync(command, [import.meta.filename, `--run=${way}`, `--kind=${index}`, ...args], { stdio: 'inherit' });
  if (child.status !== 0) throw new Error(`bench: rendering as ${way} failed`);
  return JSON.parse(readFileSync(join(outDir, 'measured.json'), 'utf8')) as Measured;
}

/** The same page: text writes its numbers shorter and leaves out what a browser makes itself (`wiki/compiler/server-html.md`). */
function sameHtml(name: string, views: string, text: string): void {
  if (views === text) return;
  let at = 0;
  while (views[at] === text[at]) at++;
  const around = (html: string) => JSON.stringify(html.slice(Math.max(0, at - 60), at + 80));
  throw new Error(`bench: "${name}" differs as text at ${at}:\n  views ${around(views)}\n  text  ${around(text)}`);
}

const median = (values: readonly number[]): number => values.toSorted((left, right) => left - right)[values.length >> 1]!;

const only = args.find((arg) => arg.startsWith('--run='));
if (only !== undefined) {
  await run(only.slice('--run='.length) as Way, Number(args.find((arg) => arg.startsWith('--kind='))!.slice('--kind='.length)));
} else {
  await build();
  // Only here: the process that renders can be Node, which imports no path without its extension.
  const { wholeNumbers } = await import('../../test-support/page-numbers');
  const spent = KINDS.map(() => ({ views: [] as number[], text: [] as number[] }));
  for (let turn = 0; turn < (quick ? 1 : 2); turn++) {
    for (const [index, { name }] of KINDS.entries()) {
      const [views, text] = [measure('views', index), measure('text', index)];
      sameHtml(name, wholeNumbers(views.html), wholeNumbers(text.html));
      spent[index]!.views.push(...views.rounds);
      spent[index]!.text.push(...text.rounds);
    }
  }
  console.log(`${args.includes('--node') ? 'Node' : `Bun ${process.versions.bun}`}: µs a page, median`);
  console.log(`${'kind'.padEnd(36)}components    views     text   gain`);
  for (const [index, { name, components }] of KINDS.entries()) {
    const [views, text] = [median(spent[index]!.views), median(spent[index]!.text)];
    console.log(`${name.padEnd(36)}${String(components).padStart(10)}${views.toFixed(0).padStart(9)}${text.toFixed(0).padStart(9)}${(views / text).toFixed(2).padStart(6)}x`);
  }
}
