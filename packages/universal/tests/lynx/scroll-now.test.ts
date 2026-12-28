/**
 * What an app reads right after it has scrolled something (`lynx/tree/destination.ts`). Lynx here does as the real one: it
 * goes there after the coming flush, and says so in a `scroll` event that comes later still.
 */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';

interface FakeElement {
  readonly tag: string;
  readonly children: FakeElement[];
  parent?: FakeElement;
  styles: string;
  offset: number;
  readonly listeners: Record<string, ((event: unknown) => void)[]>;
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

const { flushPage, pageMounted } = await import('../../lynx/tree/flush');
const { anyUnderway } = await import('../../lynx/tree/destination');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');
const { setWindowSize, windowSize } = await import('../../lynx/window/device');
const { documentElement } = await import('../../lynx/window/html-element');
const { NativeNode } = await import('../../lynx/tree/native-tree');
type Node = InstanceType<typeof NativeNode>;

const WINDOW = 800;
/** How much is seen of a box that scrolls. */
const SEEN = 400;
/** How long after Lynx has scrolled its `scroll` event comes, in milliseconds. */
const LATE = 20;

const make = (tag: string): FakeElement => ({ tag, children: [], styles: '', offset: 0, listeners: {} });
const lynx = (node: Node) => node.element as unknown as FakeElement;
const isAcross = (element: FakeElement) => element.styles.includes('across');

/** Everything is as large as its style says, or as what is in it, and stands in one line. */
function lengthOf(element: FakeElement): number {
  if (element.tag === 'scroll-view') {
    return element.parent?.tag === 'page' ? WINDOW : SEEN;
  }
  const own = /(?:^|[ ;])(?:width|height): ([\d.]+)px/.exec(element.styles)?.[1];
  return own === undefined ? element.children.reduce((sum, child) => sum + lengthOf(child), 0) : Number(own);
}

function placeOf(element: FakeElement): number {
  const { parent } = element;
  if (parent === undefined || element.styles.includes('position: fixed')) {
    return 0;
  }
  const before = parent.children.slice(0, parent.children.indexOf(element)).reduce((sum, child) => sum + lengthOf(child), 0);
  return placeOf(parent) - parent.offset + before;
}

const contentOf = (element: FakeElement) => element.children.reduce((sum, child) => sum + lengthOf(child), 0);
const rangeOf = (element: FakeElement) => Math.max(0, contentOf(element) - lengthOf(element));
const rest = (time: number) => new Promise((resolve) => { setTimeout(resolve, time); });

/** Lynx says where it is. */
function tell(element: FakeElement, at = element.offset): void {
  element.listeners.scroll?.forEach((heard) => heard({ detail: { scrollTop: at, scrollLeft: at, scrollHeight: contentOf(element) } }));
}

const all: FakeElement[] = [];
let asked: number[] = [];
let page: Node;
let before: ReturnType<typeof windowSize>;

beforeEach(() => {
  asked = [];
  all.length = 0;
  before = windowSize();
  setWindowSize({ width: 400, height: WINDOW });
  setStyleNotes({
    attributes: [], places: [], generated: [], breakpoints: [], schemes: [],
    hints: [{ classes: ['list'], scroll: 'y' }, { classes: ['row'], scroll: 'x' }, { classes: ['bar'], fixed: true }],
  });
  stubGlobal('SystemInfo', { platform: 'Android' });
  for (const name of ['scrollTo', 'scroll', 'scrollBy', 'scrollX', 'scrollY', 'pageXOffset', 'pageYOffset']) {
    stubGlobal(name, undefined);
  }
  for (const [name, tag] of Object.entries({ __CreateView: 'view', __CreateText: 'text', __CreateScrollView: 'scroll-view', __CreateRawText: 'raw-text', __CreateElement: 'other' })) {
    stubGlobal(name, () => {
      const made = make(tag);
      all.push(made);
      return made;
    });
  }
  for (const name of ['__SetID', '__SetClasses', '__AddInlineStyle', '__SetAttribute', '__RemoveEventListener']) {
    stubGlobal(name, () => undefined);
  }
  stubGlobal('__GetElementUniqueID', () => 1);
  stubGlobal('__GetParent', (child: FakeElement) => child.parent);
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__AddEventListener', (element: FakeElement, event: string, heard: (event: unknown) => void) => { (element.listeners[event] ??= []).push(heard); });
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => { parent.children.push(child); child.parent = parent; });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, next: FakeElement) => {
    parent.children.splice(parent.children.indexOf(next), 0, child);
    child.parent = parent;
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => { parent.children.splice(parent.children.indexOf(child), 1); });
  stubGlobal('__InvokeUIMethod', (element: FakeElement, method: string, { offset, smooth }: { readonly offset: number; readonly smooth: boolean }, answer: (result: unknown) => void) => {
    if (method === 'scrollTo') {
      asked.push(offset);
      if (!smooth) {
        const from = element.offset;
        element.offset = Math.min(offset, rangeOf(element));
        if (element.offset !== from) {
          setTimeout(() => tell(element), LATE);
        }
      }
    } else if (method === 'getScrollInfo') {
      answer({ code: 0, data: { scrollX: element.offset, scrollY: element.offset, scrollRange: rangeOf(element) } });
    } else {
      answer({ code: 0, data: { left: placeOf(element), top: placeOf(element), width: 100, height: lengthOf(element) } });
    }
  });
  page = NativeNode.page(make('page') as never);
  flushPage();
  pageMounted();
});

afterEach(async () => {
  await rest(150);
  page.replaceChildren();
  flushPage();
  pageMounted(false);
  setStyleNotes(undefined);
  setWindowSize(before);
  unstubAllGlobals();
});

function box(className: string, style = '', parent: Node = page): Node {
  const node = NativeNode.element('div', 1);
  node.className = className;
  if (style !== '') {
    node.setAttribute('style', style);
  }
  parent.appendChild(node);
  return node;
}

/** A box that scrolls, with ten rows of 100 pixels in it, as Lynx has laid it out. */
function list(className = 'list'): { readonly list: Node; readonly rows: Node[] } {
  const list = box(className);
  const rows = Array.from({ length: 10 }, () => box('', className === 'row' ? 'width: 100px' : 'height: 100px', list));
  flushPage();
  for (const element of all) {
    element.listeners.layoutchange?.forEach((heard) => heard({ detail: { width: lengthOf(element), height: lengthOf(element) } }));
  }
  return { list, rows };
}

const top = (node: Node) => node.getBoundingClientRect().top;

it('is where the app has sent it at once, and what is in it too', async () => {
  const { list: box, rows } = list();
  box.scrollTop = 250;
  expect(box.scrollTop).toBe(250);
  expect(top(rows[3]!)).toBe(50);
  // Its place in the page is the same wherever the list is.
  expect(rows[3]!.offsetTop).toBe(300);
  expect(top(box)).toBe(0);

  // Lynx is there, and has not said so.
  await rest(5);
  expect(lynx(box).offset).toBe(250);
  expect([box.scrollTop, top(rows[3]!), rows[3]!.offsetTop]).toEqual([250, 50, 300]);

  await rest(LATE + 10);
  expect(anyUnderway()).toBe(false);
  expect([box.scrollTop, top(rows[3]!), rows[3]!.offsetTop]).toEqual([250, 50, 300]);
});

it('goes on from there', async () => {
  const { list: box } = list();
  box.scrollTop += 100;
  box.scrollTop += 100;
  box.scrollBy({ top: 30 });
  box.scrollBy(0, 5);
  expect(box.scrollTop).toBe(235);
  await rest(5);
  expect(lynx(box).offset).toBe(235);
});

it('takes the same as in a browser', () => {
  const { list: box } = list();
  box.scrollTo(0, 120);
  expect(box.scrollTop).toBe(120);
  box.scroll({ top: 80 });
  expect(box.scrollTop).toBe(80);
  box.scrollTo({ left: 40 });
  box.scrollTo();
  box.scrollBy();
  expect([box.scrollTop, box.scrollLeft]).toEqual([80, 0]);
  (box as { scrollTop: unknown }).scrollTop = '60';
  expect(box.scrollTop).toBe(60);
});

it('is at its end at most, and at 0 at least', () => {
  const { list: box } = list();
  box.scrollTop = 5000;
  expect(box.scrollTop).toBe(600);
  box.scrollBy(0, -9000);
  expect(box.scrollTop).toBe(0);
});

it('does not go back for an event of before', async () => {
  const { list: box } = list();
  box.scrollTop = 250;
  // The wheel, a moment ago.
  tell(lynx(box), 30);
  expect(box.scrollTop).toBe(250);
  await rest(5);
  tell(lynx(box), 90);
  expect(box.scrollTop).toBe(250);
  await rest(LATE + 10);
  expect(box.scrollTop).toBe(250);
});

it('is where the person moves it from then on', async () => {
  const { list: box } = list();
  box.scrollTop = 250;
  await rest(5);
  lynx(box).offset = 320;
  tell(lynx(box));
  expect(box.scrollTop).toBe(320);
});

it('is where Lynx has it, if that went nowhere', async () => {
  const { list: box } = list();
  const invoke = (globalThis as Record<string, unknown>).__InvokeUIMethod as (...args: unknown[]) => void;
  stubGlobal('__InvokeUIMethod', (element: unknown, method: string, ...rest: unknown[]) => {
    if (method !== 'scrollTo') {
      invoke(element, method, ...rest);
    }
  });
  box.scrollTop = 250;
  expect(box.scrollTop).toBe(250);
  await rest(130);
  expect(box.scrollTop).toBe(0);
  expect(anyUnderway()).toBe(false);
});

it('waits for nothing where it stands already', async () => {
  const { list: box } = list();
  box.scrollTop = 0;
  await rest(130);
  expect(anyUnderway()).toBe(false);
});

it('is still where it is as a smooth scroll begins', () => {
  const { list: box, rows } = list();
  box.scrollTo({ top: 300, behavior: 'smooth' });
  expect([box.scrollTop, top(rows[0]!)]).toEqual([0, 0]);
});

it('is forgotten for one that leaves the page before', async () => {
  const { list: box } = list();
  box.scrollTop = 250;
  box.remove();
  await rest(5);
  expect(anyUnderway()).toBe(false);
  expect(asked).toEqual([]);
});

it('does the same for one that scrolls across, also before it is made', async () => {
  const { list: row, rows } = list('row');
  row.scrollLeft = 150;
  row.scrollBy({ left: 100 });
  expect([row.scrollLeft, row.scrollTop]).toEqual([250, 0]);
  expect(rows[2]!.getBoundingClientRect().left).toBe(-50);
  await rest(5);
  expect(lynx(row).offset).toBe(250);

  const later = box('row');
  box('', 'width: 900px', later);
  later.scrollLeft = 200;
  await rest(5);
  expect(lynx(later).offset).toBe(200);
});

it('does the same for the page', async () => {
  const content = box('', 'height: 3000px');
  const bar = box('bar', 'position: fixed');
  const word = box('', 'height: 20px', bar);
  flushPage();
  const scope = globalThis as unknown as Window;
  scope.scrollTo(0, 500);
  expect([scope.scrollY, scope.pageYOffset, documentElement.scrollTop]).toEqual([500, 500, 500]);
  expect([top(content), content.offsetTop]).toEqual([-500, 0]);
  // What is fixed stays, with all in it.
  expect(top(word)).toBe(0);
  scope.scrollBy(0, 100);
  expect(scope.scrollY).toBe(600);
  await rest(LATE + 10);
  expect([scope.scrollY, top(content)]).toEqual([600, -600]);
  expect(anyUnderway()).toBe(false);

  scope.scrollTo(0, 90_000);
  expect(scope.scrollY).toBe(documentElement.scrollHeight - WINDOW);
});

it('gives the height of the page, at least that of the window', () => {
  expect([documentElement.scrollHeight, page.scrollHeight]).toEqual([WINDOW, WINDOW]);
  box('', 'height: 3000px');
  flushPage();
  expect([documentElement.scrollHeight, page.scrollHeight]).toEqual([3000, 3000]);
});
