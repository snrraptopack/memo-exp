/** The classes that the page gives for selectors that Lynx has nothing for: `:not()`, `:has()`, and places of any sort. */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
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
  stubGlobal('__NextElement', (child: FakeElement) => { const all = parents.get(child)!.children; return all[all.indexOf(child) + 1]; });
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

it('sees an element become empty, or not, as the text that stays in it changes', () => {
  const box = styled('.a:empty{top:0}');
  const all = ['p', 'div'].map((tag) => html(tag, 'a', box));
  // As a compiled page has it: a text for each value, which is there without words too.
  const texts = all.map((one) => [0, 1].map(() => one.appendChild(nativeRuntimeDocument.createTextNode('') as never as Node) as unknown as Text));
  const say = (at: number, words: string) => texts.forEach((own) => { own[at]!.data = words; });
  expect(marked(all, 'aw-empty')).toEqual([true, true]);
  say(1, 'hello');
  expect(marked(all, 'aw-empty')).toEqual([false, false]);
  say(0, 'more');
  say(1, '');
  expect(marked(all, 'aw-empty')).toEqual([false, false]);
  say(0, '');
  expect(marked(all, 'aw-empty')).toEqual([true, true]);
  // And an element that comes in beside an empty text.
  const inside = all.map((one) => html('b', '', one));
  expect(marked(all, 'aw-empty')).toEqual([false, false]);
  inside.forEach((one) => one.remove());
  expect(marked(all, 'aw-empty')).toEqual([true, true]);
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

/** The words in an element's Lynx elements, one after the other. */
const wordsIn = (element: FakeElement & { text?: string }): string => element.text ?? element.children.map(wordsIn).join('');

it('puts a ::before only where the elements around ask for it, and none where a rule takes it back', () => {
  stubGlobal('__CreateRawText', (text: string) => Object.assign(make(), { text }));
  const box = styled('.card b::before{content:"!"}.card b.plain::before{content:none}');
  const card = html('div', '', box);
  const [one, plain] = [html('b', '', card), html('b', 'plain', card)];
  const shown = () => {
    flushPage();
    return [one, plain].map((node) => wordsIn(node.element as unknown as FakeElement));
  };
  expect(shown()).toEqual(['', '']);
  card.className = 'card';
  expect(shown()).toEqual(['!', '']);
  plain.className = '';
  expect(shown()).toEqual(['!', '!']);
  card.className = '';
  expect(shown()).toEqual(['', '']);
});

it('marks the items of a list, by its sort, by its style and by their place', () => {
  stubGlobal('__CreateRawText', (text: string) => Object.assign(make(), { text }));
  const box = styled('.none{list-style:none}.roman{list-style-type:upper-roman}.flat{display:flex}');
  const list = (tag: string, name: string, items: number, inside = box) => {
    const made = html(tag, name, inside);
    return { made, items: Array.from({ length: items }, () => html('li', '', made)) };
  };
  const shown = (items: readonly Node[]) => {
    flushPage();
    return items.map((node) => wordsIn(node.element as unknown as FakeElement));
  };
  const [plain, numbered, none, roman] = [list('ul', '', 1), list('ol', '', 3), list('ul', 'none', 1), list('ol', 'roman', 2)] as const;
  expect(shown(plain.items)).toEqual(['•']);
  expect(shown(numbered.items)).toEqual(['1.', '2.', '3.']);
  expect(shown(none.items)).toEqual(['']);
  expect(shown(roman.items)).toEqual(['I.', 'II.']);
  expect(shown(list('ul', '', 1, plain.items[0]).items)).toEqual(['◦']);

  numbered.items[0]!.remove();
  numbered.made.setAttribute('start', '9');
  expect(shown(numbered.items.slice(1))).toEqual(['9.', '10.']);
  numbered.items[2]!.className = 'flat';
  numbered.made.className = 'none';
  expect(shown(numbered.items.slice(1))).toEqual(['', '']);
});

/** An element with what Lynx's events of it reach. */
interface HeardElement extends FakeElement {
  heard?: Map<string, (event: unknown) => void>;
  styles?: string;
}

function hearing(): void {
  stubGlobal('__AddEventListener', (element: HeardElement, name: string, heard: (event: unknown) => void) => { (element.heard ??= new Map()).set(name, heard); });
  stubGlobal('__SetInlineStyles', (element: HeardElement, styles: string) => { element.styles = styles; });
  stubGlobal('__GetComputedStyleByKey', () => '');
}

const nextTimers = () => new Promise((resolve) => { setTimeout(resolve, 5); });
const lynxOf = (node: Node) => node.element as unknown as HeardElement;

it('gives an element a class while the mouse is over it, and watches no other', async () => {
  hearing();
  const box = styled('.go:hover .label{color:red}');
  const [go, other] = [html('div', 'go', box), html('div', 'label', box)];
  flushPage();
  expect([lynxOf(go).heard?.has('mouseenter') === true, lynxOf(other).heard?.has('mouseenter') === true]).toEqual([true, false]);
  lynxOf(go).heard!.get('mouseenter')!({});
  await nextTimers();
  expect(marked([go], 'aw-hover')).toEqual([true]);
  lynxOf(go).heard!.get('mouseleave')!({});
  await nextTimers();
  expect(marked([go], 'aw-hover')).toEqual([false]);

  stubGlobal('SystemInfo', { platform: 'Android' });
  expect(lynxOf(html('div', 'go', box)).heard?.has('mouseenter')).toBeUndefined();
});

it('writes a shape, and the classes of a container, for the size that Lynx tells', async () => {
  hearing();
  const box = styled('.tri{clip-path:polygon(0 0,100% 0,50% 100%)}.list{container-type:inline-size}@container (min-width:400px){.card{color:red}}');
  const [tri, list] = [html('div', 'tri', box), html('div', 'list', box)];
  flushPage();
  const laid = async (width: number, height: number) => {
    [tri, list].forEach((node) => lynxOf(node).heard!.get('layoutchange')!({ detail: { width, height } }));
    await nextTimers();
  };
  await laid(300, 100);
  expect(lynxOf(tri).styles).toContain('clip-path: path("M0 0 L300 0 L150 100 Z")');
  expect(marked([list], 'aw-size-0')).toEqual([false]);
  await laid(500, 100);
  expect(lynxOf(tri).styles).toContain('L500 0 L250 100 Z');
  expect(marked([list], 'aw-size-0')).toEqual([true]);
  tri.className = '';
  flushPage();
  expect(lynxOf(tri).styles).not.toContain('clip-path');
});

describe('corners rounder than their box has room for', () => {
  const CSS = '.chip{border-radius:999px;border:1px solid red}.ring{border-radius:50%;border:2px solid red}.bare{border-radius:999px}.card{border-radius:14px;border:1px solid red}.small{border-radius:4px}';
  const laid = async (node: Parameters<typeof lynxOf>[0], width: number, height: number) => {
    lynxOf(node).heard!.get('layoutchange')?.({ detail: { width, height } });
    await nextTimers();
    // The last one counts.
    return [...(lynxOf(node).styles ?? '').matchAll(/border-radius: ([\d.]+px)/g)].at(-1)?.[1];
  };

  it('are as round as fits on the desktop, where there is an edge around them', async () => {
    hearing();
    stubGlobal('SystemInfo', { platform: 'Windows' });
    const box = styled(CSS);
    const [chip, ring, bare, card] = ['chip', 'ring', 'bare', 'card'].map((name) => html('div', name, box));
    flushPage();
    expect(await laid(chip!, 120, 36)).toBe('17.95px');
    expect(await laid(chip!, 20, 36)).toBe('9.95px');
    expect(await laid(ring!, 48, 48)).toBe('23.95px');
    // An oval has no one radius.
    expect(await laid(ring!, 80, 48)).toBeUndefined();
    expect(lynxOf(bare!).heard?.has('layoutchange') ?? false).toBe(false);
    expect(await laid(card!, 300, 90)).toBeUndefined();
    expect(await laid(card!, 60, 22)).toBe('10.95px');

    chip!.className = 'chip small';
    flushPage();
    expect(lynxOf(chip!).styles).not.toContain('border-radius');
    chip!.setAttribute('style', 'border-radius: 40px');
    flushPage();
    expect(await laid(chip!, 120, 36)).toBe('17.95px');
    chip!.setAttribute('style', 'border-radius: 40px; border: 0');
    flushPage();
    expect(lynxOf(chip!).styles).not.toContain('17.95px');
  });

  it('are left to Lynx on a phone', () => {
    hearing();
    stubGlobal('SystemInfo', { platform: 'Android' });
    const chip = html('div', 'chip', styled(CSS));
    flushPage();
    expect(lynxOf(chip).heard?.has('layoutchange') ?? false).toBe(false);
  });
});

it('shows a drawing that an <img> names as one, as large as it says', async () => {
  hearing();
  const attributes = new Map<unknown, Record<string, unknown>>();
  stubGlobal('__SetAttribute', (element: unknown, name: string, value: unknown) => { attributes.set(element, { ...attributes.get(element), [name]: value }); });
  const made: string[] = [];
  stubGlobal('__CreateElement', (tag: string) => { made.push(tag); return make(); });
  const { drawingToFill, isDrawing, sizeOfDrawing } = await import('../../elements/image/vector');
  const box = styled('.a{color:red}');
  const image = html('img', '', box);
  let loaded = 0;
  image.addEventListener('load', (() => { loaded += 1; }) as never);
  image.setAttribute('src', `data:image/svg+xml,${encodeURIComponent('<?xml version="1.0"?><svg width="40" height="20"><rect/></svg>')}`);
  await nextTimers();
  expect(made).toEqual(['svg']);
  expect(attributes.get(image.element)!.content).toBe('<svg fill="black" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect/></svg>');
  expect(lynxOf(image).styles).toContain('width: 40px; aspect-ratio: 2');
  expect(loaded).toBe(1);

  expect(['a.svg', '/b.SVG?x', 'data:image/svg+xml;base64,AA', 'a.png', '/svg/a.jpg', null].map(isDrawing)).toEqual([true, true, true, false, false, false]);
  expect(sizeOfDrawing('<svg viewBox="0 0 20 10" height="5">')).toEqual({ width: 10, height: 5 });
  expect(drawingToFill('<svg xmlns="x" viewBox="0 0 2 1"></svg>', 'cover')).toBe('<svg preserveAspectRatio="xMidYMid slice" xmlns="x" viewBox="0 0 2 1"></svg>');
});
