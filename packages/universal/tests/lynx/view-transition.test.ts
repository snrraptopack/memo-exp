/** How one page gives way to the next where an app has a `<Transition>` (`lynx/pages/view-transition.ts`). */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { cssContext, toLynxCss } from '../../src/css/lynx-css';

interface FakeElement {
  readonly id: number;
  readonly children: FakeElement[];
  readonly heard: Map<string, Set<(event: object) => void>>;
  parent?: FakeElement;
  classes: string;
  styles: string;
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false, onMessage: () => () => {}, sendMessage() {} }));

let nextId = 1;
const make = (): FakeElement => ({ id: nextId++, children: [], heard: new Map(), classes: '', styles: '' });

function takeOut(child: FakeElement): void {
  child.parent?.children.splice(child.parent.children.indexOf(child), 1);
  delete child.parent;
}

function stubLynx(): void {
  stubGlobal('SystemInfo', { platform: 'windows' });
  stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  for (const name of ['__CreateView', '__CreateText', '__CreateScrollView', '__CreateRawText', '__CreateImage', '__CreateElement']) {
    stubGlobal(name, make);
  }
  for (const name of ['__SetID', '__SetAttribute', '__AddInlineStyle', '__ElementAnimate']) {
    stubGlobal(name, () => undefined);
  }
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__SetClasses', (element: FakeElement, classes: string) => { element.classes = classes; });
  stubGlobal('__GetElementUniqueID', (element: FakeElement) => element.id);
  stubGlobal('__GetParent', (child: FakeElement) => child.parent);
  stubGlobal('__NextElement', (child: FakeElement) => child.parent!.children[child.parent!.children.indexOf(child) + 1]);
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => { takeOut(child); parent.children.push(child); child.parent = parent; });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    takeOut(child);
    parent.children.splice(parent.children.indexOf(before), 0, child);
    child.parent = parent;
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => {
    expect(child.parent).toBe(parent);
    takeOut(child);
  });
  stubGlobal('__AddEventListener', (element: FakeElement, name: string, listener: (event: object) => void) => {
    element.heard.set(name, (element.heard.get(name) ?? new Set()).add(listener));
  });
  stubGlobal('__RemoveEventListener', (element: FakeElement, name: string, listener: (event: object) => void) => { element.heard.get(name)?.delete(listener); });
  stubGlobal('__InvokeUIMethod', (_element: object, _method: string, _wanted: object, answer: (result: object) => void) => answer({ code: 0, data: { left: 0, top: 0, width: 400, height: 800 } }));
  stubGlobal('__GetComputedStyleByKey', () => '');
}

const { NativeNode } = await import('../../lynx/tree/native-tree');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');
const { afterFlush, flushPage } = await import('../../lynx/tree/flush');
const { setWindowSize } = await import('../../lynx/window/device');
const { webMicrotasks } = await import('../../lynx/web-platform/microtasks');
const { asPageChange, endPageTransition, startViewTransition } = await import('../../lynx/pages/view-transition');
type Node = InstanceType<typeof NativeNode>;

const CSS = `
  .ground { background: white; }
  :root:active-view-transition-type(back)::view-transition-old(.push) { z-index: 1; animation-name: out; }
`;

const wait = (time = 0) => new Promise((resolve) => setTimeout(resolve, time));
const drawn = (node: Node) => node.outerElement as unknown as FakeElement;
const holds = (element: FakeElement, sought: FakeElement): boolean => element === sought || element.children.some((child) => holds(child, sought));

/** A bar beside a region with a page in it, and how to go to another. */
function app() {
  const put = (tag: string, className: string, parent: Node) => {
    const node = NativeNode.element(tag, 0);
    node.className = className;
    parent.appendChild(node);
    return node;
  };
  const ground = put('div', 'ground', NativeNode.page(make() as never));
  const region = put('div', 'pages', ground);
  const bar = put('nav', 'bar', ground);
  let page = put('main', 'first', region);
  flushPage();
  const go = (className: string, look: string, type: string) => {
    region.style.setProperty('view-transition-name', 'page');
    region.style.setProperty('view-transition-class', look);
    const before = page;
    const transition = asPageChange(() => startViewTransition({
      types: [type],
      update() {
        before.remove();
        page = put('main', className, region);
      },
    }));
    return { before, transition };
  };
  return { region, bar, go, boxes: () => drawn(ground).children };
}

/** Lynx plays what the classes of these give, and is done with it. */
function play(elements: readonly FakeElement[], name: 'animationstart' | 'animationend'): void {
  elements.forEach((element) => element.heard.get(name)?.forEach((listener) => listener({ target: { uid: element.id } })));
}

beforeEach(() => {
  stubLynx();
  setWindowSize({ width: 400, height: 800 });
  const context = cssContext([CSS]);
  toLynxCss(CSS, context);
  setStyleNotes(context.notes);
});

afterEach(async () => {
  endPageTransition();
  await wait();
  setStyleNotes(undefined);
  unstubAllGlobals();
});

it('shows the old page in a box of its own until both have moved, and is then as if it had left at once', async () => {
  const { region, bar, go, boxes } = app();
  const { before, transition } = go('second', 'slide', 'forward');
  const old = drawn(before);
  await transition.ready;

  const [box, shown, last] = boxes();
  expect(boxes()).toHaveLength(3);
  expect(shown).toBe(drawn(region));
  expect(last).toBe(drawn(bar));
  expect(box!.classes).toBe('aw-vt-old aw-vt-group aw-vt-g-page aw-vt-n-page aw-vt-c-slide aw-vt-t-forward');
  expect(shown!.classes).toEndWith('aw-vt-new aw-vt-group aw-vt-g-page aw-vt-n-page aw-vt-c-slide aw-vt-t-forward');
  // It takes no room, and nothing of it can be pressed.
  expect(box!.styles).toContain('position: absolute');
  expect(box!.styles).toContain('pointer-events: none');
  expect(holds(box!, old)).toBe(true);
  // For the app it has left.
  expect(before.isConnected).toBe(false);
  expect(region.children.map(({ className }) => className)).toEqual(['second']);

  play([box!, shown!], 'animationstart');
  play([box!], 'animationend');
  await wait();
  expect(boxes()).toHaveLength(3);
  play([shown!], 'animationend');
  await transition.finished;
  flushPage();
  expect(boxes()).toEqual([drawn(region), drawn(bar)]);
  expect(drawn(region).classes).not.toContain('aw-vt');
  expect(old.parent).toBeUndefined();
});

it('puts a ground under a page that comes over the other, and the old page over it on the way back', async () => {
  const { region, bar, go, boxes } = app();
  await go('second', 'push', 'forward').transition.ready;
  // The old page, the ground that hides it, and the new page.
  const [old, ground, shown] = boxes();
  expect(boxes()).toHaveLength(4);
  expect(old!.classes).toStartWith('aw-vt-old');
  expect(ground!.classes).toStartWith('aw-vt-new');
  expect(ground!.children[0]!.classes).toContain('ground');
  expect(shown).toBe(drawn(region));

  endPageTransition();
  flushPage();
  await go('first', 'push', 'back').transition.ready;
  const back = boxes();
  expect(back.map((element) => element === drawn(region) ? 'region' : element === drawn(bar) ? 'bar' : element.classes.split(' ')[0]!)).toEqual(['aw-vt-new', 'region', 'aw-vt-old', 'bar']);
});

it('ends one that is under way as the next begins, and leaves nothing of either', async () => {
  const { region, bar, go, boxes } = app();
  const first = go('second', 'slide', 'forward');
  await first.transition.ready;
  const second = go('third', 'slide', 'forward');
  await first.transition.finished;
  await second.transition.ready;
  expect(boxes()).toHaveLength(3);
  expect(boxes().filter(({ classes }) => classes.startsWith('aw-vt-old'))).toHaveLength(1);
  second.transition.skipTransition();
  await second.transition.finished;
  flushPage();
  expect(boxes()).toEqual([drawn(region), drawn(bar)]);
  expect(region.children.map(({ className }) => className)).toEqual(['third']);
});

it('draws the new page with what its effects did, and not before', async () => {
  const { region } = app();
  region.style.setProperty('view-transition-name', 'page');
  const { queueMicrotask } = webMicrotasks(() => undefined);
  const order: string[] = [];
  const transition = asPageChange(() => startViewTransition(() => {
    afterFlush(() => order.push('drawn'));
    // The content of a `<Suspense>` comes on in one, and its effects run in the next.
    queueMicrotask(() => queueMicrotask(() => order.push('effect')));
  }));
  await transition.ready;
  expect(order).toEqual(['effect', 'drawn']);
});

it('shows the new page without motion where nothing gives it one', async () => {
  const { region, bar, go, boxes } = app();
  const { transition } = go('second', 'none', 'forward');
  await transition.finished;
  flushPage();
  expect(boxes()).toEqual([drawn(region), drawn(bar)]);
});

it('says so where the page itself could not be built', async () => {
  const { region, boxes } = app();
  region.style.setProperty('view-transition-name', 'page');
  const transition = asPageChange(() => startViewTransition(() => { throw new Error('no such page'); }));
  await expect(transition.updateCallbackDone).rejects.toThrow('no such page');
  await transition.finished;
  expect(boxes()).toHaveLength(2);
});
