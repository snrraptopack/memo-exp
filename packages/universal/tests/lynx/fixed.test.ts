/** What is `position: fixed` and has a `z-index` goes back to the window after a box around it was a layer (`lynx/layout/fixed.ts`). */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { cssContext, toLynxCss } from '../../src/css/lynx-css';

interface FakeElement {
  readonly children: FakeElement[];
  styles: string;
}

const fakeElement = (): FakeElement => ({ children: [], styles: '' });

/** What each flush showed of the elements a test looks at: whether their `z-index` was taken away. */
let shown: boolean[][] = [];
let watched: FakeElement[] = [];

mock.module('@lynx-js/lynx-runtime/mts', () => ({
  flushElementTree() {
    shown.push(watched.map(({ styles }) => styles.endsWith('z-index: 0 !important;')));
  },
  isDestroyed: () => false,
}));

const { flushPage } = await import('../../lynx/tree/flush');
const { hangAgainSoon, LAYER_LINGERS } = await import('../../lynx/layout/fixed');
const { NativeNode } = await import('../../lynx/tree/native-tree');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');

beforeEach(() => {
  shown = [];
  watched = [];
  stubGlobal('SystemInfo', { platform: 'Android' });
  for (const name of ['__CreateView', '__CreateText', '__CreateElement', '__CreateScrollView', '__CreateImage']) {
    stubGlobal(name, fakeElement);
  }
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => { parent.children.push(child); });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    parent.children.splice(parent.children.indexOf(before), 0, child);
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => { parent.children.splice(parent.children.indexOf(child), 1); });
  stubGlobal('__GetElementUniqueID', () => 1);
  for (const name of ['__SetID', '__AddInlineStyle', '__SetClasses', '__SetAttribute', '__GetParent', '__AddEventListener', '__RemoveEventListener', '__InvokeUIMethod', '__ElementAnimate']) {
    stubGlobal(name, () => {});
  }

  const css = '.add{position:fixed;z-index:5}.plain{position:fixed}.high{position:relative;z-index:5}.box.faded{opacity:.5}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
});

afterEach(() => {
  setStyleNotes(undefined);
  unstubAllGlobals();
});

type Node = InstanceType<typeof NativeNode>;

function put(parent: Node, className: string, style = ''): Node {
  const node = NativeNode.element('div', 0);
  node.className = className;
  if (style !== '') {
    node.setAttribute('style', style);
  }
  parent.appendChild(node);
  return node;
}

/** A page with a box on it, and what is in that. */
function pageWith(...inside: [className: string, style?: string][]) {
  const page = NativeNode.page(fakeElement() as never);
  const box = put(page, 'box');
  const nodes = inside.map(([className, style]) => put(box, className, style));
  flushPage();
  watched = nodes.map((node) => node.element as never);
  shown = [];
  return { page, box, nodes };
}

const wait = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

it('has no `z-index` for one flush and its own with the next, once what moved the box is over', () => {
  const { box } = pageWith(['add'], ['add', 'color: red'], ['', 'position: fixed; z-index: 3']);
  hangAgainSoon(box);
  // Never in the middle of an update.
  expect(shown).toEqual([]);
  flushPage();
  expect(shown).toEqual([[false, false, false], [true, true, true], [false, false, false]]);
});

it('leaves all else alone: what scrolls, what has no `z-index`, and what stands elsewhere', () => {
  const { page, box, nodes } = pageWith(['high'], ['plain'], ['', 'z-index: 3']);
  const elsewhere = put(page, 'add');
  flushPage();
  watched = [...nodes, elsewhere].map((node) => node.element as never);
  shown = [];
  hangAgainSoon(box);
  flushPage();
  expect(shown).toEqual([[false, false, false, false]]);
});

it('does so as a class makes the box a layer, and once more after the time that takes', async () => {
  const { box } = pageWith(['add']);
  box.className = 'box faded';
  flushPage();
  expect(shown).toEqual([[false], [true], [false]]);
  shown = [];
  await wait(LAYER_LINGERS + 50);
  expect(shown).toEqual([[true], [false]]);
});

it('forgets one that is fixed no more or has left the page, and knows one that is back', () => {
  const { box, nodes: [add, other] } = pageWith(['add'], ['', 'position: fixed; z-index: 3']);
  other!.setAttribute('style', 'z-index: 3');
  add!.remove();
  flushPage();
  shown = [];
  hangAgainSoon(box);
  flushPage();
  expect(shown).toEqual([[false, false]]);

  box.appendChild(add!);
  flushPage();
  shown = [];
  hangAgainSoon(box);
  flushPage();
  expect(shown).toEqual([[false, false], [true, false], [false, false]]);
});

it('does so after an animation of the box that the app plays', async () => {
  const { box } = pageWith(['add']);
  box.animate({ opacity: [0, 1] }, 20);
  await wait(80);
  expect(shown).toContainEqual([true]);
  expect(shown.at(-1)).toEqual([false]);
  // It is looked at once more in a while, which would be in the middle of another file's tests.
  box.remove();
});
