/**
 * Pages whose every observable step has to be the same as views and as text: the HTML with its
 * numbers, and the order in which the page's code ran (`log`). The cases are those a review of
 * `wiki/compiler/server-html.md` asked for: form selection, crashes, arrays read once, and data within a budget.
 */
import { describe, expect, it } from 'bun:test';
import { render } from '../src/index';
import { wholeNumbers } from '../../../test-support/page-numbers';
import { compileFixture } from './parity-harness';

interface Page {
  readonly source: string;
  /** What the page shows, without comments. */
  readonly shows: string;
  readonly logs?: string;
  readonly timeout?: number;
  /** The numbers of rows that moved while data came differ (`wiki/compiler/server-html.md`, "What is covered"). */
  readonly numbersDiffer?: true;
}

let index = 0;
const shared = globalThis as { log?: string[] };

async function ran(source: string, text: boolean, timeout: number) {
  const { serverModule } = await compileFixture(`edge-${index++}`, source, { routedEnvironment: 'server' });
  const log: string[] = shared.log = [];
  const fetch = (async (input: RequestInfo | URL) => {
    const [, path, delay = '1'] = /^\/(\w+?)(\d*)$/.exec(new URL(String(input), 'http://localhost').pathname)!;
    log.push(`ask ${path}`);
    if (delay === '0') return new Promise<Response>(() => {});
    await new Promise((resolve) => setTimeout(resolve, Number(delay || 1)));
    log.push(`got ${path}`);
    if (path === 'bad') return new Response('no', { status: 500 });
    return Response.json({ name: path, next: `/after${path}` });
  }) as unknown as typeof globalThis.fetch;
  try {
    const { html, settlement } = await render(serverModule.App, { mode: 'resolve', markers: true, timeout, fetch, text });
    // Regions of suspended content are counted over the life of the module, not of the page.
    return { status: settlement.status, html: wholeNumbers(html).replace(/edge-\d+|(?<=suspend|content|pending|error)\d+/g, ''), log: log.join(', ') };
  } catch (error) {
    return { status: 'failed', html: String(error), log: log.join(', ') };
  }
}

function check(pages: Record<string, Page>): void {
  it.each(Object.entries(pages))('%s', async (_name, { source, shows, logs, timeout = 1000, numbersDiffer }) => {
    const views = await ran(source, false, timeout);
    const text = await ran(source, true, timeout);
    const plain = (page: typeof text) => ({ ...page, html: page.html.replace(/<!--[\s\S]*?-->/g, '') });
    expect(plain(text).html).toBe(shows);
    if (logs !== undefined) expect(text.log).toBe(logs);
    expect(numbersDiffer ? plain(text) : text).toEqual(numbersDiffer ? plain(views) : views);
  });
}

describe('a select chooses its options', () => {
  const select = (value: string, options: string, extra = '', before = '') => `${before}
    export function App() { const value = ${value}; const title = 'a value="b" selected item'; return <select value={value}${extra}>${options}</select>; }`;
  check({
    'several of them': {
      source: select("['a', 'c']", '<option value="a">A</option><option value="b">B</option><option value="c">C</option>', ' multiple'),
      shows: '<select multiple><option value="a" selected>A</option><option value="b">B</option><option value="c" selected>C</option></select>',
    },
    'the first of two with one value': {
      source: select("'b'", '<option value="b">1</option><option value="b">2</option>'),
      shows: '<select><option value="b" selected>1</option><option value="b">2</option></select>',
    },
    'by its label, with spaces as the browser reads them': {
      source: select("'big one'", '<option title={title}>  big   one </option><option>other</option>'),
      shows: '<select><option title="a value=&quot;b&quot; selected item" selected>  big   one </option><option>other</option></select>',
    },
    'in a group': {
      source: select("'b'", '<optgroup label="selected value"><option value="a">A</option><option value="b" title={title}>B</option></optgroup>'),
      shows: '<select><optgroup label="selected value"><option value="a">A</option><option value="b" title="a value=&quot;b&quot; selected item" selected>B</option></optgroup></select>',
    },
    'given by components and a list': {
      source: select("'n2'", '<Choice name="n1" /><Choice name="n2" />{[3, 4].map((n) => <option key={n} value={"n" + n}>{n}</option>)}', '',
        'function Choice({ name }) { let shown = true; return <option value={name} onClick={() => { shown = false; }}>{shown ? name : ""}</option>; }'),
      shows: '<select><option value="n1">n1</option><option value="n2" selected>n2</option><option value="n3">3</option><option value="n4">4</option></select>',
    },
    'none, for a value none has': {
      source: select("'z'", '<option value="a">A</option><option value="b">B</option>'),
      shows: '<select><option value="a">A</option><option value="b">B</option></select>',
    },
  });
});

const LOG = 'const log = (x) => { globalThis.log.push(x); return x; };';
const crash = (body: string, components: string) => `import { $fetch, Group } from '@auwla/data'; ${LOG}
  function Ends({ name, children }) { $cleanup(() => { log('end ' + name); }); return <i>{log(name)}{children}</i>; }
  ${components}
  export function App() { return <main>${body}</main>; }`;

describe('a component that crashes in suspended content is undone before its error UI', () => {
  const failed = 'error={({ error }) => <b>{log("error UI: " + error.message)}</b>}';
  check({
    'with what was made before and around it': {
      source: crash(`<Group suspend ${failed}><Ends name="a" /><Ends name="b"><Bad /></Ends></Group>`,
        "function Bad() { $cleanup(() => { log('end bad'); }); throw new Error('no'); }"),
      shows: '<main><b>error UI: no</b></main>',
      logs: 'a, b, end a, end bad, end b, error UI: no',
    },
    'and only the inner boundary, when it has its own': {
      source: crash(`<Group suspend ${failed}><Ends name="a" /><Group suspend ${failed}><Ends name="b" /><Bad /></Group></Group>`,
        "function Bad() { throw new Error('no'); }"),
      shows: '<main><b>error UI: no</b></main>',
    },
    'once data came, with what was shown until then': {
      source: crash(`<Group suspend pending={() => <Ends name="waiting" />} ${failed}><Ends name="a" /><Bad /></Group>`,
        "function Late() { throw new Error('late'); } function Bad() { const user = $fetch('/ada'); return <b>{user.name && <Late />}</b>; }"),
      shows: '<main><b>error UI: late</b></main>',
    },
    'where a cleanup throws too': {
      source: crash(`<Group suspend error={({ error }) => <b>{error.message}</b>}><Bad /></Group>`,
        "function Bad() { $cleanup(() => { log('end bad'); throw new Error('cleanup'); }); throw new Error('no'); }"),
      shows: '<main><b>[auwla] preparation and rollback failed</b></main>',
    },
    'and a request that failed keeps its error UI': {
      source: crash(`<Group suspend ${failed}><Bad /></Group><p>{log('after')}</p>`,
        "function Bad() { const user = $fetch('/bad'); return <b>{user.name}</b>; }"),
      shows: '<main><b>error UI: Request failed with status 500</b><p>after</p></main>',
    },
  });
});

describe('an array is read once, in order', () => {
  const read = (list: string, body = '{list}') => `${LOG}
    export function App() {
      const rows = ${list};
      const list = new Proxy(rows, {
        get(target, key) { if (typeof key === 'string' && /^\\d+$/.test(key)) log(key); return Reflect.get(target, key); },
      });
      return <main>${body}</main>;
    }`;
  check({
    'with a key that is an object after rows that were written': {
      source: read('[<b key="a">x</b>, <i key={{ toString() { log("key"); return "k"; } }}>y</i>, <u>z</u>]'),
      shows: '<main><b>x</b><i>y</i><u>z</u></main>',
    },
    'with holes and nested arrays': {
      source: read('[<b>x</b>, , [<i>y</i>, "text", null], 4, false]'),
      shows: '<main><b>x</b><i>y</i>text4</main>',
    },
    'by the list the compiler made rows of, with keys that are objects': {
      source: read('[{ id: 1 }, { id: 2 }]', '<ul>{list.map((row) => <li key={{ toString() { log("key " + row.id); return "k" + row.id; } }}>{log(row.id)}</li>)}</ul>'),
      shows: '<main><ul><li>1</li><li>2</li></ul></main>',
    },
    'with a key used twice': {
      source: read('[<b key="a">x</b>, <b key="a">y</b>]'),
      shows: '<main><b>x</b><b>y</b></main>',
    },
    'by the list the compiler made rows of, whose keys run once each': {
      source: read('[{ id: 1, name: "a" }, { id: 2, name: "b" }]', '<ul>{list.map((row) => <li key={log("key " + row.id)}>{log(row.name)}</li>)}</ul>'),
      shows: '<main><ul><li>a</li><li>b</li></ul></main>',
    },
  });
});

describe('data comes within one budget', () => {
  const page = (body: string, components = '') => `import { $fetch } from '@auwla/data';
    function More({ from }) { const more = $fetch(from); return <strong>{more.name}</strong>; }
    ${components}
    export function App() { ${body} }`;
  check({
    'and three requests that follow each other start as each ends': {
      source: page(`const user = $fetch('/ada'); const side = $fetch('/side40'); return <main>{user.next && <Then from={user.next} />}<i>{side.name}</i></main>;`,
        'function Then({ from }) { const then = $fetch(from); return <b>{then.name}{then.next && <More from={then.next} />}</b>; }'),
      shows: '<main><b>afterada<strong>afterafterada</strong></b><i>side</i></main>',
      logs: 'ask ada, ask side, got ada, ask afterada, got afterada, ask afterafterada, got afterafterada, got side',
    },
    'and what came shows when it runs out': {
      source: page(`const user = $fetch('/ada'); const side = $fetch('/never0'); return <main>{user.next && <More from={user.next} />}<i>{side.name}</i></main>;`),
      shows: '<main><strong>afterada</strong><i></i></main>',
      timeout: 60,
    },
  });
});
