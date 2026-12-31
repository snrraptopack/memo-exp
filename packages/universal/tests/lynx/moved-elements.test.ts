/**
 * What goes from one place on the page to another is drawn there (`lynx/tree/moved-elements.ts`). The stand-in for Lynx
 * takes over the changes as Lynx 4.3 does (`Element::PrepareAndGenerateChildrenActions`): from the top of the page to its
 * end, and into a box that was empty the last time only what no other box still has.
 */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { cssContext, toLynxCss } from '../../src/css/lynx-css';

interface FakeElement {
  readonly tag: string;
  readonly children: FakeElement[];
  parent?: FakeElement | undefined;
  text?: string;
  /** What is drawn in it, in no order, and which of the boxes draws it. */
  readonly drawn: Set<FakeElement>;
  drawnIn?: FakeElement | undefined;
  /** What was put in and taken out since the last flush, for a box that had something in it then. */
  readonly changes: (() => void)[];
  hadChildren: boolean;
}

const fakeElement = (tag: string): FakeElement => ({ tag, children: [], drawn: new Set(), changes: [], hadChildren: false });

let page: FakeElement;
let flushes = 0;

function letGo(parent: FakeElement, child: FakeElement): void {
  if (child.drawnIn === parent) {
    parent.drawn.delete(child);
    child.drawnIn = undefined;
  }
}

function take(parent: FakeElement, child: FakeElement): void {
  child.drawnIn?.drawn.delete(child);
  parent.drawn.add(child);
  child.drawnIn = parent;
}

function takeOver(element: FakeElement): void {
  if (element.hadChildren) {
    element.changes.forEach((change) => change());
  } else {
    element.children.filter(({ drawnIn }) => drawnIn === undefined).forEach((child) => take(element, child));
  }
  element.changes.length = 0;
  element.hadChildren = element.children.length > 0;
  element.children.forEach(takeOver);
}

function insert(parent: FakeElement, child: FakeElement, before?: FakeElement): void {
  expect(child.parent).toBeUndefined();
  parent.children.splice(before === undefined ? parent.children.length : parent.children.indexOf(before), 0, child);
  child.parent = parent;
  parent.changes.push(() => take(parent, child));
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({
  flushElementTree() {
    flushes += 1;
    takeOver(page);
  },
  isDestroyed: () => false,
}));

const { flushPage } = await import('../../lynx/tree/flush');
const { NativeNode, nativeText } = await import('../../lynx/tree/native-tree');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');

type Node = InstanceType<typeof NativeNode>;

let app: Node;

beforeEach(() => {
  stubGlobal('SystemInfo', { platform: 'Android' });
  for (const [name, tag] of Object.entries({ __CreateView: 'view', __CreateText: 'text', __CreateScrollView: 'scroll-view', __CreateImage: 'image' })) {
    stubGlobal(name, () => fakeElement(tag));
  }
  stubGlobal('__CreateElement', fakeElement);
  stubGlobal('__CreateRawText', (text: string) => Object.assign(fakeElement('raw-text'), { text }));
  for (const name of ['__GetElementUniqueID', '__SetInlineStyles', '__AddInlineStyle', '__SetID', '__SetClasses', '__SetAttribute', '__AddEventListener', '__RemoveEventListener', '__InvokeUIMethod']) {
    stubGlobal(name, () => 1);
  }
  stubGlobal('__GetParent', (child: FakeElement) => child.parent);
  stubGlobal('__NextElement', (child: FakeElement) => child.parent!.children[child.parent!.children.indexOf(child) + 1]);
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => insert(parent, child));
  stubGlobal('__InsertElementBefore', insert);
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => {
    parent.children.splice(parent.children.indexOf(child), 1);
    child.parent = undefined;
    parent.changes.push(() => letGo(parent, child));
  });
  page = fakeElement('page');
  app = NativeNode.element('div', 0);
  NativeNode.page(page as never).appendChild(app);
});

afterEach(() => {
  app.remove();
  flushPage();
  setStyleNotes(undefined);
  unstubAllGlobals();
});

function box(parent: Node | undefined, ...words: string[]): Node {
  const node = NativeNode.element('div', 0);
  words.forEach((one) => row(node, one));
  parent?.appendChild(node);
  return node;
}

function row(parent: Node, words: string, tag = 'p'): Node {
  const node = NativeNode.element(tag, 0);
  node.appendChild(nativeText(words));
  parent.appendChild(node);
  return node;
}

/** The words that Lynx draws, in the order of the page. */
function drawn(element: FakeElement = page): string[] {
  return element.children.filter((child) => child.drawnIn === element).flatMap((child) => (child.text !== undefined ? [child.text] : drawn(child)));
}

/** The words after a flush, and how many flushes Lynx was asked for. */
function shown(): string {
  flushes = 0;
  flushPage();
  return `${drawn().join(' ')}, ${flushes}`;
}

it('draws the rows of a box that comes to scroll, and of one that stops', async () => {
  const css = '.list { overflow-y: auto }';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const list = box(app, 'one', 'two');
  row(app, 'after');
  expect(shown()).toBe('one two after, 1');
  for (const name of ['list', '', 'list']) {
    list.className = name;
    // The second flush takes out the element that was there before.
    expect(shown()).toBe('one two after, 2');
  }
  list.setAttribute('style', 'overflow-x: auto');
  expect(shown()).toBe('one two after, 2');
});

it('draws what goes up the page into a box that is new, or was empty', () => {
  const empty = box(app);
  const list = box(app, 'one', 'two', 'three');
  const [one, two, three] = list.childNodes as [Node, Node, Node];
  shown();

  empty.append(two, three);
  expect(shown()).toBe('two three one, 2');

  const made = box(undefined);
  made.appendChild(one);
  made.appendChild(three);
  app.insertBefore(made, empty);
  expect(shown()).toBe('one three two, 2');
});

it('draws what comes out of a box that leaves the page', () => {
  row(app, 'before');
  const old = box(app, 'one', 'two');
  const kept = [...old.childNodes];
  shown();
  const made = box(undefined);
  made.append(...kept);
  old.replaceWith(made);
  // The old box is on the page for one flush more, hidden, and then leaves in two steps.
  const count = page.children.length;
  expect(shown()).toBe('before one two, 3');
  expect(page.children).toHaveLength(count);
});

// The old page of a transition stays under the new one, so its box stands before the region that it left.
it('draws a page that left in a box that Lynx comes to first, and in one that it comes to last', () => {
  const region = box(app, 'old');
  const old = region.childNodes[0]!;
  shown();
  const boxFor = (isBefore: boolean): FakeElement => {
    const place = fakeElement('view');
    old.showApart(place as never, isBefore);
    insert(app.outerElement as never, place, isBefore ? region.outerElement as never : undefined);
    return place;
  };
  region.removeChild(old);
  row(region, 'new');
  const under = boxFor(true);
  expect(shown()).toBe('old new, 2');

  old.hideApart(under as never);
  __RemoveElement(app.outerElement!, under as never);
  region.replaceChildren(old);
  expect(shown()).toBe('old, 1');

  region.removeChild(old);
  row(region, 'new');
  const over = boxFor(false);
  expect(shown()).toBe('new old, 1');
  __RemoveElement(app.outerElement!, over as never);
});

it('draws what is taken over later from a box that left the page, or was taken out of it before that', () => {
  row(app, 'before');
  const [left, emptied] = [box(app, 'one', 'two'), box(app, 'three')];
  const [one, two] = left.childNodes as [Node, Node];
  const three = emptied.childNodes[0]!;
  shown();
  three.remove();
  emptied.remove();
  left.remove();
  expect(shown()).toBe('before, 1');
  const count = page.children.length;

  const made = box(app);
  made.append(two, three);
  expect(shown()).toBe('before two three, 3');
  // And what is still in it comes back with it.
  app.appendChild(left);
  expect(shown()).toBe('before two three one, 1');
  made.appendChild(one);
  expect(shown()).toBe('before two three one, 2');
  expect(page.children).toHaveLength(count);
});

it('draws a button that goes up, which has a row around it', () => {
  const [above, below] = [box(app, 'above'), box(app, 'below')];
  const button = row(below, 'press', 'button');
  shown();
  above.appendChild(button);
  // The row it had below has left the page.
  expect(shown()).toBe('above press below, 3');
});

it('needs no second flush for what stays in its box', () => {
  const list = box(app, 'one', 'two', 'three');
  shown();
  list.insertBefore(list.childNodes[2]!, list.childNodes[0]!);
  expect(shown()).toBe('three one two, 1');
  list.childNodes[1]!.remove();
  row(list, 'four');
  expect(shown()).toBe('three two four, 1');
});
