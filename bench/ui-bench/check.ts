/** Browser correctness gates for wiki6. No timing samples.
 * Build packages/runtime first, then run bun bench/ui-bench/check.ts. */
import assert from 'node:assert/strict';
import { browserBundle, executablePath } from './browser';
import puppeteer from 'puppeteer-core';
import { compileModules } from '@auwla/compiler';

const lists = (extended: boolean) => `
  import { read } from './store';
  function A({item}) { return <li class="a">${extended ? 'item.id' : '{item.id}'}</li>; }
  function B({item}) { return <li class="b">${extended ? 'item.id' : '{item.id}'}</li>; }
  function Either({item}) {
    return <>${extended
      ? 'if (item.big) { <B item={item}/> } else { <A item={item}/> }'
      : '{item.big ? <B item={item}/> : <A item={item}/>}'}</>;
  }
  export function App() {
    const items = read();
    return <main>
      <ul id="plain">${extended
        ? 'for (const item of items) { <li key={item.id} class="a">item.id</li> }'
        : '{items.map(item => <li key={item.id} class="a">{item.id}</li>)}'}</ul>
      <ul id="component">${extended
        ? 'for (const item of items) { <A key={item.id} item={item} /> }'
        : '{items.map(item => <A key={item.id} item={item}/>)}'}</ul>
      <ul id="attribute">${extended
        ? 'for (const item of items) { <li data-id={item.id} key={item.id} class="a">item.id</li> }'
        : '{items.map(item => <li data-id={item.id} key={item.id} class="a">{item.id}</li>)}'}</ul>
      <ul id="branch">${extended
        ? 'for (const item of items) { if (item.big) { <B key={item.id} item={item} /> } else { <A key={item.id} item={item} /> } }'
        : '{items.map(item => item.big ? <B key={item.id} item={item}/> : <A key={item.id} item={item}/>)}'}</ul>
      <ul id="wrapped">${extended
        ? 'for (const item of items) { <Either key={item.id} item={item}/> }'
        : '{items.map(item => <Either key={item.id} item={item}/>)}'}</ul>
    </main>;
  }`;

const table = `
  import { read } from './store';
  function Cell({text}) {
    function onClick(e) { e.currentTarget.title = text; e.stopPropagation(); }
    return <td onClick=onClick>text</td>;
  }
  function Row({item}) {
    return <tr data-id={item.id}>
      <Cell text={'#' + item.id} />
      for (const cell of item.props) { <Cell text={cell} /> }
    </tr>;
  }
  export function App() {
    const items = read();
    return <table><tbody>for (const item of items) { <Row key={item.id} item={item} /> }</tbody></table>;
  }`;

const tree = `
  import { store } from './store';
  function Leaf({data}) { return <li>data.label</li>; }
  function Tree({data}) {
    return <ul>
      for (const child of data.children) {
        if (child.container) { <Tree key={child.id} data={child} /> }
        else { <Leaf key={child.id} data={child} /> }
      }
    </ul>;
  }
  export function App() {
    const data = store.state;
    return <main><Tree data={data.root}/></main>;
  }`;

async function bundle(extended: boolean, optimize: boolean, source = lists(extended)) {
  const app = extended ? './App.auwla' : './App.tsx';
  const recursive = source === tree;
  const output = compileModules({
    [app]: source,
    './store.ts': recursive
      ? 'class Store { state = null; set(next) { this.state = next; } } export const store = new Store();'
      : 'let current = []; export function set(next) { current = next; } export function read() { return current; }',
    './main.ts': `
      import { setScheduler, mount, getExtensionStore } from '@auwla/runtime';
      ${recursive ? "window.leafFrame = () => getExtensionStore('aw:computation', () => { throw Error('missing computation'); }).current;" : ''}
      import { App } from '${app}';
      import { ${recursive ? 'store' : 'set'} } from './store';
      setScheduler(run => run());
      let mounted = false;
      window.update = state => {
        ${recursive ? 'store.set(state)' : 'set(state)'};
        if (!mounted) { mount('app', App); mounted = true; }
      };`,
  }, { entries: ['./main.ts'], optimize });
  if (recursive) {
    assert.doesNotMatch(output['./main.ts']!, /observeMutation\(/);
    assert.match(output['./store.ts']!, /ownedTarget\(/);
    if (optimize) {
      assert.match(output[app]!, /createKeyedField\(Tree, child\.id, "data", child\)/);
      assert.match(output[app]!, /createKeyedRenderValue\(_Leaf_program, \[child\.id, child\], 0, true\)/);
    }
  }
  if (source === table && optimize) {
    assert.match(output[app]!, /_Cell_row\(/);
    assert.match(output[app]!, /_Row_row\(/);
  }
  return browserBundle(output);
}

declare global {
  interface Window {
    update(value: unknown): void;
    leafFrame(): object | null;
  }
}

function checkList(id: string) {
  const conditional = id === 'branch' || id === 'wrapped';
  const rows = Array.from({ length: 100 }, (_, id) => ({ id, big: id % 2 === 1 }));
  const root = document.getElementById(id)!;
  const elements = () => [...root.children] as HTMLElement[];
  const before = elements();
  const focused = before[40]!;
  focused.tabIndex = 0;
  focused.focus();
  const observer = new MutationObserver(() => {});
  observer.observe(root, { childList: true, subtree: true });
  function show(items: typeof rows) {
    window.update(items);
    const after = elements();
    if (after.length !== items.length || after.some((node, i) =>
      node.textContent !== String(items[i]!.id) || node.className !== (conditional && items[i]!.big ? 'b' : 'a')
      || (id === 'attribute' && node.dataset.id !== String(items[i]!.id)))) {
      throw new Error('auwla: wrong row order, branch or text');
    }
    const records = observer.takeRecords();
    return {
      added: records.reduce((n, r) => n + r.addedNodes.length, 0),
      removed: records.reduce((n, r) => n + r.removedNodes.length, 0),
      kept: before.filter(node => after.includes(node)).length,
    };
  }
  const prepend = show([{ id: 100, big: false }, ...rows]);
  const focus = document.activeElement === focused;
  show(rows);
  const rotate = show([rows[99]!, ...rows.slice(0, 99)]);
  show(rows);
  const change = show(rows.map(row => row.id === 30 ? { ...row, big: !row.big } : row));
  show([]);
  const cleared = root.children.length === 0;
  show(rows);
  observer.disconnect();
  return { prepend, focus, rotate, change, cleared };
}

function checkTable() {
  const items = Array.from({ length: 100 }, (_, id) => ({ id, props: ['a', 'b', 'c', 'd'] }));
  const set = WeakMap.prototype.set;
  let forwarded = 0;
  WeakMap.prototype.set = function (this: WeakMap<object, unknown>, key: object, value: unknown) {
    if (typeof key === 'function' && value && typeof value === 'object' && 'handler' in value) forwarded++;
    return set.call(this, key, value);
  } as typeof set;
  window.update(items);
  WeakMap.prototype.set = set;
  const body = document.querySelector('tbody')!;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_COMMENT);
  let comments = 0;
  while (walker.nextNode()) comments++;
  const last = body.rows[99]!;
  const cell = last.cells[1]!;
  let bubbled = false;
  body.addEventListener('click', () => { bubbled = true; });
  cell.click();
  const before = cell.title;
  const observer = new MutationObserver(() => {});
  observer.observe(body, { childList: true });
  const rotated = [{ id: 99, props: ['updated', 'b', 'c', 'd'] }, ...items.slice(0, 99)];
  const keys = Object.keys;
  let propScans = 0;
  Object.keys = (object: object) => {
    if (Object.hasOwn(object, 'item')) propScans++;
    return keys(object);
  };
  window.update(rotated);
  const removed = observer.takeRecords().reduce((n, r) => n + r.removedNodes.length, 0);
  cell.click();
  const same = body.rows[0] === last && last.cells[1] === cell;
  const count = body.querySelectorAll('td').length;
  const retained = [...body.rows].filter((_, index) => index % 2 === 0);
  const children = Object.getOwnPropertyDescriptor(Node.prototype, 'childNodes')!;
  let rowCollections = 0;
  Object.defineProperty(Node.prototype, 'childNodes', {
    ...children,
    get(this: Node) {
      if (this.nodeName === 'TR') rowCollections++;
      return children.get!.call(this);
    },
  });
  window.update(rotated.filter((_, index) => index % 2 === 0));
  Object.keys = keys;
  const filtered = retained.every((row, index) => body.rows[index] === row) && body.rows.length === 50;
  const filterRemoved = observer.takeRecords().reduce((n, r) => n + r.removedNodes.length, 0);
  observer.disconnect();
  window.update([]);
  Object.defineProperty(Node.prototype, 'childNodes', children);
  return { removed, same, before, after: cell.title, bubbled, count, remaining: body.rows.length,
    propScans, filtered, filterRemoved, comments, rowCollections, forwarded };
}

function checkTree() {
  const nodes = new Set<object>();
  const leafFrames = new Set<object>();
  function make(depth: number): object {
    const node = {
      id: nodes.size, container: depth > 0, children: null as object[] | null,
      get label() {
        const frame = window.leafFrame();
        if (frame) leafFrames.add(frame);
        return this.id;
      },
    };
    nodes.add(node);
    if (depth) node.children = Array.from({ length: 5 }, () => make(depth - 1));
    return node;
  }
  const root = make(3) as { children: object[] };
  const set = WeakMap.prototype.set;
  const insert = Map.prototype.set;
  // Look only at the runtime's cleanup store. Other extensions also use
  // string keys for arrays (for example mutation root records).
  let registrations: Map<string, unknown> | undefined;
  Map.prototype.set = function (this: Map<unknown, unknown>, key: unknown, value: unknown) {
    if (key === 'cleanup') registrations = (value as { cleanups: Map<string, unknown> }).cleanups;
    return insert.call(this, key, value);
  } as typeof insert;
  let emptyScopes = 0;
  let batches = 0;
  WeakMap.prototype.set = function (this: WeakMap<object, unknown>, key: object, value: unknown) {
    if (value === undefined && key instanceof Text) emptyScopes++;
    if (typeof key === 'object' && 'render' in key && typeof value === 'object' && value && 'beginMount' in value) batches++;
    return set.call(this, key, value);
  } as typeof set;
  window.update({ root });
  const mountFrames = leafFrames.size;
  WeakMap.prototype.set = set;
  Map.prototype.set = insert;
  if (!registrations) throw Error('Missing cleanup registry');
  const cleanupLists = [...registrations.values()].filter(Array.isArray).length;
  const cleanupSites = [...registrations.values()].filter(value => typeof value === 'function').length;
  const leaves = [...document.querySelectorAll('li')];
  const initialNodes = [...document.querySelectorAll('ul')].reduce((total, list) => total + list.childNodes.length, 0);
  const own = Reflect.ownKeys;
  let visits = 0;
  Reflect.ownKeys = object => {
    if (nodes.has(object)) visits++;
    return own(object);
  };
  window.update({ root });
  Reflect.ownKeys = own;
  const observer = new MutationObserver(() => {});
  observer.observe(document.querySelector('main')!, { childList: true, subtree: true });
  window.update({ root: { ...root, children: [make(0), ...root.children] } });
  const removed = observer.takeRecords().reduce((n, r) => n + r.removedNodes.length, 0);
  observer.disconnect();
  const kept = leaves.filter(n => n.isConnected).length;
  const count = document.querySelectorAll('li').length;
  const sibling = Object.getOwnPropertyDescriptor(Node.prototype, 'nextSibling')!;
  const remove = Object.getOwnPropertyDescriptor(Node.prototype, 'removeChild')!;
  let siblingReads = 0;
  let individualRemovals = 0;
  Object.defineProperty(Node.prototype, 'nextSibling', {
    ...sibling,
    get(this: Node) {
      if (this.parentNode?.nodeName === 'UL') siblingReads++;
      return sibling.get!.call(this);
    },
  });
  Object.defineProperty(Node.prototype, 'removeChild', {
    ...remove,
    value(this: Node, child: Node) {
      if (this.nodeName === 'UL') individualRemovals++;
      return remove.value.call(this, child);
    },
  });
  window.update({ root: { ...root, children: [] } });
  Object.defineProperty(Node.prototype, 'nextSibling', sibling);
  Object.defineProperty(Node.prototype, 'removeChild', remove);
  const remaining = document.querySelectorAll('li').length;
  return { visits, removed, kept, count, initialNodes, remaining, siblingReads, individualRemovals, emptyScopes, batches, cleanupLists, cleanupSites, mountFrames };
}

const browser = await puppeteer.launch({ executablePath, headless: true });
try {
  for (const extended of [false, true]) {
    for (const optimize of [false, true]) {
      const page = await browser.newPage();
      await page.setContent('<div id="app"></div>');
      await page.addScriptTag({ content: await bundle(extended, optimize) });
      await page.evaluate(() => window.update(Array.from({ length: 100 }, (_, id) => ({ id, big: id % 2 === 1 }))));
      for (const id of ['plain', 'component', 'attribute', 'branch', 'wrapped']) {
        const result = await page.evaluate(checkList, id);
        const width = result.prepend.added;
        console.log(`${extended ? 'auwla' : 'tsx'} optimize=${optimize} ${id}`, JSON.stringify(result));
        assert.equal(result.prepend.kept, 100);
        assert.ok(width > 0 && width <= (id === 'wrapped' ? 7 : 3));
        if (id === 'branch' && optimize) assert.equal(width, 1);
        if (id === 'wrapped' && optimize) assert.equal(width, 4);
        assert.equal(result.prepend.removed, 0);
        assert.equal(result.focus, true);
        assert.deepEqual(result.rotate, { kept: 100, added: width, removed: width });
        assert.equal(result.change.kept, id === 'branch' || id === 'wrapped' ? 99 : 100);
        assert.equal(result.cleared, true);
      }
      await page.close();
    }
  }
  for (const optimize of [false, true]) {
    const cells = await browser.newPage();
    await cells.setContent('<div id="app"></div>');
    await cells.addScriptTag({ content: await bundle(true, optimize, table) });
    const tableResult = await cells.evaluate(checkTable);
    console.log(`Table optimize=${optimize}`, tableResult);
    assert.deepEqual(tableResult, {
      removed: optimize ? 1 : 3, same: true, before: 'a', after: 'updated', bubbled: false, count: 500, remaining: 0,
      propScans: optimize ? 0 : 300, filtered: true, filterRemoved: optimize ? 50 : 150,
      comments: optimize ? 0 : 701, rowCollections: 0, forwarded: 0,
    });
    await cells.close();
  }
  const page = await browser.newPage();
  await page.setContent('<div id="app"></div>');
  await page.addScriptTag({ content: await bundle(true, true, tree) });
  const result = await page.evaluate(checkTree);
  console.log(result);
  assert.equal(result.kept, 125);
  assert.equal(result.count, 126);
  assert.equal(result.removed, 0);
  assert.equal(result.visits, 0);
  assert.equal(result.initialNodes, 217);
  assert.equal(result.remaining, 0);
  assert.equal(result.siblingReads, 0);
  assert.equal(result.individualRemovals, 0);
  assert.equal(result.emptyScopes, 0);
  assert.equal(result.batches, 0);
  assert.equal(result.cleanupLists, 0);
  assert.equal(result.cleanupSites, 31);
  assert.equal(result.mountFrames, 1);
} finally {
  await browser.close();
}
