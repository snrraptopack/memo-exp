/**
 * When a page written as text evaluates what again (`wiki/compiler/server-html.md`, "What is evaluated again").
 * A view evaluates its sites together, so each case here is one where doing so shows: a call that
 * writes state, data that comes at another time, a component that crashed.
 *
 * The first ten came from a review of the first version, which failed all of them.
 */
import { describe, expect, it } from 'bun:test';
import { TextView } from '@auwla/runtime/server';
import { render } from '../src/index';
import { wholeNumbers } from '../../../test-support/page-numbers';
import { compileFixture } from './parity-harness';

const answers = (async () => {
  await new Promise(resolve => setTimeout(resolve, 1));
  return Response.json({ name: 'Ada', ok: true });
}) as unknown as typeof globalThis.fetch;

let index = 0;

async function page(source: string, fetch = answers, timeout = 1000) {
  const { serverModule } = await compileFixture('evaluation-' + index++, source, { routedEnvironment: 'server' });
  const result = await render(serverModule.App, { mode: 'resolve', markers: true, timeout, fetch });
  return { html: result.html.replace(/<!--[\s\S]*?-->/g, ''), status: result.settlement.status };
}

it('updates the status label after a fetch when its formatter also writes state', async () => {
  const result = await page(`
    import { $fetch, $track } from '@auwla/data';
    let n = 0;
    function label(x) { n++; return x; }
    export function App() {
      const u = $fetch('/user');
      const busy = $track(u).pending;
      return <main><p>{label(busy ? 'loading' : 'ready')}</p><b>{u.name}</b></main>;
    }`);
  expect(result).toEqual({ status: 'complete', html: '<main><p>ready</p><b>Ada</b></main>' });
});

it('replaces pending rows when an id allocator writes state', async () => {
  const result = await page(`
    import { $fetch, $track } from '@auwla/data';
    let n = 0;
    function next() { return ++n; }
    export function App() {
      const u = $fetch('/user');
      const busy = $track(u).pending;
      let rows = busy ? [1] : [2, 3];
      return <ul>{rows.map(x => <li id={next()}>{x}</li>)}<b>{u.name}</b></ul>;
    }`);
  expect(result.html).toBe('<ul><li id="2">2</li><li id="3">3</li><b>Ada</b></ul>');
});

it('evaluates a writing getter once', async () => {
  const result = await page(`
    let i = 0;
    const obj = { get name() { return ++i; } };
    export function App() { return <p>{obj.name}</p>; }`);
  expect(result.html).toBe('<p>1</p>');
});

it('evaluates the key of a compiled row even when the row is flat', async () => {
  await expect(page(`
    export function App() {
      let rows = [{ get id() { throw new Error('missing id'); }, name: 'A' }];
      return <ul>{rows.map(x => <li key={x.id}>{x.name}</li>)}</ul>;
    }`)).rejects.toThrow('missing id');
});

it('does not erase the key when all the markup is constant', async () => {
  await expect(page(`
    export function App() {
      let rows = [{ get id() { throw new Error('missing id'); }, name: 'A' }];
      return <ul>{rows.map(x => <li key={x.id}>Hello</li>)}</ul>;
    }`)).rejects.toThrow('missing id');
});

it('reads each array element once when a later key is an object', async () => {
  const result = await page(`
    export function App() {
      let reads = 0;
      const rows = [<b key="b">x</b>, <i key={{}}>y</i>];
      const list = new Proxy(rows, {
        get(t, k) {
          if (k === '0' && ++reads > 1) return 'changed';
          return t[k];
        }
      });
      return <main>{list}</main>;
    }`);
  expect(result.html).toBe('<main><b>x</b><i>y</i></main>');
});

it('preserves title text and matches only actual option attributes', async () => {
  const result = await page(`
    export function App() {
      let v = 'b';
      return <select value={v}><option title="a selected item" value="a">A</option><option title="your value here" value="b">B</option></select>;
    }`);
  expect(result.html).toBe('<select><option title="a selected item" value="a">A</option><option title="your value here" value="b" selected>B</option></select>');
});

it('releases failed setup before the error policy reads its state', async () => {
  const result = await page(`
    import { Group } from '@auwla/data';
    let opened = true;
    function Bad() {
      $cleanup(() => { opened = false; });
      throw new Error('stop');
      return <i/>;
    }
    export function App() {
      return <main><Group suspend error={() => <p>{opened ? 'open' : 'closed'}</p>}><Bad/></Group></main>;
    }`);
  expect(result.html).toBe('<main><p>closed</p></main>');
});

const dependent = `
  import { $fetch } from '@auwla/data';
  function Detail() {
    const d = $fetch('/detail');
    return <strong>{d.name}</strong>;
  }
  export function App() {
    const user = $fetch('/user');
    const other = $fetch('/other');
    return <main>{user.ok && <Detail/>}<aside>{other.name}</aside></main>;
  }`;

it('starts the newly reachable detail request before an unrelated request finishes', async () => {
  const events: string[] = [];
  const fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    events.push('start ' + path);
    await new Promise(resolve => setTimeout(resolve, path === '/other' ? 60 : 1));
    events.push('end ' + path);
    return Response.json({ ok: true, name: path });
  }) as unknown as typeof globalThis.fetch;
  const result = await page(dependent, fetch);
  expect(result.status).toBe('complete');
  expect(events).toContain('start /detail');
  expect(events.indexOf('start /detail')).toBeLessThan(events.indexOf('end /other'));
});

it('keeps the ready detail in partial HTML when only the sibling times out', async () => {
  const fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    if (path === '/other') return new Promise<Response>(() => {});
    await new Promise(resolve => setTimeout(resolve, 1));
    return Response.json({ ok: true, name: path });
  }) as unknown as typeof globalThis.fetch;
  const result = await page(dependent, fetch, 150);
  expect(result.status).toBe('timeout');
  expect(result.html).toBe('<main><strong>/detail</strong><aside></aside></main>');
});

it('evaluates a derivation again for the request it reads, however many ended before', async () => {
  const fetch = (async (input: RequestInfo | URL) => {
    await new Promise((resolve) => setTimeout(resolve, String(input) === '/slow' ? 12 : 1));
    return Response.json({ name: String(input) });
  }) as unknown as typeof globalThis.fetch;
  const result = await page(`
    import { $fetch, $track } from '@auwla/data';
    export function App() {
      const fast = $fetch('/fast');
      const slow = $fetch('/slow');
      const busy = $track(slow).pending;
      const state = busy ? 'wait' : 'done';
      const stored = <s>{state + '!'}</s>;
      return <main><b>{fast.name}</b>{stored}</main>;
    }`, fetch);
  expect(result.html).toBe('<main><b>/fast</b><s>done!</s></main>');
});

it('makes the rows of a list once when only another part waits for data', async () => {
  const counts = globalThis as { rowsMade?: number };
  counts.rowsMade = 0;
  const result = await page(`
    import { $fetch } from '@auwla/data';
    const made = (row) => { globalThis.rowsMade++; return row.name; };
    export function App() {
      const user = $fetch('/user');
      let rows = Array.from({ length: 50 }, (_, id) => ({ id, name: 'n' + id }));
      return <main><p>{user.name}</p><ul>{rows.map((row) => <li key={row.id}>{made(row)}</li>)}</ul></main>;
    }`);
  expect(result.html).toStartWith('<main><p>Ada</p><ul><li>n0</li><li>n1</li>');
  expect(counts.rowsMade).toBe(50);
});

it('shows a component whose props are new objects as often as they change, not as the page is written', async () => {
  const result = await page(`
    let n = 0;
    function next() { return ++n; }
    function Card({ style }) { return <p title={style.color}>{next() + style.color}</p>; }
    export function App() {
      return <main><Card style={{ color: 'red' }} /><i>{n}</i></main>;
    }`);
  expect(result.html).toBe('<main><p title="red">1red</p><i>1</i></main>');
});

it('ends when the pending UI writes state', async () => {
  const result = await page(`
    import { $fetch, Group } from '@auwla/data';
    let n = 0;
    function next() { return ++n; }
    function Name() { const user = $fetch('/user'); return <b>{user.name}</b>; }
    export function App() {
      return <main><Group suspend pending={() => <i>{next()}</i>}><Name /></Group><u>{n}</u></main>;
    }`);
  expect(result.html).toBe('<main><b>Ada</b><u>1</u></main>');
});

it('names what never settles, as an update that never ends does', async () => {
  await expect(page(`
    let n = 0;
    function next(x) { n++; return x; }
    function Row({ at }) { return <li>{next(at)}</li>; }
    export function App() { return <ul><Row at={n} /></ul>; }`)).rejects.toThrow('a render cycle involves');
});

// A write to a module wakes every reader of a request the module holds. Suspended content woken so
// was evaluated again though nothing it read had changed, and wrote the state that woke it.
it.each([true, false])('ends when suspended content writes the state of a module that holds a request (text: %p)', async (text) => {
  const { serverModule } = await compileFixture('evaluation-' + index++, `
    import { $fetch, Group } from '@auwla/data';
    const team = $fetch('/team');
    let n = 0;
    const seen = [];
    const counter = { get next() { return n++; } };
    const mark = (x) => { seen.push(x); return 'M'; };
    function Name() { n++; return <b>{team.name}</b>; }
    export function App() {
      let rows = [1];
      return <main>
        <Group suspend>{rows.map((row) => <li key={row}>{mark(row)}<Name /></li>)}</Group>
        {counter.next}
      </main>;
    }`, { routedEnvironment: 'server' });
  const fetch = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 2));
    return Response.json({ name: 'Ada' });
  }) as unknown as typeof globalThis.fetch;
  const { html } = await render(serverModule.App, { mode: 'resolve', text, fetch });
  expect(html).toContain('<li>M<b>Ada</b></li>');
});

it.each([true, false])('ends when suspended content writes state beside what a request derives (text: %p)', async (text) => {
  const { serverModule } = await compileFixture('evaluation-' + index++, `
    import { $fetch, Group } from '@auwla/data';
    const team = $fetch('/team');
    const title = 'the ' + team.name;
    let n = 0;
    const label = (x) => 'l' + x;
    const counter = { get next() { n++; return 'V'; } };
    function Leaf({ x }) { return <i>{x}</i>; }
    export function App() {
      const user = $fetch('/user');
      return <main>
        <Group suspend pending={() => <b>wait</b>}><Leaf x={label(counter.next)} /></Group>
        <Leaf x={label(title)} /><Leaf x={user.name} />
      </main>;
    }`, { routedEnvironment: 'server' });
  const { html } = await render(serverModule.App, { mode: 'resolve', text, fetch: answers });
  expect(html.replace(/\s+/g, ' ')).toContain('<i>lV</i><i>lthe Ada</i><i>Ada</i>');
});

it.each([true, false])('gives suspended content what a module derives from its request (text: %p)', async (text) => {
  const { serverModule } = await compileFixture('evaluation-' + index++, `
    import { $fetch, Group } from '@auwla/data';
    const team = $fetch('/team');
    const title = 'the ' + team.name;
    function Leaf({ x }) { return <i title={x}>{x}</i>; }
    export function App() { return <main><Group suspend><Leaf x={title} /><Leaf x="k" /></Group></main>; }`, { routedEnvironment: 'server' });
  const { html } = await render(serverModule.App, { mode: 'resolve', text, fetch: answers });
  expect(html).toBe('<main><i title="the Ada">the Ada</i><i title="k">k</i></main>');
});

it('prints a list once, however many requests beside it end', async () => {
  // Each request ends in a turn of its own, and each ends a round of the page.
  const { serverModule } = await compileFixture('evaluation-' + index++, `
    import { $fetch } from '@auwla/data';
    function User({ at }) { const user = $fetch('/user/' + at); return <b>{user.name}</b>; }
    export function App() {
      const rows = Array.from({ length: 200 }, (_, id) => ({ id }));
      const users = Array.from({ length: 100 }, (_, at) => at);
      return <main><ul>{rows.map((row) => <li key={row.id}>{Date.UTC(row.id)}</li>)}</ul>{users.map((at) => <User key={at} at={at} />)}</main>;
    }`, { routedEnvironment: 'server' });
  const real = Date.UTC;
  let printed = 0;
  Date.UTC = (id) => { printed++; return id; };
  try {
    const { html } = await render(serverModule.App, { mode: 'resolve', markers: true, fetch: (async (input: RequestInfo | URL) => {
      const at = Number(/\d+$/.exec(String(input))![0]);
      await new Promise((resolve) => setTimeout(resolve, at % 25));
      return Response.json({ name: `u${at}` });
    }) as unknown as typeof fetch });
    expect(html.match(/<b>u\d+<\/b>/g)).toHaveLength(100);
    expect(printed).toBe(200);
  } finally {
    Date.UTC = real;
  }
});

/** `WrittenRows` in `runtime/src/text-view.ts` (review of 2026-12-27). */
describe('a list beside requests that end one by one', () => {
  const CARDS = `
    import { $fetch, $track } from '@auwla/data';
    let made = 0;
    function Card({ x }) { let open = true; return <li onClick={() => { open = !open; }}>{open && <b>{x.name}</b>}</li>; }
    function Loads({ x }) { const got = $fetch('/u' + x.id % 4); return <li>{x.name}{got.name}</li>; }
    function Late({ x }) { const got = $fetch('/u' + x.id % 4); return <li>{x.name}{got.ok && <Loads x={{ id: 2, name: got.name }} />}</li>; }
    function Counts({ x, seen }) { const got = $fetch('/u3'); return <li>{x.name}{got.ok ? note(seen, x.id) : ''}</li>; }
    function note(seen, id) { if (!seen.ids.includes(id)) { seen.ids = [...seen.ids, id]; made++; } return ''; }
    function Total({ seen }) { return <i>{seen.ids.length}</i>; }`;
  const app = (list: string) => `${CARDS}
    export function App() {
      const u0 = $fetch('/u0'); const u1 = $fetch('/u1'); const u2 = $fetch('/u2'); const u3 = $fetch('/u3');
      const rows = Array.from({ length: 40 }, (_, id) => ({ id, name: 'n' + id })); const seen = { ids: [] };
      return <main><Total seen={seen} /><ul>${list}</ul><p>{u0.name}{u1.name}{u2.name}{u3.name}</p></main>;
    }`;
  /** Each a turn of its own after the one before it. */
  const one = (async (input: RequestInfo | URL) => {
    const at = Number(/\d+$/.exec(String(input))![0]);
    await new Promise((resolve) => setTimeout(resolve, 3 + at * 6));
    return Response.json({ name: `u${at}`, ok: true });
  }) as unknown as typeof globalThis.fetch;

  it.each([
    ['of components', '{rows.map((x) => <Card key={x.id} x={x} />)}'],
    ['of markup and components', '{rows.map((x) => x.id % 3 ? <Card key={x.id} x={x} /> : <li key={x.id}>{x.name}</li>)}'],
    ['with rows that load', '{rows.map((x) => x.id % 9 ? <Card key={x.id} x={x} /> : <Loads key={x.id} x={x} />)}'],
    ['whose rows make others load', '{rows.map((x) => x.id % 9 ? <Card key={x.id} x={x} /> : <Late key={x.id} x={x} />)}'],
    ['whose rows write what is shown before them', '{rows.map((x) => x.id % 9 ? <Card key={x.id} x={x} /> : <Counts key={x.id} x={x} seen={seen} />)}'],
    ['compiled with its rows', '{rows.map((x) => <li key={x.id}>{x.id % 9 ? x.name : <Loads x={x} />}</li>)}'],
  ])('shows what views show: %s', async (_name, list) => {
    const { serverModule } = await compileFixture('evaluation-' + index++, app(list), { routedEnvironment: 'server' });
    const [views, text] = await Promise.all([false, true].map(async (as) => wholeNumbers((await render(serverModule.App, { mode: 'resolve', markers: true, text: as, fetch: one })).html)));
    expect(text!).toBe(views!);
    expect(text!.match(/<li>/g)!.length).toBeGreaterThanOrEqual(40);
  });

  it('asks only the rows that wait', async () => {
    const asked = async (list: string) => {
      const { serverModule } = await compileFixture('evaluation-' + index++, app(list), { routedEnvironment: 'server' });
      const real = TextView.prototype.toString;
      let count = 0;
      TextView.prototype.toString = function (this: TextView) {
        count++;
        return real.call(this);
      };
      try {
        await render(serverModule.App, { mode: 'resolve', markers: true, text: true, fetch: one });
      } finally {
        TextView.prototype.toString = real;
      }
      return count;
    };
    // Four requests end in four turns: the page, and with it 40 rows, was asked each time.
    expect(await asked('{rows.map((x) => <Card key={x.id} x={x} />)}')).toBeLessThan(40);
    expect(await asked('{rows.map((x) => x.id === 9 ? <Loads key={x.id} x={x} /> : <Card key={x.id} x={x} />)}')).toBeLessThan(60);
  });
});
