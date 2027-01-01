/**
 * What are elements of Lynx's own on Android: pull to refresh, films and
 * blurred backdrops (`elements/refresh/refresh.ts`, `elements/video/playback.ts`, `lynx/styles/style-notes.ts`). The desktop's Lynx
 * lacks most of them, so this gives the native tree a stand-in for Android's.
 */
import { afterEach, beforeEach, expect, it, jest, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { movesTogether } from '../../src/css/css-moves';
import { cssContext, toLynxCss } from '../../src/css/lynx-css';

interface FakeElement {
  readonly id: number;
  readonly tag: string;
  readonly children: FakeElement[];
  readonly attributes: Record<string, unknown>;
  readonly listeners: Record<string, ((event: unknown) => void)[]>;
  classes: string;
  styles: string;
}

let nextId = 1;
/** What each element is in. */
const parents = new WeakMap<FakeElement, FakeElement>();
/** Every method called on an element: `selectTab {"index":2}`. */
let called: string[] = [];

function fakeElement(tag: string): FakeElement {
  return { id: nextId++, tag, children: [], attributes: {}, listeners: {}, classes: '', styles: '' };
}

/** An element and all it holds: `refresh(refresh-header(view), scroll-view(view))`. */
function drawn(element: FakeElement): string {
  return element.children.length === 0 ? element.tag : `${element.tag}(${element.children.map(drawn).join(', ')})`;
}

function stubAndroid(): void {
  stubGlobal('SystemInfo', { platform: 'Android' });
  for (const [name, tag] of Object.entries({ __CreateView: 'view', __CreateText: 'text', __CreateScrollView: 'scroll-view', __CreateImage: 'image' })) {
    stubGlobal(name, () => fakeElement(tag));
  }
  stubGlobal('__CreateElement', (tag: string) => fakeElement(tag));
  stubGlobal('__CreateRawText', (text: string) => Object.assign(fakeElement('raw-text'), { attributes: { text } }));
  stubGlobal('__GetElementUniqueID', (element: FakeElement) => element.id);
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__AddInlineStyle', () => {});
  stubGlobal('__SetID', () => {});
  stubGlobal('__SetClasses', (element: FakeElement, classes: string) => { element.classes = classes; });
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: unknown) => { element.attributes[name] = value; });
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => {
    parent.children.push(child);
    parents.set(child, parent);
  });
  stubGlobal('__GetParent', (child: FakeElement) => parents.get(child));
  stubGlobal('__NextElement', (child: FakeElement) => { const all = parents.get(child)!.children; return all[all.indexOf(child) + 1]; });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    // Lynx refuses a place that is not there.
    expect(parent.children).toContain(before);
    parent.children.splice(parent.children.indexOf(before), 0, child);
    parents.set(child, parent);
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => {
    expect(parent.children).toContain(child);
    parent.children.splice(parent.children.indexOf(child), 1);
  });
  stubGlobal('__AddEventListener', (element: FakeElement, event: string, listener: (event: unknown) => void) => {
    (element.listeners[event] ??= []).push(listener);
  });
  stubGlobal('__RemoveEventListener', () => {});
  stubGlobal('__InvokeUIMethod', (_element: FakeElement, method: string, parameters: object) => {
    called.push(`${method} ${JSON.stringify(parameters)}`);
  });
}

/** What Lynx tells the page in the middle of a flush. */
let duringFlush: () => void = () => {};

mock.module('@lynx-js/lynx-runtime/mts', () => ({
  flushElementTree() {
    duringFlush();
  },
  isDestroyed: () => false,
}));

const { flushPage } = await import('../../lynx/tree/flush');
const { hintsOf, setStyleNotes } = await import('../../lynx/styles/style-notes');
const { isApart } = await import('../../lynx/layout/apart');
const { attachNativePage, NativeNode, nativeRuntimeDocument } = await import('../../lynx/tree/native-tree');
const { cloneTemplate, createTemplateCache } = await import('../../lynx/tree/native-markup');
const { createApplicationRuntime, runWithApplicationRuntime } = await import('@auwla/runtime/client');
await import('../../lynx/styles/gradients');
const { closeLayer } = await import('../../elements/dialog/layer');
const { liveStyles } = await import('../../lynx/styles/live-hook');
const { setPageSize } = await import('../../lynx/window/host-news');

beforeEach(() => {
  nextId = 1;
  called = [];
  stubAndroid();
});

afterEach(() => {
  jest.useRealTimers();
  // What the page works out for an element, it does until that leaves, and the next file has other stand-ins.
  views.splice(0).forEach((view) => view.remove());
  flushPage();
  setStyleNotes(undefined);
  unstubAllGlobals();
});

const views: { remove(): void }[] = [];

/** A page with a view on it, as a mounted app has. */
function pageWithView() {
  const page = NativeNode.page(fakeElement('page') as never);
  const view = NativeNode.element('div', 0);
  page.appendChild(view);
  views.push(view);
  return { page, view };
}

const fake = (node: { element?: unknown }) => node.element as FakeElement;

/** Tell the listeners of `element` that `event` happened. */
function happen(element: FakeElement, event: string, detail: object = {}): void {
  for (const listener of element.listeners[event] ?? []) {
    listener({ detail });
  }
}

it('puts pull to refresh around a box that scrolls, in its place', async () => {
  const view = styled('.list{overflow-y:auto}');
  const [above, list, below] = [html('section', '', view), html('div', 'list', view), html('section', '', view)];
  list.setAttribute('style', 'height: 300px');
  html('section', '', list);

  let finish = () => {};
  const refresh = (() => new Promise<void>((resolve) => { finish = resolve; })) as never;
  list.addEventListener('refresh', refresh);
  flushPage();
  // What scrolls has one box for all its content.
  const pulled = 'view(view, refresh(refresh-header(view), scroll-view(view(view))), view)';
  const still = 'view(view, scroll-view(view(view)), view)';
  expect(drawn(fake(view))).toBe(pulled);
  expect(fake(view).children.map(({ id }) => id)).toEqual([fake(above).id, expect.any(Number), fake(below).id]);

  // Both have the class. The outer one has the place on the page, the inner one the content's.
  const outer = fake(view).children[1]!;
  expect(outer.classes).toBe(fake(list).classes);
  expect(outer.classes).toContain('list');
  expect(outer.styles).toBe('height: 300px; padding: 0px !important;');
  expect(fake(list).styles).toStartWith('height: 300px; padding: 0px !important; margin: 0px !important; width: 100% !important; height: 100% !important;');

  // The ring turns until what the app went for is there.
  happen(outer, 'startrefresh');
  await Promise.resolve();
  const ring = outer.children[0]!.children[0]!;
  expect(ring.classes).toContain('auwla-refresh-turning');
  expect(called).toEqual([]);
  finish();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(called).toEqual(['finishRefresh {}']);
  // Out of sight, it must stand still, or the phone would draw every frame for it.
  expect(ring.classes).not.toContain('auwla-refresh-turning');

  // Only at its top can it be pulled.
  happen(fake(list), 'scroll', { scrollTop: 40 });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(outer.attributes['enable-refresh']).toBe(false);
  happen(fake(list), 'scroll', { scrollTop: 0 });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(outer.attributes['enable-refresh']).toBe(true);

  // It leaves and comes back whole.
  list.remove();
  flushPage();
  expect(drawn(fake(view))).toBe('view(view, view)');
  view.insertBefore(list, below);
  flushPage();
  expect(drawn(fake(view))).toBe(pulled);

  // It is there for as long as somebody listens and the box scrolls, whichever of the two comes first.
  list.removeEventListener('refresh', refresh);
  flushPage();
  expect(drawn(fake(view))).toBe(still);
  list.addEventListener('refresh', refresh);
  flushPage();
  expect(drawn(fake(view))).toBe(pulled);
  list.className = '';
  flushPage();
  expect(drawn(fake(view))).toBe('view(view, view(view), view)');
  list.className = 'list';
  flushPage();
  expect(drawn(fake(view))).toBe(pulled);
});

it('has the iPhone pull a box down as well, whose scroll view knows itself where it stands', async () => {
  stubGlobal('SystemInfo', { platform: 'iOS' });
  const view = styled('.list{overflow-y:auto}');
  const list = html('div', 'list', view);
  html('section', '', list);
  list.addEventListener('refresh', (() => {}) as never);
  flushPage();

  expect(drawn(fake(view))).toBe('view(refresh(refresh-header(view), scroll-view(view(view))))');
  const outer = fake(view).children[0]!;
  // The ring takes no room of the page.
  expect(outer.children[0]!.styles).toContain('position: absolute');
  happen(fake(list), 'scroll', { scrollTop: 40 });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(outer.attributes).not.toHaveProperty('enable-refresh');
});

/**
 * As Lynx does it: what goes in a line of words is part of a line from then on, wherever it goes next. Gives the faults
 * that leaves on the screen: such an element outside of a line, or a text that went straight from or to a line.
 */
function makeLinesOfWords(): (root: FakeElement) => string[] {
  const isPart = (tag: string) => tag.startsWith('inline-');
  const moved = new Set<FakeElement>();
  /** What each was in. */
  const placed = new Map<FakeElement, FakeElement>();
  const isLine = (element: FakeElement | undefined) => element !== undefined && /text$/.test(element.tag);
  const enter = (parent: FakeElement, child: FakeElement) => {
    // A text that is a box of its own may go to another box.
    if (/^(?:inline-)?(?:text|raw-text)$/.test(child.tag) && placed.has(child) && (isLine(parent) || isLine(placed.get(child)))) {
      moved.add(child);
    }
    placed.set(child, parent);
    if (/^(?:inline-)?text$/.test(parent.tag) && /^(?:text|image)$/.test(child.tag)) {
      (child as { tag: string }).tag = `inline-${child.tag}`;
    }
  };
  const { __AppendElement: append, __InsertElementBefore: insert } = globalThis as unknown as Record<string, (...given: FakeElement[]) => void>;
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => {
    append!(parent, child);
    enter(parent, child);
  });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    insert!(parent, child, before);
    enter(parent, child);
  });
  const faults = (element: FakeElement): string[] => element.children.flatMap((child) => [
    ...(isPart(child.tag) && !/text$/.test(element.tag) ? [`${child.tag} in ${element.tag}`] : []),
    ...(moved.has(child) ? [`${child.tag} moved`] : []),
    ...faults(child),
  ]);
  return (root) => {
    const found = faults(root);
    moved.clear();
    return found;
  };
}

type Child = InstanceType<typeof NativeNode> | string;

/** An element with what is in it: `made('p', {}, 'Hello')`. */
function made(tag: string, attributes: Record<string, string>, ...children: Child[]): InstanceType<typeof NativeNode> {
  const node = NativeNode.element(tag, 0);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  children.forEach((child) => node.appendChild(typeof child === 'string' ? nativeRuntimeDocument.createTextNode(child) as never : child));
  return node;
}

for (const [what, around] of [
  ['alone in a <b>', (label) => made('b', {}, label('bold'))],
  ['alone in a <div>', (label) => made('div', {}, label('words'))],
  ['beside another', (label) => made('div', {}, label('one '), made('span', {}, 'two'))],
  ['with more in it', (label) => made('div', {}, label('outer ', made('b', {}, 'inner ', made('i', {}, 'innermost'))))],
] as [string, (label: (...children: Child[]) => Child) => InstanceType<typeof NativeNode>][]) {
  it(`shows a span ${what} that gains a margin and loses it again`, () => {
    const faultsIn = makeLinesOfWords();
    const css = '.wide { margin-left: 30px }';
    const context = cssContext([css]);
    toLynxCss(css, context);
    setStyleNotes(context.notes);
    const { page, view } = pageWithView();
    let label: InstanceType<typeof NativeNode> | undefined;
    const box = made('div', {}, around((...children) => (label = made('span', { class: 'label' }, ...children))));
    view.appendChild(box);
    flushPage();
    const before = drawn(fake(box));
    const words = box.textContent;
    expect(faultsIn(fake(page))).toEqual([]);
    for (const [classes, isBox] of [['label wide', true], ['label', false], ['label wide', true], ['label', false]] as const) {
      label!.className = classes;
      flushPage();
      flushPage();
      expect(faultsIn(fake(page))).toEqual([]);
      expect(fake(label!).tag).toBe(isBox ? 'text' : 'inline-text');
      expect(fake(label!).classes).toContain(classes);
      expect(box.textContent).toBe(words);
    }
    expect(drawn(fake(box))).toBe(before);
  });
}

it('shows a picture whose words beside it leave', async () => {
  const faultsIn = makeLinesOfWords();
  const { page, view } = pageWithView();
  const words = nativeRuntimeDocument.createTextNode('words ') as never as InstanceType<typeof NativeNode>;
  const picture = made('img', { src: 'data:a', alt: 'dot', width: '16', height: '16' });
  const box = made('div', {});
  box.appendChild(words);
  box.appendChild(picture);
  view.appendChild(box);
  flushPage();
  let loaded = 0;
  picture.addEventListener('load', () => { loaded++; });
  expect(fake(picture).tag).toBe('inline-image');

  box.removeChild(words);
  flushPage();
  flushPage();
  expect(faultsIn(fake(page))).toEqual([]);
  expect(fake(picture).tag).toBe('image');
  // The new one has all the first had.
  expect(fake(picture).attributes).toMatchObject({ src: 'data:a', 'accessibility-label': 'dot', 'auto-size': false });
  expect(fake(picture).styles).toBe('--auwla-own-width: 16px; --auwla-own-height: 16px; aspect-ratio: 1; ');
  happen(fake(picture), 'load', { width: 32, height: 32 });
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  expect(loaded).toBe(1);
});

it('gives an <img> the size and the shape its attributes say, and leaves both to the CSS that has its own', () => {
  const css = '.square { width: 100%; aspect-ratio: 1 } .tall { height: 50px }';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const stylesOf = (attributes: Record<string, string>) => {
    const picture = made('img', { src: 'a', ...attributes });
    view.appendChild(made('div', {}, picture));
    flushPage();
    return fake(picture).styles;
  };
  const size = '--auwla-own-width: 800px; --auwla-own-height: 400px; ';
  expect(stylesOf({ width: '800', height: '400' })).toBe(`${size}aspect-ratio: 2; `);
  expect(stylesOf({ width: '800', height: '400', class: 'square' })).toBe(size);
  expect(stylesOf({ width: '800', height: '400', class: 'tall' })).toBe(size);
  expect(stylesOf({ width: '50%' })).toBe('--auwla-own-width: 50%; ');
  expect(stylesOf({})).toBe('');
});

it('builds an element as its own style says, as it does by a class', () => {
  const faultsIn = makeLinesOfWords();
  const { page, view } = pageWithView();
  const list = made('div', {}, made('p', {}, 'one'));
  const row = made('div', {}, 'a ', made('span', {}, 'b'));
  const badge = made('span', {}, 'new');
  view.append(list, row, made('p', {}, 'It is ', badge));
  const shown = () => {
    flushPage();
    expect(faultsIn(fake(page))).toEqual([]);
    return fake(view).children.map(drawn);
  };
  const plain = shown();
  expect(plain).toEqual(['view(text(raw-text))', 'text(raw-text, inline-text(raw-text))', 'text(raw-text, inline-text(raw-text))']);

  // One that scrolls, one that lays out what is in it, and a box among words.
  list.setAttribute('style', 'height: 100px; overflow-y: auto');
  row.style.setProperty('display', 'flex');
  badge.setAttribute('style', 'padding: 2px 6px');
  const [scrolls, lies, beside] = shown();
  expect(list.isScrollable).toBe(true);
  expect(scrolls).toBe('scroll-view(view(text(raw-text)))');
  // The box that scrolls has the classes too, and would fade out, or blur, a second time by its own size.
  expect(fake(list).children[0]!.styles).toContain('filter: none !important; mask-image: none !important; clip-path: none !important;');
  expect(lies).toBe('view(text(raw-text), text(raw-text))');
  expect(beside).not.toContain('inline-text');

  // What follows a finger is no news of that, and neither is a color.
  const [scroller] = fake(view).children;
  list.setAttribute('style', 'height: 100px; overflow-y: auto; transform: translateY(4px); color: red');
  shown();
  expect(fake(view).children[0]).toBe(scroller!);

  for (const node of [list, row, badge]) {
    node.removeAttribute('style');
  }
  expect(shown()).toEqual(plain);
});

it('shows a web page in an <iframe>, by its address or written out', async () => {
  const { view } = pageWithView();
  const frame = made('iframe', { src: 'https://example.com/', width: '300' }, 'Your browser shows no pages in a page.');
  view.appendChild(frame);
  flushPage();
  expect(drawn(fake(view))).toBe('view(webview)');
  expect(fake(frame).attributes.src).toBe('https://example.com/');
  expect(fake(frame).styles).toContain('300px');
  // The page that is written out goes before the address, which Lynx has the other way round.
  frame.setAttribute('srcdoc', '<p>Hello</p>');
  expect(fake(frame).attributes).toMatchObject({ html: '<p>Hello</p>', src: '' });
  frame.removeAttribute('srcdoc');
  expect(fake(frame).attributes).toMatchObject({ html: '', src: 'https://example.com/' });
  frame.removeAttribute('src');
  expect(fake(frame).attributes.src).toBe('about:blank');
  // A page of the app's own server.
  stubGlobal('location', new URL('https://shop.example/orders/4'));
  frame.setAttribute('src', '/help');
  expect(fake(frame).attributes.src).toBe('https://shop.example/help');
  let loaded = 0;
  frame.addEventListener('load', () => { loaded += 1; });
  happen(fake(frame), 'load');
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  expect(loaded).toBe(1);

  for (const [platform, tag] of [['iOS', 'webview'], ['windows', 'x-webview']] as const) {
    stubGlobal('SystemInfo', { platform });
    const other = made('iframe', { srcdoc: '<p>Hello</p>' });
    view.appendChild(other);
    flushPage();
    expect(fake(other).tag).toBe(tag);
  }
});

it('drives a film as the web does', async () => {
  const { view } = pageWithView();
  const film = NativeNode.element('video', 0);
  // Where it is, as a page mostly says it.
  film.appendChild(made('source', { src: 'https://example.com/a.mp4', type: 'video/mp4' }));
  film.setAttribute('muted', '');
  film.setAttribute('loop', '');
  film.setAttribute('style', 'object-fit: cover');
  film.setAttribute('autoplay', '');
  view.appendChild(film);
  flushPage();
  expect(fake(film).attributes).toMatchObject({ src: 'https://example.com/a.mp4', muted: true, loop: true, 'object-fit': 'cover' });
  expect(fake(film).children).toEqual([]);
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  expect(called).toEqual(['play {}']);
  expect([film.paused, film.duration]).toEqual([true, Number.NaN]);

  const times: number[] = [];
  film.addEventListener('timeupdate', (event) => times.push((event as { currentTarget: typeof film }).currentTarget.currentTime));
  happen(fake(film), 'firstframe', { duration: 12 });
  happen(fake(film), 'playing');
  happen(fake(film), 'timeupdate', { current: 1.5, duration: 12 });
  expect([film.paused, film.duration, film.currentTime]).toEqual([false, 12, 1.5]);
  expect(times).toEqual([1.5]);

  film.currentTime = 8;
  film.pause();
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  expect(called.slice(1)).toEqual(['seek {"position":8}', 'pause {}']);
  happen(fake(film), 'ended');
  expect([film.paused, film.ended]).toEqual([true, true]);
});

it('plays a sound over and over, and without sound, as its attributes say from before it was played', () => {
  const { page, view } = pageWithView();
  const sound = NativeNode.element('audio', 0);
  sound.setAttribute('src', 'https://example.com/a.mp3');
  sound.setAttribute('loop', '');
  sound.setAttribute('muted', '');
  view.appendChild(sound);
  flushPage();
  const players = () => fake(page).children.filter(({ tag }) => tag === 'video');
  expect(players()).toEqual([]);

  void sound.play();
  flushPage();
  expect(players()[0]!.attributes).toMatchObject({ src: 'https://example.com/a.mp3', loop: true, muted: true });
  sound.removeAttribute('loop');
  expect(players()[0]!.attributes).toMatchObject({ loop: false, muted: true });
});

it('has a field grow with its text by its own style', () => {
  const { view } = pageWithView();
  const field = html('textarea', '', view);
  field.setAttribute('style', 'max-height: 90px; field-sizing: content');
  flushPage();
  expect(fake(field).styles).toContain('height: auto');
  expect(fake(field).styles).toContain('max-height: 90px');
  expect(fake(field).styles).not.toContain('field-sizing');
});

it('has a box blur what is behind it for as long as its styles say so, with whatever is in it', () => {
  setStyleNotes({ hints: [{ classes: ['glass'], blur: '12px' }, { classes: ['glass', 'clear'], blur: '' }], attributes: [], places: [], generated: [], breakpoints: [], schemes: [] });
  const { view } = pageWithView();
  // Words alone would be a `<text>`, which blurs nothing.
  const words = html('p', 'glass', view);
  words.textContent = 'hello';
  const boxes = html('div', 'glass', view);
  html('div', 'inner', boxes);
  const plain = html('div', '', view);
  flushPage();
  for (const box of [words, boxes]) {
    expect(fake(box)).toMatchObject({ tag: 'blur-view', attributes: { 'blur-radius': '12px' } });
    expect(fake(box).children).toHaveLength(1);
  }
  expect(fake(plain).tag).not.toBe('blur-view');

  words.className = 'glass clear';
  boxes.className = '';
  plain.setAttribute('style', 'backdrop-filter: blur(4px)');
  flushPage();
  expect([fake(words).tag, fake(boxes).tag]).toEqual(['text', 'view']);
  expect(fake(plain)).toMatchObject({ tag: 'blur-view', attributes: { 'blur-radius': '4px' } });
});

it('asks a question over the page, and gives the answer that is pressed', async () => {
  const { NativeNode: Tree } = await import('../../lynx/tree/native-tree');
  stubGlobal('__MAIN_THREAD__', true);
  await import('../../elements/dialog/ask');
  const page = fakeElement('page');
  Tree.page(page as never);
  const { __auwlaConfirm: confirm } = globalThis as unknown as { __auwlaConfirm(message: string): Promise<boolean> };
  // The first is what scrolls the page, with the app in it. The canvas's own element is there too when its tests ran before.
  const shown = () => page.children.filter(({ tag }) => tag !== 'auwla-canvas');
  const question = () => shown()[1]!;
  const labels = () => question().children[0]!.children[1]!.children;

  const yes = confirm('Delete it?');
  const [cancel, ok] = labels();
  expect([cancel, ok].map((button) => button!.attributes['accessibility-label'])).toEqual(['Cancel', 'OK']);
  expect(question().attributes['native-interaction-enabled']).toBe(true);
  ok!.listeners.tap![0]!({});
  expect(await yes).toBe(true);
  expect(shown()).toHaveLength(1);

  const no = confirm('Really?');
  labels()[0]!.listeners.tap![0]!({});
  expect(await no).toBe(false);

  // A press beside it is a no as well, and one on the question itself is no answer.
  const beside = confirm('Sure?');
  const layer = question();
  layer.listeners.tap![0]!({ target: { uid: layer.children[0]!.id } });
  expect(shown()).toHaveLength(2);
  layer.listeners.tap![0]!({ target: { uid: layer.id } });
  expect(await beside).toBe(false);
});

it('makes the player of an <audio> as it is played, and takes it away with the element', () => {
  jest.useFakeTimers();
  const page = fakeElement('page');
  const tree = NativeNode.page(page as never);
  // Without the canvas's own element, which is there too when its tests ran before.
  const shown = () => page.children.filter(({ tag }) => tag !== 'auwla-canvas');
  const audio = NativeNode.element('audio', 1);
  audio.setAttribute('src', 'https://kasa.dev/media/12');
  tree.appendChild(audio);
  expect(shown().map((child) => child.tag)).toEqual(['scroll-view']);
  audio.pause();
  expect(audio.paused).toBe(true);

  audio.playbackRate = 1.5;
  void audio.play();
  jest.runAllTimers();
  const player = shown()[1]!;
  expect([player.tag, player.attributes.src, player.attributes.speed]).toEqual(['video', 'https://kasa.dev/media/12', 1.5]);
  expect(called).toEqual(['play {}']);
  player.listeners.playing!.forEach((listener) => listener({}));
  expect(audio.paused).toBe(false);

  audio.remove();
  flushPage();
  // What scrolls the page stays.
  expect(shown()).toHaveLength(1);
});

/** An HTML element with a class, in `parent`. */
function html(tag: string, className: string, parent: InstanceType<typeof NativeNode>) {
  const node = NativeNode.element(tag, 0);
  node.setAttribute('class', className);
  parent.appendChild(node);
  return node;
}

it('unfolds a <details> by its <summary>, as a browser does', () => {
  jest.useFakeTimers();
  const { page, view } = pageWithView();
  const text = (words: string) => nativeRuntimeDocument.createTextNode(words) as never;
  const words = (element: FakeElement): string => `${String(element.attributes.text ?? '')}${element.children.map(words).join('')}`;
  const section = (name: string, title: string) => {
    const details = html('details', '', view);
    details.setAttribute('name', name);
    const summary = html('summary', '', details);
    summary.appendChild(text(title));
    details.appendChild(text('Loose words'));
    html('p', '', details).appendChild(text(`About ${title}`));
    return { details, summary };
  };
  const press = (node: unknown) => {
    fake(node as never).listeners.tap!.forEach((listener) => listener({ target: { uid: fake(node as never).id }, detail: {} }));
    jest.advanceTimersByTime(100);
    flushPage();
  };
  const first = section('faq', 'Prices');
  const second = section('faq', 'Returns');
  const told: string[] = [];
  first.details.addEventListener('toggle', (event: unknown) => told.push(`${(event as { oldState: string }).oldState} ${(event as { newState: string }).newState}`));
  flushPage();
  expect(fake(first.details).children).toEqual([fake(first.summary)]);
  expect(words(fake(first.details))).toBe('▸ Prices');

  press(first.summary);
  expect(first.details.open).toBe(true);
  expect(words(fake(first.details))).toBe('▾ PricesLoose wordsAbout Prices');
  expect(told).toEqual(['closed open']);

  // Of those with one name, one is open.
  press(second.summary);
  expect([first.details.open, second.details.open]).toEqual([false, true]);
  expect(words(fake(first.details))).toBe('▸ Prices');
  expect(told).toEqual(['closed open', 'open closed']);

  // A handler that prevents the press keeps it as it is.
  second.summary.addEventListener('click', (event: unknown) => (event as Event).preventDefault());
  press(second.summary);
  expect(second.details.open).toBe(true);
  expect(page.isConnected).toBe(true);
});

it('leaves the triangle of a <summary> out where a style does', () => {
  const css = '.plain{list-style:none}.row{display:flex}.old::-webkit-details-marker{display:none}.item{display:list-item}';
  const context = cssContext([css]);
  expect(toLynxCss(css, context)).not.toContain('marker');
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const shown = ['', 'plain', 'row', 'old', 'item'].map((name) => {
    const summary = html('summary', name, html('details', '', view));
    summary.appendChild(nativeRuntimeDocument.createTextNode('More') as never);
    flushPage();
    return summary.shownNodes.length === 2;
  });
  expect(shown).toEqual([true, false, false, false, true]);
});

it('shows what is in a tag it has no counterpart for, and nothing for one that shows nothing itself', () => {
  const { view } = pageWithView();
  const cell = html('td', '', html('tr', '', html('table', '', view)));
  cell.appendChild(nativeRuntimeDocument.createTextNode('12') as never);
  const picture = html('picture', '', view);
  html('source', '', picture);
  html('img', '', picture);
  flushPage();
  // The words of a cell stand in the middle of it, in a text of their own.
  expect(drawn(fake(view))).toBe('view(view(view(view(text(raw-text)))), view(image))');
  expect(cell.closest('table tr')?.localName).toBe('tr');
  expect(cell.matches('tr > td')).toBe(true);
  expect(cell.closest('p')).toBeNull();
});

it('counts a style for an element within another only there', () => {
  setStyleNotes({ hints: [{ classes: ['aw-span'], under: [['notice']], boxed: true, display: 'flex' }], attributes: [], places: [], generated: [], breakpoints: [], schemes: [] });
  const { view } = pageWithView();
  const box = html('div', 'notice', view);
  const spans = [html('span', '', box), html('span', '', html('div', 'line', view))];
  spans.forEach((span) => span.appendChild(nativeRuntimeDocument.createTextNode('Hello') as never));
  flushPage();
  expect(spans.map((span) => fake(span).tag)).toEqual(['view', 'text']);

  // The class goes, and with it what the style says of the words within.
  box.setAttribute('class', 'other');
  flushPage();
  expect(fake(spans[0]!).tag).toBe('text');
});

it('draws what is laid over the others after them, up to the next one with a position', () => {
  setStyleNotes({ hints: [{ classes: ['over'], layered: true, apart: true, placed: { top: '0', left: '0' } }, { classes: ['above'], layered: true }], attributes: [], places: [], generated: [], breakpoints: [], schemes: [] });
  const { view } = pageWithView();
  const box = html('div', 'above', view);
  const [over, plain, above] = ['over', 'plain', 'above'].map((name) => html('div', name, box));
  flushPage();
  expect(fake(box).children).toEqual([fake(plain!), fake(over!), fake(above!)]);
});

it('draws what a transform, an opacity or its own style lifts over what is laid over the others before it', () => {
  setStyleNotes({
    hints: [
      { classes: ['over'], layered: true, apart: true, placed: { top: '0', left: '0' } },
      { classes: ['moved'], moved: true },
      { classes: ['pale'], pale: true },
    ],
    attributes: [], places: [], generated: [], breakpoints: [], schemes: [],
  });
  const { view } = pageWithView();
  const orderWith = (classes: string, style?: string) => {
    const box = html('div', 'box', view);
    const over = html('div', 'over', box);
    const next = html('div', classes, box);
    if (style !== undefined) {
      next.setAttribute('style', style);
    }
    flushPage();
    return { next, isOver: () => fake(box).children.indexOf(fake(next)) > fake(box).children.indexOf(fake(over)) };
  };
  expect(orderWith('plain').isOver()).toBe(false);
  expect(orderWith('plain', 'opacity: 1; transform: none').isOver()).toBe(false);
  expect(orderWith('moved').isOver()).toBe(true);
  expect(orderWith('pale').isOver()).toBe(true);
  expect(orderWith('plain', 'opacity: 0.5').isOver()).toBe(true);
  expect(orderWith('plain', 'position: relative').isOver()).toBe(true);

  // The knob of a slider, which the app moves only once it is held. At rest again it stays where it is among the others.
  const { next: knob, isOver } = orderWith('plain');
  expect(isOver()).toBe(false);
  knob.setAttribute('style', 'transform: translateX(4px)');
  flushPage();
  expect(isOver()).toBe(true);
  knob.setAttribute('style', '');
  flushPage();
  expect(isOver()).toBe(true);
});

it('puts a box with auto margins across its parent, unless that is a flexbox', () => {
  setStyleNotes({ hints: [{ classes: ['middle'], across: 'center' }, { classes: ['row'], display: 'flex' }], attributes: [], places: [], generated: [], breakpoints: [], schemes: [] });
  const { view } = pageWithView();
  const inBox = html('div', 'middle', html('div', 'box', view));
  const inRow = html('div', 'middle', html('div', 'row', view));
  flushPage();
  expect(fake(inBox).classes).toContain('aw-across-center aw-across-full');
  expect(fake(inRow).classes).not.toContain('aw-across');
});

it('leaves the padding out of the width of a box in the middle, and a button as wide as its words', () => {
  const css = '.page{margin:0 auto;padding:0 20px;border-left:4px solid red}.page.flat{padding:0;border:0}.page.within{box-sizing:border-box}.fixed{margin:0 auto;padding:0 20px;width:200px}'
    + '.list{margin:0 auto}.press{margin:0 auto;padding:0 20px}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const outer = html('div', 'outer', view);
  const [page, within, fixed] = ['page', 'page within', 'fixed'].map((name) => html('div', name, outer));
  const list = html('ul', 'list', outer);
  const press = html('button', 'press', outer);
  flushPage();
  expect(fake(page!).classes).toContain('aw-across-center aw-across-beside');
  expect(fake(page!).styles).toContain('--aw-beside: (20px + 20px + 4px);');
  expect(fake(list).styles).toContain('--aw-beside: (40px);');
  // Its padding is within its width here, or it has a width of its own.
  expect(fake(within!).classes).toContain('aw-across-center aw-across-full');
  expect(fake(fixed!).classes).toContain('aw-across-center');
  expect(fake(fixed!).classes).not.toContain('aw-across-beside');
  expect(fake(press).classes).toContain('aw-across-center');
  expect(fake(press).classes).not.toMatch(/aw-across-(?:full|beside)/);

  // And as a class takes the padding away.
  page!.className = 'page flat';
  flushPage();
  expect(fake(page!).classes).toContain('aw-across-center aw-across-full');
  expect(fake(page!).styles).not.toContain('--aw-beside');
});

it('has a box that scrolls count its padding outside of its size, as others do', () => {
  const css = '.list{overflow-y:auto;height:60px;padding:8px 6px}.list.flat{padding:0}.within{box-sizing:border-box}.across{overflow-x:auto;padding:var(--pad)}.across.set{--pad:4px}.part{overflow-y:auto;padding:5%}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const [list, within, across, part] = ['list', 'list within', 'across set', 'part'].map((name) => html('div', name, view));
  const contacts = html('ul', 'list', view);
  flushPage();
  const inner = (node: InstanceType<typeof NativeNode>) => fake(node).children[0]!.styles;
  const alone = 'padding: 0px !important;';

  // The scroll view has the padding for its size, and the box in it lies over that and has it too.
  expect(fake(list!).styles).toContain('padding: 8px 6px 8px 6px !important;');
  expect(inner(list!)).toContain('margin: calc(0px - 8px) calc(0px - 6px) calc(0px - 8px) calc(0px - 6px) !important; width: calc(100% + 6px + 6px) !important; min-height: calc(100% + 8px + 8px) !important;');
  expect(fake(across!).styles).toContain('padding: 4px 4px 4px 4px !important;');
  expect(inner(across!)).toContain('height: calc(100% + 4px + 4px) !important; min-width: calc(100% + 4px + 4px) !important;');
  // What the browser gives a tag counts where no rule says otherwise.
  contacts.className = 'across';
  flushPage();
  expect(fake(contacts).styles).toContain(alone);

  // Within its size, a part of the room around it, or none: the inner one has it alone.
  for (const node of [within!, part!]) {
    expect(fake(node).styles).toContain(alone);
    expect(inner(node)).not.toContain('calc(');
  }
  list!.className = 'list flat';
  flushPage();
  expect(fake(list!).styles).toContain(alone);
  expect(inner(list!)).not.toContain('calc(');

  // An element's own `style` counts over its classes.
  list!.setAttribute('style', 'padding: 3px; padding-left: 1em');
  flushPage();
  expect(fake(list!).styles).toContain('padding: 3px 3px 3px 1em !important;');
  list!.setAttribute('style', 'padding: 3px; box-sizing: border-box');
  flushPage();
  expect(fake(list!).styles).toContain(alone);
});

it("gives a text field in a flexbox's row a width to start from, and one that is stretched none", () => {
  const css = '.row{display:flex}.column{display:flex;flex-direction:column}.back{flex-direction:row}'
    + '.wraps{display:flex;flex-flow:column wrap}.grid{display:grid;grid-template-columns:1fr 1fr}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const boxes = ['row', 'column', 'column back', 'wraps', 'grid', 'box'].map((name) => html('div', name, view));
  const fields = boxes.map((box) => html('input', 'search', box));
  const tick = html('input', '', boxes[0]);
  tick.setAttribute('type', 'checkbox');
  flushPage();

  const isInRow = (field: (typeof fields)[number]) => fake(field).classes.split(' ').includes('aw-in-row');
  expect(fields.map(isInRow)).toEqual([true, false, true, false, false, false]);
  // Only what is typed in has no size of its own.
  expect(isInRow(tick)).toBe(false);

  // It goes with the box, whether that gets another class or the field another box.
  boxes[0]!.setAttribute('class', 'column');
  boxes[1]!.setAttribute('class', 'row');
  boxes[5]!.appendChild(fields[2]!);
  flushPage();
  expect(fields.slice(0, 3).map(isInRow)).toEqual([false, true, false]);
});

it("puts an element where its justify-self asks, in a grid that is a stack here", () => {
  const css = '.run{display:grid}.grid{display:grid;grid-template-columns:1fr 1fr}.mine{justify-self:end;justify-items:end}.down{align-self:center}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const run = html('div', 'run', view);
  const [mine, down, plain] = ['mine', 'down', 'plain'].map((name) => html('div', name, run));
  const inMine = html('div', 'plain', html('div', 'run mine', view));
  const inGrid = html('div', 'mine', html('div', 'grid', view));
  flushPage();
  expect(fake(mine!).classes).toContain('aw-self-end');
  // Down the row of a grid there is no more room than it takes. Across the stack it must not count.
  expect(fake(down!).classes).toContain('aw-self-auto');
  expect(fake(plain!).classes).not.toContain('aw-self');
  expect(fake(inMine).classes).toContain('aw-self-end');
  expect(fake(inGrid).classes).not.toContain('aw-self');
});

it('gives each child its row of the height of a grid that is a stack here', () => {
  const css = '.shell{display:grid;height:100%;grid-template-rows:48px minmax(0,1fr) auto}.even{display:grid;height:100%}.first{grid-row:1}'
    + '.last{grid-row:3}.gone{display:none}.over{position:absolute}.list{overflow:auto}.mid{align-self:center}'
    + '.bars{grid-template-rows:auto 1fr}.all{height:100%}.low{height:30px}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const childrenOf = (box: string, names: readonly string[]) => {
    const element = html('div', box, view);
    return names.map((name) => html('div', name, element));
  };
  const rowsOf = (nodes: readonly ReturnType<typeof html>[]) => nodes.map((node) => (
    fake(node).classes.split(' ').filter((name) => /^aw-(?:row|tall|order)-/.test(name)).join(' ')
  ));
  const inOrder = childrenOf('shell', ['over', 'bar', 'gone', 'page', 'foot', 'more']);
  const named = childrenOf('shell', ['last', 'page', 'first']);
  const even = childrenOf('even', ['x', 'list', 'mid']);
  const bars = childrenOf('even bars', ['all', 'low']);
  flushPage();

  // What is hidden or stands by itself takes no row.
  expect(rowsOf(inOrder)).toEqual(['', 'aw-tall-48px', '', 'aw-row-fill', 'aw-row-own', 'aw-row-own']);
  expect(rowsOf(named)).toEqual(['aw-row-own aw-order-3', 'aw-row-fill aw-order-2', 'aw-tall-48px aw-order-1']);
  expect(rowsOf(even)).toEqual(['aw-row-grow', 'aw-row-fill', 'aw-row-own aw-row-middle']);
  // Its rows come with another class. One with a height of its own does not fill its row, and `100%` is of the row.
  expect(rowsOf(bars)).toEqual(['aw-row-own aw-row-free', 'aw-row-own aw-row-top']);

  // One that comes back moves the others on, and so does one that is put in.
  inOrder[2]!.setAttribute('class', 'back');
  even[0]!.setAttribute('class', 'gone');
  flushPage();
  expect(rowsOf(inOrder)).toEqual(['', 'aw-tall-48px', 'aw-row-fill', 'aw-row-own', 'aw-row-own', 'aw-row-own']);
  expect(rowsOf(even)).toEqual(['', 'aw-row-fill', 'aw-row-own aw-row-middle']);
});

it('gives the field that is typed in, and what it stands in, the classes of :focus', () => {
  const { view } = pageWithView();
  const label = html('label', 'name', view);
  const field = html('input', 'field', label);
  flushPage();
  happen(fake(field), 'focus');
  expect(fake(field).classes).toContain('aw-focus aw-focus-within');
  expect(fake(label).classes).toMatch(/aw-focus-within$/);
  happen(fake(field), 'blur');
  expect(fake(label).classes + fake(field).classes).not.toContain('aw-focus');
});

it('takes a style by the name of its field, as a browser does', () => {
  const { view } = pageWithView();
  const field = html('textarea', '', view);
  const style = field.style as unknown as Record<string, string>;
  style.maxHeight = '40px';
  style.height = 'auto';
  // A height worked out from what Lynx does not say is none, and changes nothing.
  style.height = `${Math.min(field.scrollHeight, 160)}px`;
  expect(field.getAttribute('style')).toBe('max-height: 40px; height: auto;');
  expect(style.maxHeight).toBe('40px');
  style.maxHeight = '';
  expect(field.style.cssText).toBe('height: auto;');
});

it('shows a screenful of a long new list first, and the rest a moment later', async () => {
  const { view } = pageWithView();
  const list = html('ul', '', view);
  for (let index = 0; index < 100; index++) {
    html('li', '', list).appendChild(nativeRuntimeDocument.createTextNode(`Row ${index}`) as never);
  }
  flushPage();
  expect(fake(list).children).toHaveLength(60);
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(fake(list).children).toHaveLength(100);
});

it('gives a list whose scrolling the app follows all its rows at once', () => {
  const { view } = pageWithView();
  const list = html('ul', '', view);
  list.addEventListener('scroll', () => {});
  for (let index = 0; index < 100; index++) {
    html('li', '', list).appendChild(nativeRuntimeDocument.createTextNode(`Row ${index}`) as never);
  }
  flushPage();
  expect(fake(list).children).toHaveLength(100);
});

it('works the styles out again only where the page passes a size of a `@media`', async () => {
  const { stylesDiffer } = await import('../../lynx/styles/style-notes');
  setStyleNotes({ hints: [], attributes: [], places: [], generated: [], breakpoints: [{ of: 'width', at: 760 }], schemes: [] });
  expect(stylesDiffer({ width: 390, height: 900 }, { width: 500, height: 900 })).toBe(false);
  expect(stylesDiffer({ width: 390, height: 900 }, { width: 800, height: 900 })).toBe(true);
  // A phone that is turned.
  expect(stylesDiffer({ width: 300, height: 600 }, { width: 600, height: 300 })).toBe(true);
});

it('knows whether the page is dark by the `color-scheme` its styles give it', async () => {
  const { schemeOfPage } = await import('../../lynx/styles/style-notes');
  const { cssContext, toLynxCss } = await import('../../src/css/lynx-css.ts');
  const css = ":root { color-scheme: light } :root[data-theme='dark'] { color-scheme: dark } @media (prefers-color-scheme: dark) { :root[data-theme='system'] { color-scheme: dark } }";
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const [dark, system] = context.notes.attributes.map(({ className }) => className);
  expect(schemeOfPage([], 'light')).toBe('light');
  expect(schemeOfPage([dark!], 'light')).toBe('dark');
  expect(schemeOfPage([system!], 'light')).toBe('light');
  expect(schemeOfPage([system!], 'dark')).toBe('dark');
});

it('has the look a person chose win over the one of the PC, which a class of the page stands for', async () => {
  const { schemeOfPage } = await import('../../lynx/styles/style-notes');
  const { cssContext, toLynxCss } = await import('../../src/css/lynx-css.ts');
  const { withSchemeOfPage } = await import('../../src/css/css-queries.ts');
  const css = withSchemeOfPage(":root[data-theme='light'] { color-scheme: light } @media (prefers-color-scheme: dark) { :root { color-scheme: dark } }");
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const [light] = context.notes.attributes.map(({ className }) => className);
  const [dark] = context.notes.medias!.map(({ className }) => className);
  expect(schemeOfPage([dark!], 'dark')).toBe('dark');
  expect(schemeOfPage([light!, dark!], 'dark')).toBe('light');
});

it('cancels deferred first-look placement when a list leaves the page', async () => {
  const { view } = pageWithView();
  const list = html('ul', '', view);
  for (let index = 0; index < 100; index++) {
    html('li', '', list).appendChild(nativeRuntimeDocument.createTextNode(`Row ${index}`) as never);
  }
  flushPage();
  expect(fake(list).children).toHaveLength(60);
  // Leaving the page before the 32ms rest timer cancels remaining placement.
  list.remove();
  flushPage();
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(fake(list).children).toHaveLength(60);
  // Back in the page, it has them all.
  view.appendChild(list);
  flushPage();
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(fake(list).children).toHaveLength(100);
});

it('makes the next element of a template as words if the last one came to be, and still a box where a rule asks for one', () => {
  setStyleNotes({
    attributes: [], places: [], generated: [], breakpoints: [], schemes: [],
    hints: [{ classes: ['aw-span'], under: [['flex-parent']], display: 'flex' }],
  });
  const { view } = pageWithView();
  const app = createApplicationRuntime('templates', { document: nativeRuntimeDocument });
  attachNativePage(app, 1);
  // The template does not tell whether there will be words in it.
  const roots = createTemplateCache([['span', ['data-aw-s-abc', '', 'class', 'label'], '']]);
  const label = (words: string, parent: typeof view) => {
    const node = runWithApplicationRuntime(app, () => cloneTemplate(roots));
    const { tag } = fake(node);
    node.childNodes[0]!.data = words;
    parent.appendChild(node);
    flushPage();
    return { node, tag };
  };

  const first = label('Hello', view);
  expect([first.tag, fake(first.node).tag, fake(first.node).classes]).toEqual(['view', 'text', 'aw-html aw-span aw-s-abc label']);
  const second = label('Good morning', view);
  expect([second.tag, fake(second.node).tag]).toEqual(['text', 'text']);
  // One with nothing in it is what the template alone says, whatever the last one was.
  expect(fake(label('', view).node).tag).toBe('view');

  const inFlex = label('Inside', html('div', 'flex-parent', view));
  expect([inFlex.tag, fake(inFlex.node).tag]).toEqual(['text', 'view']);
});

it('runs a handler once for a tap that Lynx tells both a button and the page around it of', () => {
  const { view } = pageWithView();
  const around = html('section', '', view);
  const button = html('button', '', around);
  const heard: string[] = [];
  around.addEventListener('click', () => heard.push('section'));
  button.addEventListener('click', () => heard.push('button'));
  flushPage();
  // The same tap, with the button as its target each time.
  const tap = { target: { uid: fake(button).id }, detail: {} };
  for (const node of [button, around]) {
    for (const listener of fake(node).listeners.tap ?? []) {
      listener(tap);
    }
  }
  expect(heard).toEqual(['button', 'section']);
});

it('does so too when the first handler takes its button off the page', () => {
  const { view } = pageWithView();
  const around = html('section', '', view);
  const item = html('button', '', around);
  let count = 0;
  around.addEventListener('click', () => { count += 1; });
  item.addEventListener('click', () => item.remove());
  flushPage();
  const tap = { target: { uid: fake(item).id }, detail: {} };
  const [first, second] = [item, around].map((node) => [...(fake(node).listeners.tap ?? [])]);
  first!.forEach((listener) => listener(tap));
  second!.forEach((listener) => listener(tap));
  expect(count).toBe(1);
});

it('keeps the list around a swiped row still until the finger is lifted', () => {
  setStyleNotes({ hints: [{ classes: ['scroll'], scroll: 'y' }], attributes: [], places: [], generated: [], breakpoints: [], schemes: [] });
  const { view } = pageWithView();
  const list = html('div', 'scroll', view);
  const row = html('div', 'row', list);
  flushPage();
  row.setPointerCapture(1);
  expect(row.hasPointerCapture(1)).toBe(true);
  expect(fake(list).attributes['enable-scroll']).toBe(false);
  happen(fake(row), 'touchend');
  expect(row.hasPointerCapture(1)).toBe(false);
  expect(fake(list).attributes['enable-scroll']).toBe(true);
});

it('tells of scrolling as a browser does: outside the drawing, once a frame, and only when something moved', async () => {
  const list = html('div', 'list', styled('.list{overflow-y:auto}'));
  let count = 0;
  list.addEventListener('scroll', () => { count += 1; });
  flushPage();
  const scrollTo = (scrollTop: number) => {
    fake(list).listeners.scroll!.forEach((listener) => listener({ detail: { scrollTop, scrollLeft: 0, scrollHeight: 900, scrollWidth: 100 } }));
  };
  scrollTo(40);
  // Lynx sends it while the phone draws. A handler that took a view away then would close the app.
  expect(count).toBe(0);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  scrollTo(40);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(count).toBe(1);

  // Several before the next frame are one, as in a browser.
  scrollTo(50);
  scrollTo(60);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(count).toBe(2);
});

it('gives a finger one number from its press to its lift, whatever Lynx calls it', () => {
  const { view } = pageWithView();
  const row = html('div', 'row', view);
  const numbers: number[] = [];
  for (const event of ['pointerdown', 'pointermove', 'pointerup']) {
    row.addEventListener(event, (heard: unknown) => { numbers.push((heard as { pointerId: number }).pointerId); });
  }
  flushPage();
  // With one finger, Lynx gives a place in its memory, which is another one for each event on Android.
  for (const [name, identifier] of [['touchstart', 549755813000], ['touchmove', 549755813200], ['touchend', 549755813400]] as const) {
    fake(row).listeners[name]!.forEach((listener) => listener({ type: name, target: { uid: fake(row).id }, changedTouches: [{ identifier, clientX: 0, clientY: 0 }] }));
  }
  expect(numbers).toEqual([1, 1, 1]);
});

it('has a copy of the text behind a `<textarea>` on the desktop, which makes its box as tall', () => {
  const { view } = pageWithView();
  stubGlobal('SystemInfo', { platform: 'windows' });
  const field = html('textarea', '', view);
  stubGlobal('SystemInfo', { platform: 'Android' });
  flushPage();
  const box = fake(view).children[0]!;
  const [inside] = box.children;
  const [copy, written] = inside!.children;
  const copied = () => copy!.children[0]!.attributes.text;
  expect(written).toBe(fake(field));
  // An empty line has no height by itself.
  expect(copied()).toBe('x');

  happen(fake(field), 'input', { value: 'Two\nlines' });
  expect(copied()).toBe('Two\nlines');
  field.value = 'A new one\n';
  expect(copied()).toBe('A new one\nx');
  field.value = '';
  expect(copied()).toBe('x');

  // Once a script has it grow, it is never less than its rows.
  field.setAttribute('rows', '3');
  expect(inside!.styles).not.toContain('min-height: 4.5em');
  field.setAttribute('style', 'height: auto; max-height: 160px');
  expect(inside!.styles).toContain('min-height: 4.5em');
});

it('says where the cursor of an HTML field stands, and puts it elsewhere', async () => {
  const { view } = pageWithView();
  const field = html('textarea', '', view);
  field.value = 'Hello';
  flushPage();
  // After the text, as in a browser, until the person puts it elsewhere.
  expect([field.selectionStart, field.selectionEnd]).toEqual([5, 5]);
  happen(fake(field), 'selection', { selectionStart: 1, selectionEnd: 3 });
  expect([field.selectionStart, field.selectionEnd]).toEqual([1, 3]);

  called = [];
  field.setSelectionRange(2, 99);
  expect([field.selectionStart, field.selectionEnd]).toEqual([2, 5]);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(called).toEqual(['setSelectionRange {"selectionStart":2,"selectionEnd":5}']);

  // What is no field has none.
  expect(html('div', '', view).selectionStart).toBeNull();
});

/** A chat of HTML tags in a box that scrolls, and what tells it how large it and its messages are laid out. */
function scroller(className = 'scroll') {
  setStyleNotes({
    attributes: [], places: [], generated: [], breakpoints: [], schemes: [],
    hints: [{ classes: ['scroll'], scroll: 'y' }, { classes: ['across'], scroll: 'x' }],
  });
  const { view } = pageWithView();
  const chat = html('div', className, view);
  html('div', 'column', chat);
  flushPage();
  const content = fake(chat).children[0]!;
  return {
    chat,
    isShownAt: () => fake(chat).attributes['initial-scroll-offset'],
    lay: (height: number, inside: number) => {
      happen(content, 'layoutchange', { width: 300, height: inside });
      happen(fake(chat), 'layoutchange', { width: 300, height });
    },
  };
}

/** Waits for the timers set by now, and for those that they set in turn: equal ones come in the order they were set. */
async function nextTimers(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  }
}

it('has a chat that is scrolled to its end drawn there at once', async () => {
  const { chat, isShownAt, lay } = scroller();
  lay(500, 2000);
  chat.scrollTo({ top: chat.scrollHeight });
  flushPage();
  // Lynx's own `scrollTo` comes only after the first drawing.
  expect([isShownAt(), called]).toEqual([1500, []]);
  // Before it is drawn, a bar beside it leaves and a photo gets its height.
  lay(600.5, 2000);
  expect(isShownAt()).toBe(1399);
  lay(600.5, 2300);
  expect(isShownAt()).toBe(1699);

  await nextTimers();
  expect(called).toEqual(['scrollTo {"offset":1699.5,"smooth":false}']);
  // From then on it is where the person has it.
  expect(isShownAt()).toBe(0);
  lay(600.5, 2600);
  expect(isShownAt()).toBe(0);
});

it('takes a chat to its end that asked for its height before it was laid out', async () => {
  const { chat, isShownAt, lay } = scroller();
  chat.scrollTop = chat.scrollHeight;
  lay(500, 2000);
  expect(isShownAt()).toBe(1500);
  await nextTimers();
  expect(called).toEqual(['scrollTo {"offset":1500,"smooth":false}']);
});

it('keeps to the place in the middle that an app asks for', async () => {
  const { chat, isShownAt, lay } = scroller();
  lay(500, 2000);
  const before = chat.scrollHeight;
  // Older messages came in above.
  lay(500, 2700);
  chat.scrollTop += chat.scrollHeight - before;
  flushPage();
  expect(isShownAt()).toBe(700);
  await nextTimers();
  expect(called).toEqual(['scrollTo {"offset":700,"smooth":false}']);

  // One that has not asked how tall it is has no layout to correct, and goes the plain way.
  lay(500, 2700);
  called = [];
  chat.scrollTop = 300;
  flushPage();
  expect(isShownAt()).toBe(0);
  await nextTimers();
  expect(called).toEqual(['scrollTo {"offset":300,"smooth":false}']);
});

it('scrolls a row sideways as far as it is asked, however tall it is', async () => {
  const { chat, lay } = scroller('across');
  lay(100, 100);
  chat.scrollTo({ left: 240 });
  await nextTimers();
  expect(called).toEqual(['scrollTo {"offset":240,"smooth":false}']);
});

it('tells a `ResizeObserver` of a size once Lynx is done with the layout, and before it draws', async () => {
  const { chat } = scroller();
  const { ResizeObserver } = await import('../../lynx/window/observers/resize-observer');
  await nextTimers();
  const heights: number[] = [];
  let isInFlush = false;
  new ResizeObserver(([entry]) => {
    expect(isInFlush).toBe(false);
    heights.push(entry!.contentRect.height);
  }).observe(chat);
  await nextTimers();

  duringFlush = () => {
    isInFlush = true;
    happen(fake(chat), 'layoutchange', { width: 300, height: 480 });
    isInFlush = false;
  };
  flushPage();
  duringFlush = () => {};
  // Android is still placing the boxes of that layout.
  expect(heights).toEqual([]);
  await nextTimers();
  expect(heights).toEqual([480]);
});

it('changes nothing for a size it hears of until the layout that told of it is done', async () => {
  // A box in a grid has a height from its ratio, and a grid as many columns as fit. Android tells of both sizes while it
  // places the boxes. Changed right there, the boxes below stayed where they were, over what had grown.
  const css = '.fits{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(100px,1fr))}.photo{aspect-ratio:2}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const grid = html('div', 'fits', view);
  const photo = html('div', 'photo', grid);
  flushPage();
  await nextTimers();
  const before = [fake(grid).styles, fake(photo).styles];

  duringFlush = () => {
    duringFlush = () => {};
    happen(fake(grid), 'layoutchange', { width: 320, height: 90 });
    happen(fake(photo), 'layoutchange', { width: 100, height: 0 });
    expect([fake(grid).styles, fake(photo).styles]).toEqual(before);
  };
  flushPage();
  expect([fake(grid).styles, fake(photo).styles]).toEqual(before);

  await nextTimers();
  expect(fake(grid).styles).toContain('repeat(3, 1fr)');
  expect(fake(photo).styles).toContain('height: 50px');
});

it('marks what stands after an element as its style asks, and again as that one changes', () => {
  const css = 'input:checked + .chip{color:red}.on ~ p{color:blue}.a + .b::before{content:"x"}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const box = html('div', 'box', view);
  const [first, one, second, two, last] = [
    html('input', '', box), html('div', 'chip', box), html('input', '', box), html('div', 'chip', box), html('p', '', box),
  ];
  first.setAttribute('type', 'radio');
  second.setAttribute('type', 'radio');
  flushPage();
  const marked = () => [one, two, last].map((node) => (/aw-next-\d/.exec(fake(node).classes) ?? [''])[0]);
  expect(marked()).toEqual(['', '', '']);

  // The chosen size is filled, and the one chosen before is not.
  first.setAttribute('checked', '');
  flushPage();
  expect(marked()).toEqual(['aw-next-0', '', '']);
  first.removeAttribute('checked');
  second.setAttribute('checked', '');
  flushPage();
  expect(marked()).toEqual(['', 'aw-next-0', '']);

  // All after it, however far, and no longer once it has left.
  one.className = 'chip on';
  flushPage();
  expect(marked()).toEqual(['', 'aw-next-0', 'aw-next-1']);
  one.remove();
  flushPage();
  expect(marked().slice(1)).toEqual(['aw-next-0', '']);

  // What the style puts in one has the class too.
  html('div', 'a', box);
  const after = html('div', 'b', box);
  flushPage();
  expect(fake(after).classes).toContain('aw-next-2');
  const words = after.shownNodes.find((node) => node.isGenerated);
  expect(fake(words!).classes).toContain('aw-next-2--before');
});

it('finds a radio button by a value that code gave it, but not a text field by what was typed', () => {
  const { view } = pageWithView();
  const [eco, field] = [html('input', '', view), html('input', '', view)];
  eco.setAttribute('type', 'radio');
  flushPage();
  expect(eco.value).toBe('on');
  Object.assign(eco, { value: 'eco' });
  Object.assign(field, { value: 'eco' });
  expect(view.querySelectorAll('input[value=eco]')).toEqual([eco]);
  eco.setAttribute('value', 'sport');
  expect(eco.value).toBe('sport');
});

it('gives the number of a slider and of a number field, as bind asks for it', () => {
  const { view } = pageWithView();
  const [slider, field, box, words] = [html('input', '', view), html('input', '', view), html('input', '', view), html('p', '', view)];
  for (const [name, value] of Object.entries({ type: 'range', min: '0', max: '5', value: '4' })) {
    slider.setAttribute(name, value);
  }
  field.setAttribute('type', 'number');
  field.setAttribute('max', '10');
  box.setAttribute('type', 'checkbox');
  flushPage();

  expect(slider.valueAsNumber).toBe(4);
  slider.value = 0;
  expect(slider.valueAsNumber).toBe(0);
  expect(field.valueAsNumber).toBeNaN();
  expect(words.valueAsNumber).toBeUndefined();

  // A half-typed number is none yet, and `setNumberValue` leaves it alone while the field has the focus.
  field.value = '-';
  expect([field.valueAsNumber, field.validity!.badInput, field.validity!.valid, field.matches(':focus')]).toEqual([NaN, true, false, false]);
  field.value = '1.50';
  expect([field.valueAsNumber, field.validity!.valid]).toEqual([1.5, true]);
  field.valueAsNumber = 12;
  expect([field.value, field.validity!.rangeOverflow]).toEqual(['12', true]);

  Object.assign(box, { checked: true });
  field.setAttribute('disabled', '');
  expect([view.querySelectorAll('input:checked'), view.querySelectorAll('input:disabled')]).toEqual([[box], [field]]);
});

/** The words a `<select>` shows. */
const wordsOf = (select: { element?: unknown }) => fake(select).children[0]!.children[0]!.attributes['text'];

/** A `<select>` with these options, each named by its value. */
function selectOf(attributes: Record<string, string>, values: readonly string[], marked: readonly string[] = []) {
  return made('select', attributes, ...values.map((value) => made('option', { value, ...(marked.includes(value) ? { selected: '' } : {}) }, value.toUpperCase())));
}

it('takes several options of a <select multiple>, in a list that stays open', () => {
  const { page, view } = pageWithView();
  const select = selectOf({ name: 'days', multiple: '' }, ['mo', 'tu', 'we'], ['tu']);
  const form = made('form', {}, select);
  view.appendChild(form);
  flushPage();
  expect([select.type, select.value, wordsOf(select)]).toEqual(['select-multiple', 'tu', 'TU']);

  const heard: string[] = [];
  for (const type of ['input', 'change']) {
    select.addEventListener(type, () => { heard.push(`${type} ${select.selectedOptions!.map(({ value }) => value).join('+')}`); });
  }
  select.field!.press();
  const layer = fake(page).children.at(-1)!;
  const rows = layer.children[0]!.children;
  const marks = () => rows.map(({ children }) => children[1]!.classes.includes('aw-sheet-marked'));
  expect(marks()).toEqual([false, true, false]);
  happen(rows[2]!, 'tap');
  happen(rows[1]!, 'tap');
  happen(rows[0]!, 'tap');
  expect(heard).toEqual(['input tu+we', 'change tu+we', 'input we', 'change we', 'input mo+we', 'change mo+we']);
  expect([marks(), wordsOf(select)]).toEqual([[true, false, true], 'MO, WE']);
  expect(fake(page).children).toContain(layer);
  expect(form.formEntries()).toEqual([['days', 'mo'], ['days', 'we']]);
  expect(closeLayer()).toBe(true);

  // As the runtime writes an array, and as the app may write one value.
  select.options!.forEach((option) => { option.selected = option.value === 'tu'; });
  expect([select.value, select.selectedIndex, wordsOf(select)]).toEqual(['tu', 1, 'TU']);
  select.value = 'we';
  expect(form.formEntries()).toEqual([['days', 'we']]);
  select.selectedIndex = -1;
  expect([select.value, wordsOf(select), form.formEntries()]).toEqual(['', '', []]);
  form.reset();
  expect(wordsOf(select)).toBe('TU');
});

it('has a <select> stand on the option a browser would', () => {
  const { page, view } = pageWithView();
  const select = selectOf({}, ['a', 'b', 'c']);
  view.appendChild(select);
  const stands = () => [select.value, select.selectedIndex, wordsOf(select)];
  expect(stands()).toEqual(['a', 0, 'A']);

  // A value of none of them, which one that comes later may have.
  select.value = 'd';
  expect(stands()).toEqual(['', -1, '']);
  const late = made('option', { value: 'd' }, 'D');
  select.appendChild(late);
  expect(stands()).toEqual(['d', 3, 'D']);

  // Picked by the person: from none, too, which is a change.
  let changes = 0;
  select.addEventListener('change', () => { changes++; });
  select.selectedIndex = -1;
  select.field!.press();
  happen(fake(page).children.at(-1)!.children[0]!.children[0]!, 'tap');
  expect([changes, ...stands()]).toEqual([1, 'a', 0, 'A']);

  // The one chosen leaves, and it goes back to the first.
  select.value = 'b';
  select.options![1]!.remove();
  expect(stands()).toEqual(['a', 0, 'A']);

  // One that cannot be chosen is passed over, and is sent by no form.
  select.options![0]!.setAttribute('disabled', '');
  expect(stands()).toEqual(['c', 1, 'C']);
  select.options![0]!.removeAttribute('disabled');

  // Marked before it came, or afterwards.
  const marked = made('option', { value: 'e' }, 'E');
  marked.selected = true;
  select.appendChild(marked);
  expect(stands()).toEqual(['e', 3, 'E']);
  marked.selected = false;
  expect(stands()).toEqual(['a', 0, 'A']);
  // The attribute is only where it starts: it counts for one that nobody has touched.
  select.options![1]!.setAttribute('selected', '');
  expect(stands()).toEqual(['a', 0, 'A']);
  const fresh = made('option', { value: 'f' }, 'F');
  select.appendChild(fresh);
  select.options![0]!.selected = false;
  fresh.setAttribute('selected', '');
  expect(stands()).toEqual(['f', 4, 'F']);
  expect(select.options!.filter(({ selected }) => selected)).toEqual([fresh]);
});

it('has a setter for each property that the runtime writes', async () => {
  // Without one it is a field that nobody reads, and nothing says so.
  const source = await Bun.file(new URL('../../../runtime/src/dom-props.ts', import.meta.url)).text();
  const names = [.../HTML_PROPERTIES = new Set\(\[([^\]]+)\]/.exec(source)![1]!.matchAll(/'(\w+)'/g)].map(([, name]) => name!);
  expect(names).toContain('required');
  const hasSetter = (name: string) => {
    for (let one: object | null = NativeNode.prototype; one !== null; one = Object.getPrototypeOf(one) as object | null) {
      if (Object.getOwnPropertyDescriptor(one, name)?.set !== undefined) {
        return true;
      }
    }
    return false;
  };
  expect(names.filter((name) => !hasSetter(name))).toEqual([]);
});

it('takes what compiled code writes as a property', () => {
  const { view } = pageWithView();
  const [field, words] = [html('input', '', view), html('p', '', view)];
  flushPage();
  for (const [name, attribute] of [['required', 'required'], ['readOnly', 'readonly'], ['multiple', 'multiple'], ['controls', 'controls']] as const) {
    Object.assign(field, { [name]: true });
    expect([field.hasAttribute(attribute), field[name]]).toEqual([true, true]);
    Object.assign(field, { [name]: undefined });
    expect([field.hasAttribute(attribute), field[name]]).toEqual([false, false]);
  }
  field.readOnly = true;
  expect(fake(field).attributes['readonly']).toBe(true);
  expect([words.options, words.selected, words.selectedIndex]).toEqual([undefined, undefined, undefined]);
});

it('writes the gradients of the page itself for the size of the window', async () => {
  const css = 'body{background-image:linear-gradient(90deg,red 40px,blue 40px)}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  // As a phone has it: the page first, then the styles, and its size at last.
  const { page } = pageWithView();
  setStyleNotes(context.notes);
  liveStyles!.renew();
  setPageSize(400, 800);
  happen(fake(page), 'layoutchange', { width: 400, height: 800 });
  await nextTimers();
  expect(fake(page).styles).toContain('--aw-image-0: linear-gradient(90deg, red 10%, blue 10%);');
});

/** The page with some CSS of an app whose code has `rotate` and variables in it. */
function styled(css: string) {
  const [written] = movesTogether([css], 'style: "rotate: 4deg; transform: none"');
  const context = cssContext([written!]);
  toLynxCss(written!, context);
  setStyleNotes(context.notes);
  return pageWithView().view;
}

it('works out the sums with a variable for each element, and again as that changes', async () => {
  const view = styled('.list{--i:1}.a{opacity:calc(var(--i) * .2)}.dark{--i:3}');
  const list = html('div', 'list', view);
  const a = html('i', 'a', list);
  flushPage();
  expect(fake(a).styles).toContain('--aw-sum-0: 0.2;');
  list.setAttribute('class', 'list dark');
  flushPage();
  expect(fake(a).styles).toContain('--aw-sum-0: 0.6;');
  list.setAttribute('style', '--i: 4');
  flushPage();
  expect(fake(a).styles).toContain('--aw-sum-0: 0.8;');
  a.setAttribute('style', '--i: 2; width: calc(var(--i) * 10px); opacity: calc(var(--i) * .5)');
  flushPage();
  expect(fake(a).styles).toContain('--aw-sum-0: 0.4;');
  expect(fake(a).styles).toContain('opacity: 1');
  // One without a sum has nothing of it.
  expect(fake(list).styles).not.toContain('--aw-sum');
});

it('works out a sum that a variable holds, where that is set', () => {
  const view = styled(':root{--i:1;--far:calc(var(--i) * 1s)}.row{--delay:calc(var(--i) * 80ms)}.a{animation-delay:var(--delay)}.b{animation-delay:var(--far)}');
  const row = html('div', 'row', view);
  row.setAttribute('style', '--i: 2');
  const [a, b] = [html('i', 'a', row), html('i', 'b', row)];
  // As in a browser, `--delay` is made at the row and not here.
  a.setAttribute('style', '--i: 9');
  flushPage();
  expect(fake(a).styles).toContain('--aw-sum-0: 160ms;');
  expect(fake(b).styles).toContain('--aw-sum-1: 1000ms;');
  row.setAttribute('style', '--i: 3');
  flushPage();
  expect(fake(a).styles).toContain('--aw-sum-0: 240ms;');
});

it('works out every sum in an own style that Lynx has nothing for', () => {
  const view = styled('.a{color:red}');
  const styles = (style: string) => {
    const node = html('i', 'a', view);
    node.setAttribute('style', style);
    flushPage();
    return fake(node).styles;
  };
  expect(styles('--a: 30deg; opacity: sin(var(--a))')).toContain('opacity: 0.5');
  expect(styles('animation-delay: calc(2 * 80ms)')).toContain('animation-delay: 160ms');
  expect(styles('opacity: abs(-0.5)')).toContain('opacity: 0.5');
  expect(styles('--i: 2; --d: calc(var(--i) * 80ms); animation-delay: var(--d)')).toContain('animation-delay: 160ms');
  expect(styles('--ink: 1 2 3; color: rgb(var(--ink) / calc(1 / 2))')).toContain('color: rgb(var(--ink) / 0.5)');
  // Lynx knows these.
  expect(styles('width: calc(100% - 4px); opacity: var(--o)')).toContain('width: calc(100% - 4px); opacity: var(--o)');
});

it('works them out again for an element that comes back, and for one that moves', () => {
  const view = styled('.list{--i:1}.dark{--i:3}.a{opacity:calc(var(--i) * .2)}');
  const [list, dark] = [html('div', 'list', view), html('div', 'dark', view)];
  const box = html('div', '', list);
  const a = html('i', 'a', box);
  flushPage();
  list.removeChild(box);
  flushPage();
  list.appendChild(box);
  flushPage();
  list.setAttribute('style', '--i: 4');
  flushPage();
  expect(fake(a).styles).toContain('--aw-sum-0: 0.8;');
  dark.appendChild(box);
  flushPage();
  expect(fake(a).styles).toContain('--aw-sum-0: 0.6;');
});

it('counts the last of two styles that say the same', () => {
  const view = styled('.a{color:red}');
  const a = html('div', 'a', view);
  a.setAttribute('style', 'display: none; display: flex');
  expect(a.isUnshown).toBeFalse();
  a.setAttribute('style', 'display: flex; display: none !important');
  expect(a.isUnshown).toBeTrue();
});

it('has what a class says with !important count over the other classes and over an own style', () => {
  const view = styled('.off{display:none!important}.row{display:flex;flex-direction:column}.flat{flex-direction:row!important}.lies{position:absolute!important;top:4px;left:9px!important}');
  const [off, both, row, lies] = [html('div', 'off row', view), html('div', 'off', view), html('div', 'flat row', view), html('div', 'lies', view)];
  both.setAttribute('style', 'display: flex');
  row.setAttribute('style', 'color: red');
  lies.setAttribute('style', 'position: static; left: 3px');
  flushPage();
  expect([off.isUnshown, both.isUnshown]).toEqual([true, true]);
  expect(hintsOf(row).column).toBeFalse();
  expect(isApart(lies)).toBeTrue();
  // Without one, an own style counts over a class.
  row.setAttribute('style', 'display: block');
  expect(hintsOf(row).display).toBe('block');
});

it('keeps two sets of classes apart that differ in !important alone', () => {
  const view = styled('.a{display:flex}.b{display:flex!important}');
  const [a, b] = [html('div', 'a', view), html('div', 'b', view)];
  a.setAttribute('style', 'display: none');
  b.setAttribute('style', 'display: none');
  expect([a.isUnshown, b.isUnshown]).toEqual([true, false]);
});

it('takes a priority with an own style, and has one with it count over one after it without', () => {
  const view = styled('.a{width:9px}');
  const a = html('div', 'a', view);
  a.style.setProperty('width', '50px', 'important');
  expect([a.style.cssText, a.style.getPropertyValue('width'), a.style.getPropertyPriority('width')]).toEqual(['width: 50px !important;', '50px', 'important']);
  expect(a.style.removeProperty('width')).toBe('50px');
  a.style.cssText = 'height: 4px !important; height: 7px; top: 1px';
  expect([a.style.getPropertyValue('height'), a.style.getPropertyPriority('top')]).toEqual(['4px', '']);
});

it('gives Lynx something in the place of an own style with !important that is gone', () => {
  // Given nothing, it kept what had been there (`lynx/styles/show-style.ts`).
  const view = styled('.a{width:9px}');
  const a = html('div', 'a', view);
  a.setAttribute('style', 'width: 50px !important');
  a.removeAttribute('style');
  expect(fake(a).styles.trim()).toBe('--aw-none: 0;');
  a.setAttribute('style', 'width: 50px');
  a.removeAttribute('style');
  expect(fake(a).styles.trim()).toBe('');
});

it('gives Lynx nothing where an own style is set to what it is', () => {
  const a = html('div', 'a', styled('.a{width:9px}'));
  const given: string[] = [];
  stubGlobal('__SetInlineStyles', (_: unknown, styles: string) => { given.push(styles.trim()); });
  for (const width of ['40%', '40%', '50%', '40%']) a.style.setProperty('width', width);
  expect(given).toEqual(['width: 40%;', 'width: 50%;', 'width: 40%;']);
});

it('has the style object say what the attribute was set to since', () => {
  const view = styled('.a{width:9px}');
  const a = html('div', 'a', view);
  a.style.setProperty('width', '5px');
  a.setAttribute('style', 'height: 3px');
  expect([a.style.getPropertyValue('width'), a.style.getPropertyValue('height')]).toEqual(['', '3px']);
  a.style.setProperty('top', '1px');
  expect(a.getAttribute('style')).toBe('height: 3px; top: 1px;');
});

it('tells an animation of the transform that an element has itself', () => {
  const view = styled('.a{animation:pop 1s}.c{animation-name:pop;animation-duration:1s}.b{rotate:3deg}@keyframes pop{from{scale:0}}');
  const [a, b, c] = [html('i', 'a', view), html('i', 'b', view), html('i', 'c', view)];
  a.setAttribute('style', 'transform: translateX(8px)');
  c.setAttribute('style', 'transform: translateX(8px)');
  b.setAttribute('style', 'color: red');
  flushPage();
  expect(fake(a).styles).toMatch(/--aw-transform-\d+: translateX\(8px\);/);
  expect(fake(c).styles).toMatch(/--aw-transform-\d+: translateX\(8px\);/);
  expect(fake(b).styles).not.toContain('--aw-');
});

it('works out the variables in the frames of an animation, and has the element drawn by itself', () => {
  const view = styled('.list{--i:1}.a{opacity:calc(var(--i) * .2)}');
  const list = html('div', 'list', view);
  const a = html('i', 'a', list);
  list.setAttribute('style', '--i: 4');
  flushPage();
  const sent: unknown[][] = [];
  Object.assign(globalThis, { __ElementAnimate: (_element: unknown, args: unknown[]) => sent.push(args) });
  a.animate([{ opacity: 0 }, { opacity: 'calc(var(--i) * 0.2)' }], 100).cancel();
  expect(sent[0]![2]).toEqual({ '0%': { opacity: 0 }, '100%': { opacity: '0.8' } });
  expect(fake(a).attributes['flatten']).toBeUndefined();
  a.animate({ transform: ['none', 'rotate(calc(var(--i) * 1deg))'] }, 100).cancel();
  expect(sent[2]![2]).toMatchObject({ '100%': { transform: 'rotate(4deg)' } });
  expect(fake(a).attributes['flatten']).toBe(false);
});

it('sums up how an element is moved by its classes and by its own style', () => {
  const view = styled('.a{scale:.5}.a.on{scale:2}');
  const a = html('i', 'a', view);
  a.setAttribute('style', 'rotate: 10deg');
  flushPage();
  expect(fake(a).styles).toContain('--aw-rotate-0: rotate(10deg);');
  expect(fake(a).styles).not.toContain('transform');
  // Lynx keeps the last value of a variable that is taken away, so it is said again.
  a.setAttribute('style', '');
  flushPage();
  expect(fake(a).styles).toContain('--aw-rotate-0: rotate(0deg);');
  // Only with a `transform` of its own, one that no rule moves is as ever.
  const b = html('i', 'b', view);
  b.setAttribute('style', 'rotate: 10deg');
  flushPage();
  expect(fake(b).styles).toContain('transform: rotate(10deg);');
});

it('writes the gradients that depend on the size of the box, once that is laid out', async () => {
  // The lines of a drawing board, ten across. Lynx takes no length there, and left the whole gradient out.
  const css = '.lines{background-image:linear-gradient(to right,var(--ink) 1px,transparent 1px);background-size:10% 10%}.wide{background-size:50% 10%}:root{--ink:#ccc}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const lines = html('div', 'lines', view);
  flushPage();
  await nextTimers();
  expect(fake(lines).styles).toContain('--aw-image-0: none;');
  const laidOut = async (width: number, height: number) => {
    happen(fake(lines), 'layoutchange', { width, height });
    await nextTimers();
    flushPage();
  };
  await laidOut(200, 100);
  expect(fake(lines).styles).toContain('--aw-image-0: linear-gradient(to right, #ccc 5%, transparent 5%); --aw-image-0-size: 10% 10%;');
  await laidOut(400, 100);
  expect(fake(lines).styles).toContain('#ccc 2.5%');
  // The size that another rule gives, and the element's own `style`.
  lines.setAttribute('class', 'lines wide');
  flushPage();
  expect(fake(lines).styles).toContain('#ccc 0.5%');
  lines.setAttribute('style', 'background-size: 20px 20px');
  flushPage();
  expect(fake(lines).styles).toContain('#ccc 5%');
  lines.setAttribute('class', '');
  lines.setAttribute('style', '');
  flushPage();
  expect(fake(lines).styles).not.toContain('--aw-image');

  lines.setAttribute('style', 'color: red; background: radial-gradient(circle at 0 0, red 10px, blue 10px); --at: 3');
  flushPage();
  await nextTimers();
  await laidOut(30, 40);
  expect(fake(lines).styles).toContain('color: red; --at: 3; background-color: transparent; background-image: radial-gradient(circle 50px at 0% 0%, red 20%, blue 20%)');
});

it('writes the gradients of a mask, by itself and beside those of the background', async () => {
  // The size that another rule gives the background is not the mask's.
  const css = '.fade{mask-image:linear-gradient(to bottom,black calc(100% - 20px),transparent)}.lines{background-image:linear-gradient(red 1px,blue 1px)}.small{background-size:10px 10px}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const list = html('div', 'fade lines small', view);
  const own = html('div', '', view);
  own.setAttribute('style', 'color: red; -webkit-mask-image: linear-gradient(to right, black 50px, transparent); background: linear-gradient(red 10px, blue)');
  flushPage();
  await nextTimers();
  for (const node of [list, own]) {
    happen(fake(node), 'layoutchange', { width: 100, height: 200 });
  }
  await nextTimers();
  flushPage();
  expect(fake(list).styles).toContain('linear-gradient(to bottom, black 90%, transparent 100%)');
  expect(fake(list).styles).toContain('linear-gradient(red 10%, blue 10%)');
  expect(fake(own).styles).toContain('color: red; background-color: transparent; background-image: linear-gradient(red 5%, blue 100%);');
  expect(fake(own).styles).toContain('; mask-image: linear-gradient(to right, black 50%, transparent 100%)');
  expect(fake(own).styles).not.toContain('-webkit-');

  // How two go together is said for Android too, also where Lynx draws both as they are.
  own.setAttribute('style', 'mask: linear-gradient(black, black) content-box exclude, linear-gradient(black, black)');
  flushPage();
  expect(fake(own).styles).toContain('mask-composite: exclude, add');
  expect(fake(own).styles).toMatch(/mask-clip: (?:content-box, border-box, ){5}border-box, border-box;?$/);
});

it('has an HTML box blur what is behind it, wherever the page is scrolled to', () => {
  const css = 'header{position:sticky;top:0;backdrop-filter:blur(10px)}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const named: string[] = [];
  stubGlobal('__SetID', (_element: FakeElement, id: string) => { named.push(id); });
  const { view } = pageWithView();
  const header = html('header', '', view);
  const main = html('main', '', view);
  flushPage();
  expect(fake(header)).toMatchObject({ tag: 'blur-view', attributes: { 'blur-radius': '10px', 'android-capture-target': named[0] } });
  expect(fake(main).tag).toBe('view');
});

it('gives a field with `autofocus` the focus as it comes, once, and not while the person is in another', async () => {
  const wait = () => new Promise((resolve) => { setTimeout(resolve, 5); });
  const { view } = pageWithView();
  const search = NativeNode.element('input', 0);
  search.setAttribute('autofocus', '');
  // Copied from a template, it is on no page yet.
  await wait();
  expect(called).toEqual([]);

  const first = NativeNode.element('input', 0);
  first.setAttribute('autofocus', '');
  view.appendChild(first);
  // The focus is asked for a few turns later, which is longer on a busy computer.
  for (let turn = 0; turn < 100 && called.length === 0; turn++) await wait();
  expect(called).toEqual(['focus {}']);
  // Another Lynx element for the same field.
  first.setAttribute('type', 'password');
  await wait();
  expect(called).toHaveLength(1);

  happen(fake(first), 'focus');
  const second = NativeNode.element('textarea', 0);
  second.setAttribute('autofocus', '');
  view.appendChild(second);
  await wait();
  expect(called).toHaveLength(1);
  happen(fake(first), 'blur');
});

it('sends a form on Enter, as its button does', () => {
  const { view } = pageWithView();
  const form = html('form', '', view);
  const field = html('input', '', form);
  const button = html('button', '', form);
  const heard: unknown[] = [];
  form.addEventListener('submit', ((event: SubmitEvent) => heard.push(event.submitter)) as never);
  happen(fake(field), 'confirm', { value: 'KQ7X' });
  expect(heard).toEqual([button]);
});

it('tells of a change on Enter, before the form is sent, and not again as the field is left', () => {
  const { view } = pageWithView();
  const form = html('form', '', view);
  const field = html('input', '', form);
  const heard: string[] = [];
  for (const type of ['keydown', 'change', 'submit']) {
    form.addEventListener(type, () => { heard.push(type); });
  }
  happen(fake(field), 'focus');
  happen(fake(field), 'input', { value: 'KQ7X' });
  happen(fake(field), 'confirm', { value: 'KQ7X' });
  expect(heard).toEqual(['keydown', 'change', 'submit']);
  happen(fake(field), 'confirm', { value: 'KQ7X' });
  happen(fake(field), 'blur');
  expect(heard).toEqual(['keydown', 'change', 'submit', 'keydown', 'submit']);
});

it('gives a field the focus back that the desktop takes on Enter, and tells the app nothing of it', async () => {
  stubGlobal('SystemInfo', { platform: 'windows' });
  const { view } = pageWithView();
  const field = html('input', '', view);
  const heard: string[] = [];
  for (const type of ['focus', 'blur', 'focusin', 'focusout']) {
    field.addEventListener(type, () => { heard.push(type); });
  }
  const called: string[] = [];
  stubGlobal('__InvokeUIMethod', (_element: unknown, method: string, _parameters: unknown, answered: (answer: { code: number }) => void) => {
    called.push(method);
    happen(fake(field), method);
    answered({ code: 0 });
  });
  happen(fake(field), 'focus');
  expect(heard).toEqual(['focus', 'focusin']);

  // The desktop's Lynx: `confirm`, and `blur` in the same step.
  happen(fake(field), 'confirm', { value: '' });
  happen(fake(field), 'blur');
  expect(called).toEqual(['focus']);
  expect(heard).toEqual(['focus', 'focusin']);
  expect(field.typing).toBe('here');

  // The person leaves it a moment later, or the engine kept the focus and they leave it then.
  happen(fake(field), 'confirm', { value: '' });
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  happen(fake(field), 'blur');
  expect(called).toEqual(['focus']);
  expect(heard).toEqual(['focus', 'focusin', 'blur', 'focusout']);

  // A phone's field keeps it: a `blur` there is one that a handler asked for.
  stubGlobal('SystemInfo', { platform: 'Android' });
  happen(fake(field), 'confirm', { value: '' });
  happen(fake(field), 'blur');
  expect(called).toEqual(['focus']);
});

it('gives a field at least the height of its text, so that it can be as tall as the button beside it', () => {
  const css = '.own{padding:10px 12px}.least{padding:10px;min-height:60px}.fixed{height:44px}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const styles = (tag: string, name: string, style?: string) => {
    const field = html(tag, name, view);
    if (style !== undefined) {
      field.setAttribute('style', style);
    }
    flushPage();
    return fake(field).styles;
  };
  expect(styles('input', '')).toBe('height: auto; min-height: 1.8em; ');
  expect(styles('input', 'own')).toBe('height: auto; min-height: calc(1.4em + 10px + 10px + 2px); ');
  expect(styles('input', 'least')).toBe('height: calc(1.4em + 10px + 10px + 2px); ');
  expect(styles('input', 'fixed')).toBe('');
  expect(styles('input', '', 'height: 20px')).toBe('height: 20px');
  // This one would grow with what is typed.
  expect(styles('textarea', 'own')).toBe('height: calc(3em + 10px + 10px + 2px); ');

  // The desktop's would have no end without a height.
  stubGlobal('SystemInfo', { platform: 'windows' });
  expect(styles('input', 'own')).toBe('height: calc(1.4em + 10px + 10px + 2px); ');
});

it('makes a field with a thicker border that much taller, as the letters are cut off below otherwise', () => {
  const css = '.card{border:1px solid #ddd}.ring{padding:12px 16px;border:2px solid #ddd}.bare{border:solid red}.under{border-width:0 0 4px}.ring.thin{border-width:1px}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  // Nothing is noted of a border of a pixel that takes nothing back.
  expect(context.notes.hints.find(({ classes }) => classes[0] === 'card')).toEqual({ classes: ['card'], boxed: true });
  const { view } = pageWithView();
  const styles = (tag: string, name: string) => {
    const field = html(tag, name, view);
    flushPage();
    return fake(field).styles;
  };
  expect(styles('textarea', 'ring')).toBe('height: calc(3em + 12px + 12px + 2px + 2px); ');
  expect(styles('input', 'ring')).toBe('height: auto; min-height: calc(1.4em + 12px + 12px + 2px + 2px); ');

  stubGlobal('SystemInfo', { platform: 'windows' });
  expect(styles('input', 'ring')).toBe('height: calc(1.4em + 12px + 12px + 2px + 2px); ');
  expect(styles('input', 'ring thin')).toBe('height: calc(1.4em + 12px + 12px + 1px + 1px); ');
  expect(styles('input', 'bare')).toBe('height: calc(1.4em + 2px + 2px + 3px + 3px); ');
  expect(styles('input', 'under')).toBe('height: calc(1.4em + 2px + 2px + 0px + 4px); ');
  expect(styles('input', 'card')).toBe('');
});

it('shows a field in the letters that text-transform asks for, and keeps what was typed', () => {
  const css = '.codes{text-transform:uppercase}.plain{text-transform:none}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  const { view } = pageWithView();
  const box = html('div', 'codes', view);
  const field = html('input', '', box);
  field.setAttribute('placeholder', 'ab12');
  flushPage();
  happen(fake(field), 'input', { value: 'kq7x' });
  expect(fake(field).attributes).toMatchObject({ letters: 'uppercase', placeholder: 'AB12' });
  expect(field.value).toBe('kq7x');
  expect(field.getAttribute('placeholder')).toBe('ab12');
  field.setAttribute('placeholder', 'code');
  flushPage();
  expect(fake(field).attributes.placeholder).toBe('CODE');

  box.setAttribute('class', 'plain');
  flushPage();
  expect(fake(field).attributes).toMatchObject({ letters: 'none', placeholder: 'code' });
});

it('has a head for what code puts there, and finds it again', async () => {
  stubGlobal('__MAIN_THREAD__', true);
  stubGlobal('matchMedia', () => ({ matches: false }));
  await import('../../lynx/window/document-elements');
  const { pageDocument } = await import('../../lynx/window/document');
  pageWithView();
  const page = pageDocument as unknown as Document;
  const before = page.querySelectorAll('meta').length;
  const meta = page.createElement('meta');
  meta.name = 'theme-color';
  page.head.appendChild(meta);
  // As packages do with rules of their own. They stay a text.
  const style = page.createElement('style');
  style.innerHTML = '.toast { color: red }';
  page.head.append(style);
  expect([before, page.querySelectorAll('meta').length, page.querySelector('meta[name="theme-color"]') === meta]).toEqual([0, 1, true]);
  expect([style.textContent, page.head.children.length, page.body.contains(meta)]).toEqual(['.toast { color: red }', 2, false]);
  page.head.replaceChildren();
});

it('keeps a box a layer once it was one, where what is in it has different levels', () => {
  const view = styled('.faded{opacity:.5}.one{z-index:2}.two{z-index:1}.menu{z-index:9}.badge{z-index:9}');
  const layerFor = (node: InstanceType<typeof NativeNode>) => fake(node).styles.includes('z-index: 0');
  const [pile, plain, menus, late, moved] = ['faded', '', 'faded', '', ''].map((name) => html('div', name, view));
  for (const box of [pile!, plain!, late!]) {
    html('i', 'one', html('div', '', box));
    html('i', 'two', box);
  }
  // Two alike lie in the order they come in.
  html('i', 'menu', menus!);
  html('i', 'badge', menus!);
  html('b', '', moved!).setAttribute('style', 'z-index: 3');
  html('b', '', moved!).setAttribute('style', 'color: red; z-index: 2');
  flushPage();
  expect([pile!, plain!, menus!, late!, moved!].map(layerFor)).toEqual([true, false, false, false, false]);

  late!.setAttribute('class', 'faded');
  moved!.setAttribute('style', 'transform: translateX(4px)');
  flushPage();
  expect([plain!, late!, moved!].map(layerFor)).toEqual([false, true, true]);
  pile!.setAttribute('class', '');
  flushPage();
  expect(layerFor(pile!)).toBe(true);
});

it('does so as something with a level is put into the box', () => {
  const view = styled('.faded{opacity:.5}.one{z-index:2}.two{z-index:1}');
  const layerFor = (node: InstanceType<typeof NativeNode>) => fake(node).styles.includes('z-index: 0');
  // Moved there from elsewhere on the page, with nothing else about it changed, and one that was made before it came.
  const [box, other, aside] = [html('div', 'faded', view), html('div', 'faded', view), html('div', '', view)];
  html('i', 'one', box);
  html('i', 'one', other);
  const inside = html('b', '', aside);
  html('i', 'two', inside);
  const late = NativeNode.element('i', 0);
  late.setAttribute('class', 'two');
  flushPage();
  expect([box, other].map(layerFor)).toEqual([false, false]);
  box.appendChild(inside);
  other.appendChild(late);
  flushPage();
  expect([box, other].map(layerFor)).toEqual([true, true]);
});

it('keeps a box with something below 0 a layer, but for one with a background it would come out from behind', () => {
  const view = styled('.faded{opacity:.5}.glow{z-index:-1}.paper{background:white}.bare{background:none}.two{z-index:1}');
  const layerFor = (node: InstanceType<typeof NativeNode>) => fake(node).styles.includes('z-index: 0');
  const [plain, card, inCard, own] = [html('div', 'faded', view), html('div', 'faded paper', view), html('div', 'faded bare', html('div', 'paper', view)), html('div', 'faded', view)];
  own.setAttribute('style', 'background: white');
  for (const box of [plain, card, inCard, own]) {
    html('i', 'glow', box);
  }
  flushPage();
  expect([plain, card, inCard, own].map(layerFor)).toEqual([true, false, false, false]);

  // A `style` that draws nothing, and a layer around it whose background lies behind all.
  const [round, bare, edged, inLayer] = [html('div', 'faded', view), html('div', 'faded', view), html('div', 'faded', view), html('div', 'faded', html('div', 'paper two', view))];
  round.setAttribute('style', 'border-radius: 12px; background-size: cover');
  bare.setAttribute('style', 'border: none; background: transparent');
  edged.setAttribute('style', 'border: 1px solid red');
  for (const box of [round, bare, edged, inLayer]) {
    html('i', 'glow', box);
  }
  flushPage();
  expect([round, bare, edged, inLayer].map(layerFor)).toEqual([true, true, false, true]);
});

it('counts one below 0 that comes behind two others, however the box comes to be a layer', () => {
  const view = styled('.faded{opacity:.5}.glow{z-index:-1}.one{z-index:1}.two{z-index:2}.paper{background:white}');
  const layerFor = (node: InstanceType<typeof NativeNode>) => fake(node).styles.includes('z-index: 0');
  const [at, later, bare] = [html('div', 'faded paper', view), html('div', 'paper', view), html('div', 'faded', view)];
  for (const box of [at, later, bare]) {
    ['one', 'two', 'glow'].forEach((name) => html('i', name, box));
  }
  flushPage();
  later.setAttribute('class', 'paper faded');
  flushPage();
  expect([at, later, bare].map(layerFor)).toEqual([false, false, true]);

  // Or after the box has become one that stays.
  const deck = html('div', 'faded paper', view);
  html('i', 'one', deck);
  html('i', 'two', deck);
  flushPage();
  expect(layerFor(deck)).toBeTrue();
  html('i', 'glow', deck);
  flushPage();
  expect(layerFor(deck)).toBeFalse();
});

it('has nothing in the Lynx tree that shows nothing, so that its animation begins as it appears', () => {
  const view = html('main', '', styled('.none{display:none}.row{display:flex}'));
  const [byClass, byAttribute, byStyle, dialog, shownByClass, shownByStyle] = ['none', '', '', '', 'row', 'none']
    .map((name, index) => html(index === 3 ? 'dialog' : 'div', name, view));
  const all = [byClass!, byAttribute!, byStyle!, dialog!, shownByClass!, shownByStyle!];
  const isIn = () => all.map((node) => fake(view).children.includes(node.outerElement as unknown as FakeElement));
  byAttribute!.hidden = true;
  byStyle!.setAttribute('style', 'color: red; display: none');
  // A `display` of a class counts over `hidden`, and one of its own style over both.
  shownByClass!.hidden = true;
  shownByStyle!.setAttribute('style', 'display: block');
  shownByStyle!.hidden = true;
  flushPage();
  expect(isIn()).toEqual([false, false, false, false, true, true]);

  byClass!.setAttribute('class', '');
  byAttribute!.hidden = false;
  byStyle!.setAttribute('style', 'color: red');
  dialog!.showModal();
  shownByClass!.setAttribute('class', '');
  shownByStyle!.setAttribute('style', 'display: none');
  flushPage();
  expect(isIn()).toEqual([true, true, true, true, false, false]);
  dialog!.close();
  flushPage();
  expect(isIn()[3]).toBe(false);
});

it('works out the styles of what is on the screen again without a moment that it has none', () => {
  const view = styled('.card{color:red}@media (min-width:600px){.card{color:blue}}');
  const card = html('div', 'card', view);
  flushPage();
  const given: string[] = [];
  const set = (globalThis as unknown as { __SetClasses(element: FakeElement, classes: string): void }).__SetClasses;
  stubGlobal('__SetClasses', (element: FakeElement, classes: string) => { given.push(classes); set(element, classes); });
  view.restyle();
  flushPage();
  expect(given).toContain(fake(card).classes);
  expect(given.every((classes) => classes !== '')).toBe(true);
});

it('makes elements by hand, and keeps the file of a link with download that is pressed so', async () => {
  stubGlobal('__MAIN_THREAD__', true);
  stubGlobal('matchMedia', () => ({ matches: false }));
  await import('../../lynx/window/document-elements');
  const { pageDocument } = await import('../../lynx/window/document');
  const { connectHostCalls } = await import('../../lynx/host/host-calls');
  const { installDownload } = await import('../../apis/download/page');
  const { setFileKeeper, setLinkFollower } = await import('../../lynx/tree/default-actions');
  const calls: unknown[] = [];
  const followed: string[] = [];
  connectHostCalls({ send: (call) => { calls.push(call); }, onAnswer() {}, onEvent() {} });
  installDownload();
  stubGlobal('location', { origin: 'https://shop.dev', href: 'https://shop.dev/' });
  setLinkFollower((href) => { followed.push(href); }, () => 'https://shop.dev/');
  pageWithView();
  const page = pageDocument as unknown as Document;
  const press = (href: string, name?: string) => {
    const link = page.createElement('a');
    link.href = href;
    if (name !== undefined) {
      link.download = name;
    }
    page.body.appendChild(link);
    link.click();
    link.remove();
  };
  press('data:text/plain,Hi', 'hi.txt');
  press('/invoices/12.pdf', '');
  press('https://elsewhere.dev/a.pdf', 'a.pdf');
  press('/about');
  expect(calls).toMatchObject([
    { api: 'download', method: 'save', value: { address: 'data:text/plain,Hi', name: 'hi.txt' } },
    { api: 'download', method: 'save', value: { address: 'https://shop.dev/invoices/12.pdf', name: '' } },
  ]);
  expect(followed).toEqual(['https://elsewhere.dev/a.pdf', '/about']);
  setFileKeeper(null);
  setLinkFollower(null);
});

it('finds elements by their class and id as they are written, and none by an empty one', async () => {
  stubGlobal('__MAIN_THREAD__', true);
  stubGlobal('matchMedia', () => ({ matches: false }));
  await import('../../lynx/window/document-elements');
  const document = (await import('../../lynx/window/document')).pageDocument as unknown as Document;
  const { view } = pageWithView();
  const [wide, plain, unnamed] = ['card md:flex w-1/2', 'card', ''].map((name) => html('div', name, view));
  plain!.setAttribute('id', 'a"b');
  unnamed!.setAttribute('id', '');
  const byClass = (names: string) => [...document.getElementsByClassName(names)] as unknown[];
  expect(byClass('card')).toEqual([wide, plain]);
  expect(byClass(' w-1/2  md:flex ')).toEqual([wide]);
  expect([byClass(''), byClass('   '), [...document.getElementsByTagName('')]]).toEqual([[], [], []]);
  expect(['a"b', '', 'none'].map((id) => document.getElementById(id) as unknown)).toEqual([plain, null, null]);
});
