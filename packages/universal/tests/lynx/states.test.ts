/** The classes that the page gives for selectors that Lynx has nothing for: `:not()`, `:has()`, and places of any sort. */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { cssContext, toLynxCss } from '../../src/css/lynx-css.ts';

interface FakeElement {
  readonly children: FakeElement[];
  classes: string;
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

const { flushPage } = await import('../../lynx/tree/flush');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');
const { NativeNode, nativeRuntimeDocument } = await import('../../lynx/tree/native-tree');
const { documentElement } = await import('../../lynx/window/html-element');
type Node = InstanceType<typeof NativeNode>;

const parents = new Map<FakeElement, FakeElement>();
const make = (): FakeElement => ({ children: [], classes: '' });
let id = 1;
beforeEach(() => {
  stubGlobal('SystemInfo', { platform: 'Linux' });
  stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  for (const name of ['__CreateView', '__CreateText', '__CreateScrollView', '__CreateRawText', '__CreateImage', '__CreateElement']) {
    stubGlobal(name, make);
  }
  for (const name of ['__SetID', '__SetAttribute', '__AddInlineStyle', '__SetInlineStyles', '__AddEventListener', '__RemoveEventListener', '__InvokeUIMethod']) {
    stubGlobal(name, () => undefined);
  }
  stubGlobal('__GetElementUniqueID', (element: { id?: number }) => (element.id ??= id++));
  stubGlobal('__SetClasses', (element: FakeElement, classes: string) => { element.classes = classes; });
  stubGlobal('__GetParent', (child: FakeElement) => parents.get(child));
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => { parent.children.push(child); parents.set(child, parent); });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    parent.children.splice(parent.children.indexOf(before), 0, child);
    parents.set(child, parent);
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => { parent.children.splice(parent.children.indexOf(child), 1); });
});

let main: Node | undefined;
afterEach(() => {
  main?.remove();
  flushPage();
  setStyleNotes(undefined);
  unstubAllGlobals();
});

function styled(css: string): Node {
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const page = NativeNode.page(make() as never);
  documentElement.show();
  main = html('main', '', page);
  return main;
}

function html(tag: string, className: string, parent: Node): Node {
  const node = NativeNode.element(tag, 0);
  node.className = className;
  parent.appendChild(node);
  return node;
}

/** Which of `nodes` have a class that stands for a state, a place or an attribute. */
const marked = (nodes: readonly Node[], name: string) => {
  flushPage();
  return nodes.map((node) => (node.element as unknown as FakeElement).classes.split(' ').includes(name));
};

it('gives an element a class while it is not something', () => {
  const box = styled('.tab:not(.active,:last-child){color:red}');
  const [one, two, three, other] = ['tab', 'tab active', 'tab', ''].map((name) => html('div', name, box)) as [Node, Node, Node, Node];
  expect(marked([one, two, three, other], 'aw-not-0')).toEqual([true, false, true, false]);
  one.className = 'tab active';
  two.className = 'tab';
  other.remove();
  expect(marked([one, two, three], 'aw-not-0')).toEqual([false, true, false]);
});

it('gives one a class while it has something in it, or after it', () => {
  const box = styled('.card:has(> .top .icon){color:red}.item:has(+ .on){color:red}');
  const card = html('div', 'card', box);
  const top = html('div', 'top', card);
  expect(marked([card], 'aw-has-0')).toEqual([false]);
  const icon = html('i', 'icon', html('b', '', top));
  expect(marked([card, top], 'aw-has-0')).toEqual([true, false]);
  top.className = 'bottom';
  expect(marked([card], 'aw-has-0')).toEqual([false]);
  top.className = 'top';
  icon.remove();
  expect(marked([card], 'aw-has-0')).toEqual([false]);

  const [first, second, third] = [0, 1, 2].map(() => html('div', 'item', box)) as [Node, Node, Node];
  third.className = 'item on';
  expect(marked([first, second, third], 'aw-has-1')).toEqual([false, true, false]);
});

it('knows what the page itself is not, and what is in it', () => {
  const box = styled(':root:not([data-theme="light"]){--x:1px}body:has(.menu){color:red}');
  flushPage();
  const page = box.parentNode!.element as unknown as FakeElement;
  const has = (name: string) => page.classes.split(' ').includes(name);
  expect([has('aw-not-0'), has('aw-has-0')]).toEqual([true, false]);
  documentElement.setAttribute('data-theme', 'light');
  const menu = html('div', 'menu', box);
  flushPage();
  expect([has('aw-not-0'), has('aw-has-0')]).toEqual([false, true]);
  menu.remove();
  documentElement.removeAttribute('data-theme');
  flushPage();
  expect([has('aw-not-0'), has('aw-has-0')]).toEqual([true, false]);
  // No element is asked for what the page is.
  expect(marked([box], 'aw-not-0')).toEqual([false]);
});

it('knows the places by the tag, from the end, and whether nothing is in an element', () => {
  const box = styled('b:nth-of-type(2){top:0}b:last-of-type{top:0}:nth-last-child(2){top:0}.a:empty{top:0}i:only-of-type{top:0}');
  const all = ['b', 'i', 'b', 'b'].map((tag) => html(tag, 'a', box));
  expect(marked(all, 'aw-nth-of-type-2')).toEqual([false, false, true, false]);
  expect(marked(all, 'aw-last-of-type')).toEqual([false, true, false, true]);
  expect(marked(all, 'aw-nth-last-child-2')).toEqual([false, false, true, false]);
  expect(marked(all, 'aw-only-of-type')).toEqual([false, true, false, false]);
  expect(marked(all, 'aw-empty')).toEqual([true, true, true, true]);
  const words = nativeRuntimeDocument.createTextNode('words') as never as Node;
  all[0]!.appendChild(words);
  expect(marked(all, 'aw-empty')).toEqual([false, true, true, true]);
  words.remove();
  expect(marked(all, 'aw-empty')).toEqual([true, true, true, true]);
});

it('compares an attribute in each of the ways CSS has, and sees a field without words', () => {
  const box = styled('[href^="http"]{top:0}[href$=".pdf"]{top:0}[class*="col-"]{top:0}[rel~="next"]{top:0}[lang|="en"]{top:0}[href^=""]{top:0}input:placeholder-shown{top:0}');
  const link = html('a', 'x col-4', box);
  link.setAttribute('href', 'https://a.b/c.pdf');
  link.setAttribute('rel', 'nofollow next');
  link.setAttribute('lang', 'en-GB');
  const fits = () => [0, 1, 2, 3, 4, 5].map((at) => marked([link], `aw-at-${at}`)[0]);
  expect(fits()).toEqual([true, true, true, true, true, false]);
  link.setAttribute('href', '/c.html');
  link.setAttribute('lang', 'english');
  link.className = 'x';
  expect(fits()).toEqual([false, false, false, true, false, false]);

  const field = html('input', '', box);
  field.setAttribute('placeholder', 'Name');
  expect(marked([field], 'aw-placeholder-shown')).toEqual([true]);
  field.value = 'Ama';
  expect(marked([field], 'aw-placeholder-shown')).toEqual([false]);
});
