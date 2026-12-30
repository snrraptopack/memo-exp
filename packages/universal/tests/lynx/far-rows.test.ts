/** Long lists whose far rows are not made yet (`lynx/layout/far-rows.ts`), on a page that lays its boxes out one below the other. */
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';

interface FakeElement {
  readonly tag: string;
  readonly children: FakeElement[];
  parent?: FakeElement | undefined;
  styles: string;
  classes: string;
  text: string;
  /** How far it is scrolled, for a scroll view. */
  offset: number;
  readonly listeners: Record<string, ((event: unknown) => void)[]>;
}

const WINDOW = 800;
const BOX = 400;

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

const { flushPage, pageMounted } = await import('../../lynx/tree/flush');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');
const { NativeNode, nativeRuntimeDocument, nativeText } = await import('../../lynx/tree/native-tree');
const { scrollingOf } = await import('../../lynx/tree/scrolling');
const { setWindowSize } = await import('../../lynx/window/device');
const { createIndexedValueSlot, createRenderValue, createRowList } = await import('@auwla/runtime/client') as unknown as typeof import('../../../runtime/src/render-value') & typeof import('../../../runtime/src/row-list');
await import('../../lynx/layout/far-rows');
type Node = InstanceType<typeof NativeNode>;

const make = (tag: string): FakeElement => ({ tag, children: [], styles: '', classes: '', text: '', offset: 0, listeners: {} });
const fake = (node: Node) => node.outerElement as unknown as FakeElement;

/** What was worked out of the layout, until something changes. */
let heights = new Map<FakeElement, number>();
let tops = new Map<FakeElement, ReadonlyMap<FakeElement, number>>();
function changed(): void {
  if (heights.size > 0) {
    heights = new Map();
    tops = new Map();
  }
}

function heightOf(element: FakeElement): number {
  let height = heights.get(element);
  if (height === undefined) {
    heights.set(element, height = layOut(element));
  }
  return height;
}

/** How tall it is: a row by its words, and those with a `!` are taller than the others. The marker of an item takes no room. */
function layOut(element: FakeElement): number {
  if (element.styles.includes('position: absolute')) {
    return 0;
  }
  const own = /(?:^|[ ;])height: ([\d.]+)px/.exec(element.styles)?.[1];
  if (own !== undefined) {
    return Number(own);
  }
  if (/\bbox\b/.test(element.classes) && element.tag === 'scroll-view') {
    return BOX;
  }
  if (element.tag === 'text') {
    return wordsOf(element).includes('!') ? 90 : 40;
  }
  if (/\bgrid\b/.test(element.classes)) {
    return linesOf(element).reduce((sum, line) => sum + Math.max(...line.map(heightOf)), 0);
  }
  return element.children.reduce((sum, child) => sum + heightOf(child), 0);
}

/** The children of a grid of three columns, by row. One that is as wide as the grid has a row for itself. */
function linesOf(grid: FakeElement): FakeElement[][] {
  const lines: FakeElement[][] = [];
  for (const child of grid.children) {
    const line = lines.at(-1);
    const isWide = child.styles.includes('grid-column');
    if (line === undefined || isWide || line.length === 3 || line[0]!.styles.includes('grid-column')) {
      lines.push([child]);
    } else {
      line.push(child);
    }
  }
  return lines;
}

const wordsOf = (element: FakeElement): string => element.text + element.children.map(wordsOf).join('');

function topOf(element: FakeElement): number {
  const { parent } = element;
  if (parent === undefined) {
    return 0;
  }
  let within = tops.get(parent);
  if (within === undefined) {
    const placed = new Map<FakeElement, number>();
    let top = 0;
    for (const line of /\bgrid\b/.test(parent.classes) ? linesOf(parent) : parent.children.map((child) => [child])) {
      line.forEach((child) => placed.set(child, top));
      top += Math.max(...line.map(heightOf));
    }
    tops.set(parent, within = placed);
  }
  return topOf(parent) - parent.offset + within.get(element)!;
}

let frames: (() => void)[] = [];
/** Draw some frames, with the timers in between. */
async function draw(count = 1): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    const calls = frames;
    frames = [];
    calls.forEach((call) => call());
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  }
}

/** The lists of a test, which end with it. */
const lists: { dispose(): void }[] = [];
let clock: { mockRestore(): void; mockImplementation(now: () => number): unknown };
let app: Node | undefined;
let view: Node;
beforeEach(() => {
  frames = [];
  // How many rows come at a time goes by how long they take.
  clock = spyOn(Date, 'now').mockReturnValue(0);
  stubGlobal('SystemInfo', { platform: 'Linux' });
  setWindowSize({ width: 400, height: WINDOW });
  stubGlobal('requestAnimationFrame', (call: () => void) => frames.push(call));
  for (const [name, tag] of Object.entries({ __CreateView: 'view', __CreateText: 'text', __CreateScrollView: 'scroll-view', __CreateImage: 'image' })) {
    stubGlobal(name, () => make(tag));
  }
  stubGlobal('__CreateElement', make);
  stubGlobal('__CreateRawText', (text: string) => Object.assign(make('raw-text'), { text }));
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: string) => { if (name === 'text') element.text = value; changed(); });
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; changed(); });
  stubGlobal('__SetClasses', (element: FakeElement, classes: string) => { element.classes = classes; changed(); });
  stubGlobal('__GetElementUniqueID', () => 1);
  stubGlobal('__GetParent', (child: FakeElement) => child.parent);
  for (const name of ['__SetID', '__AddInlineStyle', '__RemoveEventListener']) {
    stubGlobal(name, () => undefined);
  }
  stubGlobal('__AddEventListener', (element: FakeElement, event: string, listener: (event: unknown) => void) => { (element.listeners[event] ??= []).push(listener); });
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => { parent.children.push(child); child.parent = parent; changed(); });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    parent.children.splice(parent.children.indexOf(before), 0, child);
    child.parent = parent;
    changed();
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => {
    parent.children.splice(parent.children.indexOf(child), 1);
    child.parent = undefined;
    changed();
  });
  stubGlobal('__InvokeUIMethod', (element: FakeElement, method: string, parameters: { readonly offset?: number }, answer: (result: unknown) => void) => {
    if (method === 'boundingClientRect') {
      answer({ code: 0, data: { left: 0, width: 400, top: topOf(element), height: heightOf(element) } });
    } else if (method === 'scrollTo') {
      scrollTo(element, parameters.offset!);
    }
  });
  setStyleNotes({
    attributes: [], generated: [], breakpoints: [], schemes: [],
    places: ['nth-child(even)', 'last-child'],
    hints: [
      { classes: ['box'], scroll: 'y', boxed: true },
      { classes: ['grid'], display: 'flex', grid: true },
      { classes: ['row'], display: 'flex' },
    ],
  });
  const page = make('page');
  app = NativeNode.page(page as never);
  view = NativeNode.element('div', 1);
  app.appendChild(view);
  flushPage();
  pageMounted();
});
afterEach(async () => {
  lists.splice(0).forEach((list) => list.dispose());
  app?.replaceChildren();
  flushPage();
  pageMounted(false);
  setStyleNotes({ attributes: [], places: [], generated: [], breakpoints: [], schemes: [], hints: [] });
  setWindowSize({ width: 0, height: 0 });
  // What still waits for a frame has it: the next page asks for its own.
  while (frames.length > 0) {
    await draw();
  }
  clock.mockRestore();
  unstubAllGlobals();
});

/** Scroll as a person does: Lynx tells of it. */
function scrollTo(element: FakeElement, offset: number): void {
  const content = element.children.reduce((sum, child) => sum + heightOf(child), 0);
  element.offset = Math.max(0, Math.min(offset, content - heightOf(element)));
  element.listeners.scroll?.forEach((listener) => listener({ detail: { scrollTop: element.offset, scrollHeight: content } }));
}

function element(tag: string, className: string, parent: Node): Node {
  const node = NativeNode.element(tag, 1);
  if (className !== '') {
    node.className = className;
  }
  parent.appendChild(node);
  return node;
}

interface Item { readonly id: number; readonly words: string }
const items = (from: number, to: number, words = (id: number) => `${id}${id % 7 === 0 ? '!' : ''}`): Item[] => (
  Array.from({ length: to - from }, (_none, index) => ({ id: from + index, words: words(from + index) }))
);

const owner = { id: 'rows', entity: undefined, batch: null };

function rowNode(item: Item, content = 'p'): Node {
  const node = NativeNode.element('li', 1);
  node.setAttribute('id', `row-${item.id}`);
  if (content === 'input') {
    element('input', '', node);
  }
  element('p', '', node).appendChild(nativeText(item.words));
  return node;
}

/** Rows as the compiler writes them for a list whose rows have no state. */
function compiledList(parent: Node, content?: string) {
  const place = nativeRuntimeDocument.createTextNode('') as unknown as Node;
  parent.appendChild(place);
  const list = createRowList(place as never, owner, (item) => (item as Item).id, (item) => {
    const node = rowNode(item as Item, content);
    return { node: node as never, update() {}, dispose() {} };
  });
  lists.push(list);
  return { show: (now: readonly Item[]) => list.map(now), dispose: () => list.dispose() };
}

/** And for one whose rows may have some. */
function storedList(parent: Node) {
  const place = nativeRuntimeDocument.createTextNode('') as unknown as Node;
  parent.appendChild(place);
  const slot = createIndexedValueSlot(place as never, owner);
  const program = { mount: ([item]: readonly unknown[]) => ({ nodes: [rowNode(item as Item) as never], update() {}, dispose() {} }) };
  lists.push(slot);
  return { show: (now: readonly Item[]) => slot.write(now.map((item) => createRenderValue(program, [item], item.id, true))), dispose: () => slot.dispose() };
}

const made = (parent: Node) => parent.childNodes.filter(({ nodeType }) => nodeType === 1);
const idOf = (node: Node) => Number(node.getAttribute('id')!.slice(4));
/** The rows that the box shows, and whether some of it is empty. */
function seen(box: Node, rows: Node = box): { readonly ids: number[]; readonly isFull: boolean; readonly tops: number[] } {
  const top = topOf(fake(box));
  const shown = made(rows).filter((row) => topOf(fake(row)) < top + BOX && topOf(fake(row)) + heightOf(fake(row)) > top);
  const covered = shown.reduce((sum, row) => sum + Math.min(top + BOX, topOf(fake(row)) + heightOf(fake(row))) - Math.max(top, topOf(fake(row))), 0);
  return { ids: shown.map(idOf), isFull: covered >= BOX - 1, tops: shown.map((row) => topOf(fake(row))) };
}

for (const [name, open] of [['rows without state', compiledList], ['rows with state', storedList]] as const) {
  describe(name, () => {
    it('makes what the page shows and a little more, and has room for the others', async () => {
      const box = element('ul', 'box', view);
      open(box).show(items(0, 1000));
      flushPage();
      await draw(6);
      const count = made(box).length;
      expect(count).toBeGreaterThan(9);
      expect(count).toBeLessThan(80);
      expect(seen(box)).toMatchObject({ isFull: true });
      const content = fake(box).children[0]!;
      // About as tall as all the rows are: 1,000 of 47 pixels.
      expect(heightOf(content)).toBeGreaterThan(40_000);
      expect(heightOf(content)).toBeLessThan(56_000);
    });

    it('has the rows there before the reader comes to them, going down and back up', async () => {
      const box = element('ul', 'box', view);
      open(box).show(items(0, 1000));
      flushPage();
      await draw(6);
      let offset = 0;
      for (const step of [...Array(60).fill(120), ...Array(40).fill(-150)]) {
        const before = seen(box);
        offset = fake(box).offset;
        scrollTo(fake(box), offset + step);
        const moved = fake(box).offset - offset;
        await draw(1);
        const after = seen(box);
        expect(after.isFull).toBe(true);
        // Each row has moved by what was scrolled, and by nothing else.
        const kept = after.ids.findIndex((id) => before.ids.includes(id));
        expect(after.tops[kept]).toBeCloseTo(before.tops[before.ids.indexOf(after.ids[kept]!)]! - moved, 0);
      }
    });

    it('has the rows of a far place, and stays where it is as those before them come in', async () => {
      const box = element('ul', 'box', view);
      open(box).show(items(0, 1000));
      flushPage();
      await draw(6);
      box.scrollTo({ top: 30_000 });
      await draw(2);
      expect(seen(box).isFull).toBe(true);
      expect(seen(box).ids[0]).toBeGreaterThan(500);
      expect(made(box).length).toBeLessThan(140);
      await draw(4);
      for (let step = 0; step < 40; step += 1) {
        const before = seen(box);
        const from = fake(box).offset;
        scrollTo(fake(box), from - 90);
        await draw(1);
        const after = seen(box);
        expect(after.isFull).toBe(true);
        const kept = after.ids.find((id) => before.ids.includes(id))!;
        expect(Math.abs(after.tops[after.ids.indexOf(kept)]! - before.tops[before.ids.indexOf(kept)]! - 90)).toBeLessThan(1);
      }
    });

    it('opens at its end where the app scrolls it there', async () => {
      const box = element('ul', 'box', view);
      open(box).show(items(0, 1000));
      box.scrollTop = box.scrollHeight;
      expect(made(box).map(idOf).at(-1)).toBe(999);
      flushPage();
      await draw(6);
      expect(seen(box).ids.at(-1)).toBe(999);
      expect(seen(box).isFull).toBe(true);
      expect(made(box).length).toBeLessThan(200);
    });

    it('gives all of its rows to who asks for them', async () => {
      const box = element('ul', 'box', view);
      const list = open(box);
      list.show(items(0, 300));
      flushPage();
      await draw(2);
      const few = made(box).length;
      expect(few).toBeLessThan(100);
      // One that is there needs no others.
      expect(view.querySelector('#row-1')).toBe(made(box)[1]!);
      expect(made(box).length).toBe(few);
      expect(idOf(view.querySelector('#row-250')!)).toBe(250);
      expect(view.querySelectorAll('li').length).toBe(300);

      list.show(items(300, 900));
      flushPage();
      expect(made(box).length).toBeLessThan(400);
      expect(box.children.length).toBe(600);
      expect(box.children.map(idOf)).toEqual(items(300, 900).map(({ id }) => id));
    });

    it('leaves nothing behind as it goes', async () => {
      const box = element('ul', 'box', view);
      const list = open(box);
      list.show(items(0, 300));
      flushPage();
      await draw(2);
      list.show([]);
      flushPage();
      await draw(2);
      expect(fake(box).children[0]!.children).toEqual([]);
      list.show(items(0, 300));
      flushPage();
      expect(made(box).length).toBeGreaterThan(5);
      list.dispose();
      flushPage();
      expect(fake(box).children[0]!.children).toEqual([]);
    });
  });
}

it('makes all of a short list at once', () => {
  const box = element('ul', 'box', view);
  // Many words in each, so that a few would fill the page.
  compiledList(box).show(items(0, 24));
  flushPage();
  expect(made(box).length).toBe(24);
});

it('keeps to whole rows of a grid', async () => {
  const box = element('div', 'box', view);
  const grid = element('div', 'grid', box);
  compiledList(grid).show(items(0, 900, (id) => `${id}`));
  flushPage();
  await draw(6);
  box.scrollTo({ top: 6000 });
  await draw(4);
  expect(seen(box, grid).ids.length).toBeGreaterThan(20);
  for (const line of linesOf(fake(grid)).slice(0, -1).filter((one) => !one[0]!.styles.includes('grid-column'))) {
    expect(Number(wordsOf(line[0]!)) % 3).toBe(0);
  }
});

it('counts the rows that are not made, for `:nth-child` and the numbers of an `<ol>`', async () => {
  const box = element('ol', 'box', view);
  compiledList(box).show(items(0, 1000));
  flushPage();
  await draw(6);
  box.scrollTo({ top: 30_000 });
  await draw(3);
  const rows = made(box);
  expect(idOf(rows[0]!)).toBeGreaterThan(100);
  for (const row of rows) {
    // The first is the first child, so an odd number is an even place.
    expect(row.allClasses.includes('even')).toBe(idOf(row) % 2 === 1);
    expect(row.allClasses.includes('last')).toBe(idOf(row) === 999);
  }
});

it('makes all of a list whose rest no box can stand for', async () => {
  const row = element('div', 'row', view);
  compiledList(row).show(items(0, 200));
  flushPage();
  expect(made(row).length).toBeLessThan(100);
  await new Promise((resolve) => { setTimeout(resolve, 60); });
  expect(made(row).length).toBe(200);
});

it('never takes away a row that somebody may have written in', async () => {
  const box = element('ul', 'box', view);
  compiledList(box, 'input').show(items(0, 300));
  flushPage();
  await draw(3);
  const [first] = made(box);
  box.scrollTo({ top: 9000 });
  await draw(3);
  expect(first!.isConnected).toBe(true);
  expect(seen(box).isFull).toBe(true);
});

it('says what a scroller is as tall as before it is one', () => {
  const box = element('ul', 'box', view);
  expect(box.scrollHeight).toBe(0);
  expect(scrollingOf(box)).toBeDefined();
});

it('weights multi-element rows so rich cards do not over-mount on the first frame', () => {
  const box = element('ul', 'box', view);
  const place = nativeRuntimeDocument.createTextNode('') as unknown as Node;
  box.appendChild(place);
  const list = createRowList(place as never, owner, (item) => (item as Item).id, (item) => {
    const node = NativeNode.element('li', 1);
    node.setAttribute('id', `row-${(item as Item).id}`);
    // 18 nested elements with only 2 text nodes, mirroring a rich message bubble.
    for (let i = 0; i < 16; i += 1) {
      element('span', '', node);
    }
    element('p', '', node).appendChild(nativeText((item as Item).words));
    element('span', '', node).appendChild(nativeText('12:00'));
    return { node: node as never, update() {}, dispose() {} };
  });
  lists.push(list);
  list.map(items(0, 120));
  flushPage();
  // Weight ceil(19/3) = 7 -> SCREENFUL (60) stops well below the 30 rows words-only would mount.
  expect(made(box).length).toBeGreaterThanOrEqual(8);
  expect(made(box).length).toBeLessThanOrEqual(15);
});

it('caps the first synchronous batch when heavy rows exceed the first-look time budget', () => {
  let now = 1000;
  clock.mockImplementation(() => now);
  const box = element('ul', 'box', view);
  const place = nativeRuntimeDocument.createTextNode('') as unknown as Node;
  box.appendChild(place);
  const list = createRowList(place as never, owner, (item) => (item as Item).id, (item) => {
    now += 60;
    const node = rowNode(item as Item);
    return { node: node as never, update() {}, dispose() {} };
  });
  lists.push(list);
  list.map(items(0, 120));
  expect(made(box).length).toBe(4);
  flushPage();
  expect(made(box).length).toBeLessThanOrEqual(8);
});
