/** Where a box stands that is taken out of the line (`lynx/layout/apart.ts`), by where Lynx has the others. */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { cssContext, toLynxCss } from '../../src/css/lynx-css.ts';

interface FakeElement {
  readonly tag: string;
  readonly children: FakeElement[];
  readonly told: Set<(event: unknown) => void>;
  styles: string;
  classes: string;
  /** What Lynx says of its styles. */
  computed: Record<string, string>;
  place: { left: number; top: number; width: number; height: number };
}

const NOWHERE = { left: 0, top: 0, width: 0, height: 0 };
const parents = new Map<FakeElement, FakeElement>();
const fakeElement = (tag: string): FakeElement => ({ tag, children: [], told: new Set(), styles: '', classes: '', computed: {}, place: NOWHERE });

/** What Lynx does in the middle of a flush: it lays the page out. */
let layOut: () => void = () => {};
mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree: () => layOut(), isDestroyed: () => false }));

const { flushPage } = await import('../../lynx/tree/flush');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');
const { NativeNode, nativeRuntimeDocument } = await import('../../lynx/tree/native-tree');
const { checkMediaLists } = await import('../../lynx/window/match-media');
type Node = InstanceType<typeof NativeNode>;

beforeEach(() => {
  layOut = () => {};
  stubGlobal('SystemInfo', { platform: 'Linux' });
  stubGlobal('innerWidth', 400);
  stubGlobal('innerHeight', 800);
  for (const [name, tag] of Object.entries({ __CreateView: 'view', __CreateText: 'text', __CreateScrollView: 'scroll-view', __CreateRawText: 'raw-text' })) {
    stubGlobal(name, () => fakeElement(tag));
  }
  for (const name of ['__SetID', '__SetAttribute', '__AddInlineStyle', '__GetElementUniqueID']) {
    stubGlobal(name, () => 0);
  }
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__SetClasses', (element: FakeElement, classes: string) => { element.classes = classes; });
  stubGlobal('__GetParent', (child: FakeElement) => parents.get(child));
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => { parent.children.push(child); parents.set(child, parent); });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    parent.children.splice(parent.children.indexOf(before), 0, child);
    parents.set(child, parent);
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => { parent.children.splice(parent.children.indexOf(child), 1); });
  stubGlobal('__AddEventListener', (element: FakeElement, name: string, heard: (event: unknown) => void) => { if (name === 'layoutchange') { element.told.add(heard); } });
  stubGlobal('__RemoveEventListener', (element: FakeElement, _name: string, heard: (event: unknown) => void) => { element.told.delete(heard); });
  stubGlobal('__GetComputedStyleByKey', (element: FakeElement, name: string) => element.computed[name] ?? '');
  stubGlobal('__InvokeUIMethod', (element: FakeElement, _method: string, _wanted: object, answered: (said: object) => void) => answered({ code: 0, data: element.place }));
});

const views: Node[] = [];
afterEach(() => {
  views.splice(0).forEach((view) => view.remove());
  flushPage();
  setStyleNotes(undefined);
  unstubAllGlobals();
});

function styled(css: string): Node {
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const page = NativeNode.page(fakeElement('page') as never);
  return html('main', '', page);
}

function html(tag: string, className: string, parent: Node, words = ''): Node {
  const node = NativeNode.element(tag, 0);
  node.className = className;
  if (words !== '') {
    node.appendChild(nativeRuntimeDocument.createTextNode(words) as never);
  }
  parent.appendChild(node);
  if (tag === 'main') {
    views.push(node);
  }
  return node;
}

const fake = (node: Node) => node.element as unknown as FakeElement;
const isMarker = ({ styles }: FakeElement) => styles.startsWith('width: 0px; height: 0px;');

function placed(node: Node, left: number, top: number, width: number, height: number): void {
  fake(node).place = { left, top, width, height };
}

/** What its Lynx element has of these, by its own style. */
function has(node: Node): string {
  return (fake(node).styles.match(/(?<![\w-])(?:top|right|bottom|left|width|height|max-width|transition): [^;]+/g) ?? []).join('; ').replaceAll(' !important', '');
}

it('has the place it works out count over a class with !important', () => {
  const main = styled('.menu{position:absolute;left:50%!important;top:0}');
  const menu = html('div', 'menu', main, 'menu');
  layOut = () => placed(main, 10, 0, 380, 200);
  flushPage();
  expect(fake(menu).styles).toMatch(/left: [\d.]+px !important/);
});

it('puts a box without a `top` where it would be in the line', () => {
  const main = styled('.box{position:relative}.menu{position:absolute;right:0}');
  const box = html('div', 'box', main);
  html('p', '', box, 'before');
  const menu = html('div', 'menu', box, 'menu');
  html('p', '', box, 'after');
  let down = 30;
  layOut = () => {
    placed(box, 10, 20, 200, 100);
    fake(box).children.filter(isMarker).forEach((marker) => { marker.place = { left: 16, top: 20 + down, width: 0, height: 0 }; });
  };
  flushPage();
  // The marker stands between the two, and the box itself comes last, over them. Its `right` stays as it is.
  expect(fake(box).children.map((child) => isMarker(child))).toEqual([false, true, false, false]);
  expect(fake(box).children.at(-1)).toBe(fake(menu));
  expect(has(menu)).toBe('top: 30px');

  // What is before it grows, and Lynx tells of where the marker is now.
  down = 50;
  const lay = layOut;
  layOut = () => {
    lay();
    fake(box).children.filter(isMarker).forEach(({ told }) => told.forEach((heard) => heard({ detail: {} })));
  };
  box.setAttribute('title', 'grown');
  flushPage();
  expect(has(menu)).toBe('top: 50px');

  // It stands by its own style now, and needs no marker.
  menu.setAttribute('style', 'bottom: 4px');
  flushPage();
  expect(fake(box).children.some(isMarker)).toBeFalse();
  expect(has(menu)).toBe('bottom: 4px');
});

it('has the marker in the line of words, behind them', () => {
  const main = styled('.box{position:relative}.note{position:absolute}.unseen{position:absolute;width:1px;height:1px}');
  const box = html('div', 'box', main, 'some words ');
  html('span', 'note', box, 'note');
  flushPage();
  const [line] = fake(box).children;
  expect(line!.tag).toBe('text');
  expect(line!.children.map((child) => child.tag)).toEqual(['raw-text', 'view']);
  expect(line!.children[1]!.styles).toContain('vertical-align: top');

  // Lynx says nothing of a marker that moves with the words.
  const [marker] = line!.children.slice(1);
  layOut = () => {
    placed(box, 0, 0, 200, 40);
    marker!.place = { ...NOWHERE, left: line!.children.length * 40 };
  };
  (box.childNodes[0] as unknown as { data: string }).data = 'other words';
  flushPage();
  expect(has(box.childNodes[1] as never)).toBe('left: 80px; top: 0px');

  // One that nobody sees costs nothing.
  const quiet = html('div', 'box', main, 'some words');
  html('span', 'unseen', quiet, 'read aloud');
  flushPage();
  expect(fake(quiet).children[0]!.children).toHaveLength(1);
});

it('counts from the nearest box around that has a `position`, and not from the one it is in', () => {
  const main = styled('.card{position:relative}.x{position:absolute;top:4px;right:10%}.under{position:absolute;top:100%;left:calc(50% + 1rem);width:50%}.all{position:absolute;inset:0}');
  const card = html('div', 'card', main);
  const head = html('div', 'head', card);
  const [x, under, all] = ['x', 'under', 'all'].map((name) => html('div', name, head, name)) as [Node, Node, Node];
  fake(card).computed = { 'border-top-width': '2px', 'border-right-width': '2px', 'border-bottom-width': '2px', 'border-left-width': '2px' };
  layOut = () => {
    placed(card, 0, 0, 204, 104);
    placed(head, 12, 7, 180, 30);
  };
  flushPage();
  expect(has(x)).toBe('top: -1px; right: 10px');
  expect(has(under)).toBe('top: 95px; left: calc((100px + 1rem) - 10px); width: 100px');
  expect(has(all)).toBe('top: -5px; right: -10px; bottom: -65px; left: -10px');

  // One that has all it counts from around it is left to Lynx.
  const plain = html('div', 'x', card, 'x');
  flushPage();
  expect(has(plain)).toBe('');
});

it('names the sides of an `inset` in its own `style`', () => {
  const box = html('div', 'box', styled('.box{position:relative}'));
  const cover = html('div', '', box, 'cover');
  cover.setAttribute('style', 'position: absolute; inset: 4px 10px 4px auto; box-shadow: inset 0 0 2px red');
  flushPage();
  expect(has(cover)).toBe('top: 4px; right: 10px; bottom: 4px; left: auto');
  expect(fake(cover).styles).toContain('box-shadow: inset 0 0 2px red');
  expect(fake(box).children).toEqual([fake(cover)]);
});

it('counts from the window where nothing around has a `position`', () => {
  const main = styled('.low{position:absolute;bottom:0;left:0}');
  const low = html('div', 'low', main, 'low');
  layOut = () => placed(main, 10, 10, 380, 200);
  flushPage();
  expect(has(low)).toBe('bottom: -590px; left: -10px');
});

it('counts the padding of a flexbox, at the end where Lynx has put it', () => {
  const main = styled('.row{position:relative;display:flex}.free{position:absolute}');
  const row = html('div', 'row', main);
  const free = html('div', 'free', row, 'free');
  Object.assign(fake(row), { computed: { 'padding-top': '8px', 'padding-bottom': '10px', 'padding-left': '12px', 'padding-right': '12px' } });
  layOut = () => {
    placed(row, 0, 0, 200, 60);
    // At its end across, and in its middle down.
    placed(free, 160, 20, 40, 20);
  };
  flushPage();
  expect(fake(row).children).toHaveLength(1);
  expect(has(free)).toBe('right: 12px; top: 19px');
});

it('goes to its place at once, whatever `transition` it has', () => {
  const main = styled('.box{position:relative}.menu{position:absolute;left:0;transition:all 1s}');
  const box = html('div', 'box', main);
  const menu = html('div', 'menu', box, 'menu');
  const shown: string[] = [];
  layOut = () => {
    placed(box, 0, 0, 200, 100);
    fake(box).children.filter(isMarker).forEach((marker) => { marker.place = { ...NOWHERE, top: 30 }; });
    shown.push(has(menu));
  };
  flushPage();
  expect(shown).toEqual(['', 'top: 30px; transition: none', 'top: 30px']);
});

it('is in the line again where a wide window has it so', () => {
  let isWide = false;
  stubGlobal('matchMedia', () => ({ matches: isWide }));
  const main = styled('.box{position:relative}.side{position:absolute}@media (min-width: 700px){.side{position:static}}');
  const box = html('div', 'box', main);
  const side = html('div', 'side', box, 'side');
  html('p', '', box, 'text');
  flushPage();
  expect(fake(box).children.some(isMarker)).toBeTrue();
  isWide = true;
  checkMediaLists();
  side.className = 'side now';
  flushPage();
  expect(fake(box).children.map(({ tag }) => tag)).toEqual(['text', 'text']);
  expect(side.apart).toBeUndefined();
});

it('says of a rule where it puts a box, and of a size only what goes by the box around', () => {
  const placesOf = (css: string) => {
    const context = cssContext([css]);
    toLynxCss(css, context);
    return context.notes.hints.map(({ placed }) => placed);
  };
  expect(placesOf('.a{position:absolute;inset:0 auto auto 4px}.b{inset-inline:1px 2px}.c{inset-block-end:0;width:20px;max-width:90%}')).toEqual([
    { top: '0', left: '4px' }, { left: '1px', right: '2px' }, { bottom: '0', 'max-width': '90%' },
  ]);
  // What takes back what another rule says is told too.
  expect(placesOf('.a{position:absolute;top:0;width:50%}.b{top:auto;width:20px}')).toEqual([{ top: '0', width: '50%' }, { top: 'auto', width: '20px' }]);
  // It is nothing to one that stays in the line, nor to an app that takes nothing out of it.
  expect(placesOf('.a{position:absolute}.b{position:relative;top:4px}')).toEqual([undefined, undefined]);
  expect(placesOf('.b{top:4px;width:50%}')).toEqual([undefined]);
});
