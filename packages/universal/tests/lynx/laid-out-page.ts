/**
 * A page that lays its boxes out one below the other, for what goes by where the rows of a list stand. A test starts it before
 * each case and ends it after (`startPage`, `endPage`), and draws the frames itself (`draw`).
 */
import { mock, spyOn } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';

export interface FakeElement {
  readonly tag: string;
  readonly children: FakeElement[];
  readonly attributes: Record<string, unknown>;
  parent?: FakeElement | undefined;
  styles: string;
  classes: string;
  text: string;
  /** How far it is scrolled, for a scroll view. */
  offset: number;
  readonly listeners: Record<string, ((event: unknown) => void)[]>;
}

/** How tall the window is, and a `.box`, which scrolls. */
export const WINDOW = 800;
export const BOX = 400;

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

export const { flushPage, pageMounted } = await import('../../lynx/tree/flush');
export const { setStyleNotes } = await import('../../lynx/styles/style-notes');
export const { NativeNode, nativeRuntimeDocument, nativeText } = await import('../../lynx/tree/native-tree');
export const { scrollingOf } = await import('../../lynx/tree/scrolling');
const { setWindowSize } = await import('../../lynx/window/device');
export const { createIndexedValueSlot, createRenderValue, createRowList } = await import('@auwla/runtime/client') as unknown as typeof import('../../../runtime/src/render-value') & typeof import('../../../runtime/src/row-list');
await import('../../lynx/layout/far-rows');
export type Node = InstanceType<typeof NativeNode>;

const make = (tag: string): FakeElement => ({ tag, children: [], attributes: {}, styles: '', classes: '', text: '', offset: 0, listeners: {} });
export const fake = (node: Node) => node.outerElement as unknown as FakeElement;

/** What was worked out of the layout, until something changes. */
let heights = new Map<FakeElement, number>();
let tops = new Map<FakeElement, ReadonlyMap<FakeElement, number>>();
function changed(): void {
  if (heights.size > 0) {
    heights = new Map();
    tops = new Map();
  }
}

export function heightOf(element: FakeElement): number {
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
export function linesOf(grid: FakeElement): FakeElement[][] {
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

export const wordsOf = (element: FakeElement): string => element.text + element.children.map(wordsOf).join('');

export function topOf(element: FakeElement): number {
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
  return topOf(parent) - parent.offset + within.get(element)! + Number(/translateY\((-?[\d.]+)px\)/.exec(element.styles)?.[1] ?? 0);
}

/** Lynx has no answer for one that is not on the page, or not yet. */
function isOnPage(element: FakeElement): boolean {
  return element.parent === undefined ? element.tag === 'page' : isOnPage(element.parent);
}

let frames: (() => void)[] = [];
/** Draw some frames, with the timers in between. */
export async function draw(count = 1): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    const calls = frames;
    frames = [];
    calls.forEach((call) => call());
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  }
}

/** Wait for the rest of a long box, which comes a moment after its first screenful (`lynx/layout/first-look.ts`), and for what follows from it. */
export async function drawTheRest(): Promise<void> {
  await draw();
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  await draw(2);
}

/** The lists of a test, which end with it. */
export const lists: { dispose(): void }[] = [];
export let clock: { mockRestore(): void; mockImplementation(now: () => number): unknown };
let app: Node | undefined;
/** The element of the app that a test puts its own in. */
export let view: Node;

export function startPage(platform = 'Linux'): void {
  frames = [];
  // How many rows come at a time goes by how long they take.
  clock = spyOn(Date, 'now').mockReturnValue(0);
  stubGlobal('SystemInfo', { platform });
  setWindowSize({ width: 400, height: WINDOW });
  stubGlobal('requestAnimationFrame', (call: () => void) => frames.push(call));
  for (const [name, tag] of Object.entries({ __CreateView: 'view', __CreateText: 'text', __CreateScrollView: 'scroll-view', __CreateImage: 'image' })) {
    stubGlobal(name, (page: unknown) => {
      if (typeof page !== 'number') {
        // As Lynx does, but that only logs it and gives nothing.
        throw new Error(`${name} param 0 should be Number`);
      }
      return make(tag);
    });
  }
  stubGlobal('__CreateElement', make);
  stubGlobal('__CreateRawText', (text: string) => Object.assign(make('raw-text'), { text }));
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: unknown) => {
    element.attributes[name] = value;
    if (name === 'text') {
      element.text = value as string;
    }
    changed();
  });
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; changed(); });
  stubGlobal('__SetClasses', (element: FakeElement, classes: string) => { element.classes = classes; changed(); });
  stubGlobal('__GetElementUniqueID', () => 1);
  stubGlobal('__GetParent', (child: FakeElement) => child.parent);
  stubGlobal('__NextElement', (child: FakeElement) => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null);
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
    // Android is asked the same in another way (`lynx/tree/measure.ts`).
    if (method === 'boundingClientRect' || method === 'requestUIInfo') {
      answer(isOnPage(element) ? { code: 0, data: { left: 0, width: 400, top: topOf(element), height: heightOf(element) } } : { code: 1 });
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
  app = NativeNode.page(make('page') as never);
  view = NativeNode.element('div', 1);
  app.appendChild(view);
  flushPage();
  pageMounted();
}

export async function endPage(): Promise<void> {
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
}

/** Scroll as a person does: Lynx tells of it. */
export function scrollTo(element: FakeElement, offset: number): void {
  const content = element.children.reduce((sum, child) => sum + heightOf(child), 0);
  element.offset = Math.max(0, Math.min(offset, content - heightOf(element)));
  changed();
  element.listeners.scroll?.forEach((listener) => listener({ detail: { scrollTop: element.offset, scrollHeight: content } }));
}

export function element(tag: string, className: string, parent: Node): Node {
  const node = NativeNode.element(tag, 1);
  if (className !== '') {
    node.className = className;
  }
  parent.appendChild(node);
  return node;
}

export interface Item { readonly id: number; readonly words: string }
export const items = (from: number, to: number, words = (id: number) => `${id}${id % 7 === 0 ? '!' : ''}`): Item[] => (
  Array.from({ length: to - from }, (_none, index) => ({ id: from + index, words: words(from + index) }))
);

export const owner = { id: 'rows', entity: undefined, batch: null };

export function rowNode(item: Item, content = 'p'): Node {
  const node = NativeNode.element('li', 1);
  node.setAttribute('id', `row-${item.id}`);
  if (content === 'input') {
    element('input', '', node);
  }
  element('p', '', node).appendChild(nativeText(item.words));
  return node;
}

/** Rows as the compiler writes them for a list whose rows have no state. */
export function compiledList(parent: Node, content?: string) {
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
export function storedList(parent: Node, bounded = true) {
  const place = nativeRuntimeDocument.createTextNode('') as unknown as Node;
  parent.appendChild(place);
  const slot = createIndexedValueSlot(place as never, owner);
  const program = {
    mount([item]: readonly unknown[]) {
      const row = rowNode(item as Item);
      if (bounded) {
        return { nodes: [row as never], update() {}, dispose() {} };
      }
      // A component's markup, with an anchor of its own beside the element.
      const whole = nativeRuntimeDocument.createDocumentFragment();
      whole.appendChild(row as never);
      whole.appendChild(nativeRuntimeDocument.createTextNode(''));
      return { nodes: [whole as never], update() {}, dispose() {} };
    },
  };
  lists.push(slot);
  return { show: (now: readonly Item[]) => slot.write(now.map((item) => createRenderValue(program, [item], item.id, bounded))), dispose: () => slot.dispose() };
}

/** Rows of a component that the compiler cannot promise to be one element, as in a file that loads data. */
export const componentList = (parent: Node) => storedList(parent, false);

export const made = (parent: Node) => parent.childNodes.filter(({ nodeType }) => nodeType === 1);
export const idOf = (node: Node) => Number(node.getAttribute('id')!.slice(4));
/** The rows that the box shows, and whether some of it is empty. */
export function seen(box: Node, rows: Node = box): { readonly ids: number[]; readonly isFull: boolean; readonly tops: number[] } {
  const top = topOf(fake(box));
  const shown = made(rows).filter((row) => topOf(fake(row)) < top + BOX && topOf(fake(row)) + heightOf(fake(row)) > top);
  const covered = shown.reduce((sum, row) => sum + Math.min(top + BOX, topOf(fake(row)) + heightOf(fake(row))) - Math.max(top, topOf(fake(row))), 0);
  return { ids: shown.map(idOf), isFull: covered >= BOX - 1, tops: shown.map((row) => topOf(fake(row))) };
}
