/** Boxes that scroll across: sizes in them of so many percent (`lynx/layout/rooms.ts`), and where they come to rest (`lynx/layout/snapping.ts`). */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { cssContext, plainCss, toLynxCss } from '../../src/css/lynx-css.ts';
import { alignedAs, partsAsPixels, restRoomIn, sizeIn, snapsAs, withPartsAsPixels } from '../../src/shared/scrolled-styles.ts';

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
const { setStyleNotes } = await import('../../lynx/styles/style-notes');
const { NativeNode } = await import('../../lynx/tree/native-tree');
const { restPlace } = await import('../../lynx/layout/snapping');
type Node = InstanceType<typeof NativeNode>;

/** What is seen of each box that scrolls. */
let seen = 400;
const make = (tag: string): FakeElement => ({ tag, children: [], styles: '', offset: 0, listeners: {} });
const lynx = (node: Node) => node.element as unknown as FakeElement;

/** A page where all stands in one row: a box that scrolls is as wide as `seen`, and all else as wide as its style says, or what is in it. */
function widthOf(element: FakeElement): number {
  if (element.tag === 'scroll-view') {
    return seen;
  }
  const own = /(?:^|[ ;])(?:width|flex-basis): ([\d.]+)px/.exec(element.styles)?.[1];
  return own === undefined ? element.children.reduce((sum, child) => sum + widthOf(child), 0) || 50 : Number(own);
}

function leftOf(element: FakeElement): number {
  const { parent } = element;
  if (parent === undefined) {
    return 0;
  }
  const before = parent.children.slice(0, parent.children.indexOf(element)).reduce((sum, child) => sum + widthOf(child), 0);
  return leftOf(parent) - parent.offset + before;
}

const all: FakeElement[] = [];
/** Have Lynx lay the page out, and the page do what it does then. */
async function layOut(): Promise<void> {
  flushPage();
  for (const element of all) {
    element.listeners.layoutchange?.forEach((heard) => heard({ detail: { width: widthOf(element), height: 100 } }));
  }
  await rest(5);
}

const rest = (time: number) => new Promise((resolve) => { setTimeout(resolve, time); });

let page: Node;
let asked: { readonly offset: number; readonly smooth: boolean }[] = [];
beforeEach(() => {
  seen = 400;
  asked = [];
  all.length = 0;
  stubGlobal('SystemInfo', { platform: 'Android' });
  stubGlobal('innerWidth', 500);
  for (const [name, tag] of Object.entries({ __CreateView: 'view', __CreateText: 'text', __CreateScrollView: 'scroll-view', __CreateRawText: 'raw-text', __CreateImage: 'image', __CreateElement: 'other' })) {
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
  stubGlobal('__NextElement', (child: FakeElement) => { const all = child.parent!.children; return all[all.indexOf(child) + 1]; });
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__AddEventListener', (element: FakeElement, event: string, heard: (event: unknown) => void) => { (element.listeners[event] ??= []).push(heard); });
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => { parent.children.push(child); child.parent = parent; });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    parent.children.splice(parent.children.indexOf(before), 0, child);
    child.parent = parent;
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => { parent.children.splice(parent.children.indexOf(child), 1); });
  stubGlobal('__InvokeUIMethod', (element: FakeElement, method: string, parameters: { readonly offset: number; readonly smooth: boolean }, answer: (result: unknown) => void) => {
    if (method === 'scrollTo') {
      asked.push({ ...parameters });
      scroll(element, parameters.offset);
    } else {
      answer({ code: 0, data: { left: leftOf(element), top: 0, width: widthOf(element), height: 100 } });
    }
  });
  page = NativeNode.page(make('page') as never);
  flushPage();
  pageMounted();
});
afterEach(async () => {
  page.replaceChildren();
  flushPage();
  await rest(5);
  pageMounted(false);
  setStyleNotes(undefined);
  unstubAllGlobals();
});

/** Lynx moves what is in the box, and tells of it. */
function scroll(element: FakeElement, to: number): void {
  element.offset = Math.max(0, Math.min(to, widthOf(element.children[0]!) - seen));
  element.listeners.scroll?.forEach((heard) => heard({ detail: { scrollLeft: element.offset } }));
}

function styled(css: string): void {
  const [plain = ''] = plainCss([css]);
  const context = cssContext([plain]);
  toLynxCss(plain, context);
  setStyleNotes(context.notes);
}

function box(className: string, parent: Node = page, style = ''): Node {
  const node = NativeNode.element('div', 1);
  node.className = className;
  if (style !== '') {
    node.setAttribute('style', style);
  }
  parent.appendChild(node);
  return node;
}

describe('a size of so many percent in a box that scrolls across', () => {
  it('is that part of what is seen of the box, and follows it', async () => {
    styled('.row { display: flex; overflow-x: auto } .photo { flex: 0 0 80% } .half { flex: 0 0 calc(50% - 8px) }');
    const row = box('row');
    const [photo, half] = [box('photo', row), box('half', row)];
    await layOut();
    expect(lynx(photo).styles).toContain('flex-basis: 320px');
    expect(lynx(half).styles).toContain('flex-basis: 192px');

    seen = 200;
    await layOut();
    expect(lynx(photo).styles).toContain('flex-basis: 160px');
    expect(lynx(half).styles).toContain('flex-basis: 92px');
  });

  it('may be in its own style, or in a variable', async () => {
    styled('.row { display: flex; overflow-x: auto; --size: 50% } .photo { flex: none; width: var(--size) }');
    const row = box('row');
    const [byRule, own] = [box('photo', row), box('', row, 'width: 25%; color: hsl(20 50% 50%)')];
    await layOut();
    expect(lynx(byRule).styles).toContain('width: 200px');
    expect(lynx(own).styles).toContain('width: 100px; color: hsl(20 50% 50%)');

    own.setAttribute('style', 'width: 75%');
    expect(lynx(own).styles).toContain('width: 300px');
  });

  it('counts through a row of its own, and for the columns of a grid', async () => {
    styled('.box { overflow-x: auto } .track { display: flex } .photo { min-width: 100% } .grid { display: grid; grid-auto-flow: column; grid-auto-columns: 50%; overflow-x: auto }');
    const photo = box('photo', box('track', box('box')));
    const grid = box('grid');
    box('', grid);
    await layOut();
    expect(lynx(photo).styles).toContain('min-width: 400px');
    expect(lynx(grid).children[0]!.styles).toContain('grid-auto-columns: 200px');
  });

  it('is as it is written anywhere else, and once the box scrolls no more', async () => {
    styled('.row { display: flex } .row.on { overflow-x: auto } .photo { width: 80% }');
    const row = box('row on');
    const [inRow, elsewhere] = [box('photo', row), box('photo')];
    await layOut();
    expect(lynx(inRow).styles).toContain('width: 320px');
    expect(lynx(elsewhere).styles).not.toContain('px');

    row.className = 'row';
    await layOut();
    expect(lynx(inRow).styles).not.toContain('px');
  });
});

describe('scroll-snap-type', () => {
  const CSS = '.row { display: flex; overflow-x: auto; scroll-snap-type: x mandatory } .page { flex: 0 0 100%; scroll-snap-align: start }';

  async function pages(css = CSS): Promise<{ readonly row: Node; readonly pages: Node[] }> {
    styled(css);
    const row = box('row');
    const pages = [1, 2, 3, 4].map(() => box('page', row));
    await layOut();
    return { row, pages };
  }
  const touch = (row: Node, type: string) => lynx(row).listeners[type]!.forEach((heard) => heard({ type }));
  /** A finger drags the box to each of these places, and lets go. */
  async function drag(row: Node, ...places: readonly number[]): Promise<void> {
    touch(row, 'touchstart');
    for (const place of places) {
      scroll(lynx(row), place);
      await rest(16);
    }
    touch(row, 'touchend');
    await rest(5);
  }

  it('goes to the nearest place as the finger lets go, and to the next for a flick', async () => {
    const { row } = await pages();
    touch(row, 'touchstart');
    scroll(lynx(row), 100);
    scroll(lynx(row), 260);
    // It holds still for a while.
    await rest(130);
    expect(asked).toEqual([]);
    touch(row, 'touchend');
    await rest(5);
    expect(asked).toEqual([{ offset: 400, smooth: true }]);

    // Short, and fast.
    await drag(row, 410, 430);
    expect(asked.at(-1)).toEqual({ offset: 800, smooth: true });
    await drag(row, 790, 770);
    expect(asked.at(-1)).toEqual({ offset: 400, smooth: true });
  });

  it('rests at a place after a wheel, and where the app sends it', async () => {
    const { row } = await pages();
    scroll(lynx(row), 330);
    await rest(200);
    expect(asked).toEqual([{ offset: 400, smooth: true }]);

    row.scrollTo({ left: 700 });
    await rest(200);
    expect(asked.slice(1)).toEqual([{ offset: 800, smooth: false }]);
  });

  it('lets a scroll on its way come to its end when the device hangs for a moment', async () => {
    const { row } = await pages();
    let calls: (() => void)[] = [];
    stubGlobal('requestAnimationFrame', (call: () => void) => calls.push(call));
    const frame = async (move?: number) => {
      if (move !== undefined) {
        scroll(lynx(row), move);
      }
      const now = calls;
      calls = [];
      now.forEach((call) => call());
      await rest(5);
    };

    // From the third page to the first, by way of the second.
    await frame(800);
    await frame(460);
    // Nothing is drawn meanwhile, so it only looks as if it stood still.
    await rest(200);
    await frame(300);
    await frame(0);
    expect(asked).toEqual([]);

    // Once it does stand still, it still goes to its place.
    await frame(60);
    await rest(200);
    await frame();
    await frame();
    expect(asked).toEqual([{ offset: 0, smooth: true }]);

    // Standing at its place it is left alone.
    await rest(200);
    await frame();
    await frame();
    expect(asked).toHaveLength(1);
    expect(calls).toEqual([]);
    // What the page does as it is taken away needs frames that come by themselves.
    stubGlobal('requestAnimationFrame', undefined);
  });

  it('leaves a box alone on its way to where the app sent it, also when frames go on meanwhile', async () => {
    const { row } = await pages();
    row.scrollTo({ left: 800 });
    await rest(200);
    // Lynx glides there by itself, and tells of each step.
    const invoke = (globalThis as Record<string, unknown>).__InvokeUIMethod as (...args: unknown[]) => void;
    const sent: number[] = [];
    stubGlobal('__InvokeUIMethod', (element: FakeElement, method: string, parameters: { offset: number }, answer: unknown) => {
      if (method === 'scrollTo') {
        sent.push(parameters.offset);
      } else {
        invoke(element, method, parameters, answer);
      }
    });

    row.scrollTo({ left: 0, behavior: 'smooth' });
    await rest(5);
    scroll(lynx(row), 700);
    // Near the second page, which it only passes.
    scroll(lynx(row), 400);
    scroll(lynx(row), 370);
    await rest(400);
    expect(sent).toEqual([0]);
    scroll(lynx(row), 0);
    await rest(200);
    expect(sent).toEqual([0]);

    // One that Lynx really cuts short is sent on, and not to the nearest page.
    row.scrollTo({ left: 1200, behavior: 'smooth' });
    await rest(5);
    scroll(lynx(row), 370);
    await rest(900);
    expect(sent).toEqual([0, 1200, 1200]);
    scroll(lynx(row), 1200);
    await rest(200);
    expect(sent).toHaveLength(3);
  });

  it('goes back each time a wheel moves it a little, and not only the first', async () => {
    const { row } = await pages();
    // A wheel moves it by the same step each time.
    for (const nudge of [60, 60, 40]) {
      scroll(lynx(row), nudge);
      await rest(300);
      expect(lynx(row).offset).toBe(0);
    }
    expect(asked).toHaveLength(3);
  });

  it('does not ask over and over for a place that Lynx cannot get to', async () => {
    const { row } = await pages();
    const invoke = (globalThis as Record<string, unknown>).__InvokeUIMethod as (...args: unknown[]) => void;
    stubGlobal('__InvokeUIMethod', (element: FakeElement, method: string, parameters: { offset: number; smooth: boolean }, answer: unknown) => {
      invoke(element, method, method === 'scrollTo' ? { ...parameters, offset: parameters.offset - 3 } : parameters, answer);
    });
    scroll(lynx(row), 330);
    await rest(600);
    expect(lynx(row).offset).toBe(397);
    expect(asked).toHaveLength(2);
  });

  it('stays at what it rests at as it gets another size', async () => {
    const { row } = await pages();
    row.scrollTo({ left: 800 });
    await rest(200);
    seen = 300;
    await layOut();
    await layOut();
    await rest(5);
    expect(asked.at(-1)).toEqual({ offset: 600, smooth: false });
  });

  it('stays at what it rests at as something comes in front of it, and leaves', async () => {
    const { row, pages: [first] } = await pages();
    row.scrollTo({ left: 400 });
    await rest(200);
    const added = NativeNode.element('div', 1);
    added.className = 'page';
    row.insertBefore(added, first!);
    await layOut();
    await rest(5);
    expect(asked.slice(1)).toEqual([{ offset: 800, smooth: false }]);

    // It is on its way elsewhere: what it rested at is no more.
    scroll(lynx(row), 1100);
    added.remove();
    await layOut();
    expect(asked).toHaveLength(2);
    await rest(200);
    expect(asked.at(-1)).toEqual({ offset: 1200, smooth: true });
  });

  it('hears no more of the finger once the style is gone', async () => {
    const { row } = await pages(`${CSS} .row.free { scroll-snap-type: none }`);
    expect(row.snapping).toBeDefined();
    row.className = 'row free';
    flushPage();
    expect(row.snapping).toBeUndefined();
  });

  it('chooses among the places', () => {
    const places = [0, 100, 200, 300].map((at) => ({ at, isStop: at === 100 }));
    expect(restPlace(places, 140, 0, 'mandatory', 100)).toBe(100);
    expect(restPlace(places, 190, 1, 'mandatory', 100)).toBe(300);
    // One it may not pass at once.
    expect(restPlace(places, 20, 1, 'mandatory', 100)).toBe(100);
    expect(restPlace(places, 140, 0, 'proximity', 100)).toBeUndefined();
    expect(restPlace(places, 120, 0, 'proximity', 100)).toBe(100);
    expect(restPlace([], 120, 0, 'mandatory', 100)).toBeUndefined();
  });
});

it('reads the styles of boxes that scroll', () => {
  expect([sizeIn('flex', '0 0 80%'), sizeIn('flex', 'none'), sizeIn('flex', '1'), sizeIn('inline-size', '50%'), sizeIn('color', 'red')]).toEqual([
    ['flex-basis', '80%'], ['flex-basis', 'auto'], ['flex-basis', '0px'], ['width', '50%'], undefined,
  ]);
  expect(partsAsPixels('calc(12.5% - 8px)', 300)).toBe('calc(37.5px - 8px)');
  expect(withPartsAsPixels('width: 50%; height: 50%; border-radius: 50%', 300, 'x')).toBe('width: 150px; height: 50%; border-radius: 50%');
  expect(restRoomIn('scroll-padding', '1px 2px')).toEqual({ 'padding-top': '1px', 'padding-right': '2px', 'padding-bottom': '1px', 'padding-left': '2px' });
  expect([snapsAs('x mandatory', 'x'), snapsAs('both', 'y'), snapsAs('y mandatory', 'x'), snapsAs('none', 'x')]).toEqual(['mandatory', 'proximity', undefined, undefined]);
  expect([alignedAs('center', 'x'), alignedAs('start end', 'x'), alignedAs('none', 'y')]).toEqual(['center', 'end', undefined]);
});
