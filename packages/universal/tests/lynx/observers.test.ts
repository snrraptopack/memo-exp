/**
 * What tells an app of changes of the page (`lynx/window/observers/`): `MutationObserver` beside a real DOM's, and
 * `IntersectionObserver` and the sizes of `ResizeObserver` over places given here.
 */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { Window } from 'happy-dom';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';

/** A Lynx element: only where it is matters here. */
interface FakeElement {
  place: { left: number; top: number; width: number; height: number };
  styles: Record<string, string>;
}

const fakeElement = (): FakeElement => ({ place: { left: 0, top: 0, width: 0, height: 0 }, styles: {} });

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

// As the bundler sets it for this thread, before what looks at it is loaded.
stubGlobal('__MAIN_THREAD__', false);
const { NativeNode, nativeRuntimeDocument } = await import('../../lynx/tree/native-tree');
const { flushPage } = await import('../../lynx/tree/flush');
const { mayHaveMoved } = await import('../../lynx/tree/moves');
const { setWindowSize } = await import('../../lynx/window/device');
const { documentElement } = await import('../../lynx/window/html-element');
const { pageDocument } = await import('../../lynx/window/document');
const { IntersectionObserver } = await import('../../lynx/window/observers/intersection-observer');
const { MutationObserver } = await import('../../lynx/window/observers/mutation-observer');
const { ResizeObserver } = await import('../../lynx/window/observers/resize-observer');

type Node = InstanceType<typeof NativeNode>;

/** What waits for the next frame. */
let frame: (() => void)[] = [];
/** How often Lynx was asked where something is. */
let asked = 0;

beforeEach(() => {
  frame = [];
  stubGlobal('SystemInfo', { platform: 'Linux' });
  for (const name of ['__CreateView', '__CreateText', '__CreateElement', '__CreateScrollView', '__CreateImage', '__CreateRawText']) {
    stubGlobal(name, fakeElement);
  }
  for (const name of [
    '__AppendElement', '__InsertElementBefore', '__RemoveElement', '__GetParent', '__SetAttribute', '__SetInlineStyles',
    '__AddEventListener', '__RemoveEventListener', '__SetID', '__SetClasses', '__GetElementUniqueID',
  ]) {
    stubGlobal(name, () => undefined);
  }
  stubGlobal('__GetComputedStyleByKey', (element: FakeElement, name: string) => element.styles[name] ?? '');
  stubGlobal('__InvokeUIMethod', (element: FakeElement, _method: string, _wanted: object, answered: (said: unknown) => void) => {
    asked += 1;
    answered({ code: 0, data: element.place });
  });
  stubGlobal('requestAnimationFrame', (call: () => void) => frame.push(call));
  setWindowSize({ width: 400, height: 800 });
});
afterEach(() => {
  // Nothing waits for a frame of the next test.
  draw();
  unstubAllGlobals();
});

/** Let Lynx draw: what waited for it runs. */
function draw(): void {
  const calls = frame;
  frame = [];
  calls.forEach((call) => call());
}

/** Each box has a name, so that a mistake is told in a line. */
function box(parent: Node, name: string, top: number, height = 100, left = 0): Node {
  const made = NativeNode.element('div', 0);
  made.id = name;
  parent.appendChild(made);
  placeAt(made, top, height, left);
  return made;
}

function placeAt(node: Node, top: number, height = 100, left = 0): void {
  (node.element as unknown as FakeElement).place = { left, top, width: 200, height };
}

const page = () => NativeNode.page(fakeElement() as never);

// ---- MutationObserver ----------------------------------------------------------------------------

/** The same steps on a native tree and on a browser's, and what an observer of each was told. */
async function told(options: object, steps: (document: Document, root: HTMLElement) => void): Promise<unknown[]> {
  const real = new Window().document as unknown as Document;
  const native = {
    createElement: (tag: string) => NativeNode.element(tag, 0),
  } as unknown as Document;
  const results = await Promise.all([real, native].map(async (document) => {
    const root = document.createElement('main');
    (document === real ? real.body : page()).appendChild(root as never);
    const Observer = document === real ? (real.defaultView as unknown as { MutationObserver: typeof MutationObserver }).MutationObserver : MutationObserver;
    const records: unknown[] = [];
    const observer = new Observer((all) => {
      records.push(...all.map((record) => {
        const name = (node: unknown) => (node as { localName?: string; data?: string } | null)?.localName ?? (node as { data?: string } | null)?.data ?? null;
        return {
          type: record.type, target: name(record.target), attribute: record.attributeName ?? null, old: record.oldValue ?? null,
          added: Array.from(record.addedNodes, name), removed: Array.from(record.removedNodes, name),
        };
      }));
    });
    observer.observe(root as never, options);
    steps(document, root);
    await new Promise((resolve) => setTimeout(resolve, 5));
    observer.disconnect();
    steps(document, root);
    await new Promise((resolve) => setTimeout(resolve, 5));
    return records;
  }));
  expect(results[1]!.length).toBeGreaterThan(0);
  expect(results[1]).toEqual(results[0]!);
  return results[1]!;
}

it('tells a `MutationObserver` what a real DOM tells one, and nothing once it stopped', async () => {
  await told({ childList: true }, (document, root) => {
    const list = document.createElement('ul');
    root.appendChild(list);
    // Further in, which it did not ask for.
    list.appendChild(document.createElement('li'));
    root.insertBefore(document.createElement('p'), list);
    list.remove();
  });
  await told({ childList: true, subtree: true }, (document, root) => {
    const list = document.createElement('ul');
    root.appendChild(list);
    list.appendChild(document.createElement('li'));
    list.appendChild(document.createElement('li')).remove();
  });
  await told({ attributes: true, attributeOldValue: true }, (_document, root) => {
    root.setAttribute('data-page', 'one');
    root.setAttribute('data-page', 'two');
    root.removeAttribute('data-page');
    root.removeAttribute('data-page');
  });
  await told({ attributeFilter: ['class'], subtree: true }, (document, root) => {
    const slide = document.createElement('div');
    root.appendChild(slide);
    slide.className = 'on';
    slide.setAttribute('title', 'First');
  });
});

it('tells a `MutationObserver` of a changed text, and of `<html>`', async () => {
  const root = page();
  const words = NativeNode.element('p', 0);
  root.appendChild(words);
  const text = nativeRuntimeDocument.createTextNode('one');
  words.appendChild(text as unknown as Node);
  const seen: unknown[] = [];
  const observer = new MutationObserver((records) => seen.push(...records.map(({ type, oldValue, attributeName }) => [type, attributeName, oldValue])));
  observer.observe(root, { characterData: true, characterDataOldValue: true, subtree: true });
  observer.observe(documentElement, { attributes: true });
  text.data = 'two';
  documentElement.setAttribute('data-theme', 'dark');
  await Promise.resolve();
  expect(seen).toEqual([['characterData', null, 'one'], ['attributes', 'data-theme', null]]);

  // What is on the page is in the document too.
  observer.disconnect();
  seen.length = 0;
  observer.observe(pageDocument, { childList: true, subtree: true });
  root.appendChild(NativeNode.element('div', 0));
  NativeNode.element('div', 0).appendChild(NativeNode.element('b', 0));
  expect(observer.takeRecords().map(({ target }) => target)).toEqual([root]);
  await Promise.resolve();
  expect(seen).toEqual([]);
  observer.disconnect();
  documentElement.removeAttribute('data-theme');
  expect(() => observer.observe(root, {})).toThrow('childList');
});

// ---- IntersectionObserver ------------------------------------------------------------------------

/** What an observer said of `isIntersecting` and how much of each showed, look by look. */
function watch(options?: ConstructorParameters<typeof IntersectionObserver>[1]) {
  const seen: [string, boolean, number][] = [];
  const observer = new IntersectionObserver((entries) => seen.push(...entries.map((entry): [string, boolean, number] => [entry.target.id, entry.isIntersecting, entry.intersectionRatio])), options);
  return { observer, take: () => seen.splice(0) };
}

it('says at first where each element is, and then as it comes into sight or leaves it', () => {
  const root = page();
  const [near, far] = [box(root, 'near', 100), box(root, 'far', 900)];
  const { observer, take } = watch();
  observer.observe(near);
  observer.observe(far);
  expect(take()).toEqual([]);
  draw();
  expect(take()).toEqual([['near', true, 1], ['far', false, 0]]);

  // The page was scrolled. Nothing is said of what is as it was.
  placeAt(far, 750);
  mayHaveMoved();
  mayHaveMoved();
  draw();
  expect(take()).toEqual([['far', true, 0.5]]);
  mayHaveMoved();
  draw();
  expect(take()).toEqual([]);
  // A look brings no other look about.
  expect(frame).toEqual([]);

  // A change of the page moves things as well.
  placeAt(near, -100.5);
  near.className = 'gone';
  flushPage();
  draw();
  expect(take()).toEqual([['near', false, 0]]);

  // The keyboard opens.
  setWindowSize({ width: 400, height: 500 });
  draw();
  expect(take()).toEqual([['far', false, 0]]);

  observer.disconnect();
  asked = 0;
  mayHaveMoved();
  draw();
  expect([take(), asked, frame]).toEqual([[], 0, []]);
});

it('counts the thresholds as browsers do, and the margin around the root', () => {
  const root = page();
  const card = box(root, 'card', 760);
  const half = watch({ threshold: [0.5, 1] });
  const early = watch({ rootMargin: '0px 0px 25%' });
  half.observer.observe(card);
  early.observer.observe(card);
  expect(early.observer.rootMargin).toBe('0px 0px 25% 0px');
  draw();
  // 40 of its 100 pixels show, which is less than the half that was asked for.
  expect(half.take()).toEqual([['card', false, 0.4]]);
  expect(early.take()).toEqual([['card', true, 1]]);
  placeAt(card, 740);
  mayHaveMoved();
  draw();
  expect(half.take()).toEqual([['card', true, 0.6]]);
  placeAt(card, 700);
  mayHaveMoved();
  draw();
  expect(half.take()).toEqual([['card', true, 1]]);
  half.observer.disconnect();
  early.observer.disconnect();
  expect(() => watch({ rootMargin: '2em' })).toThrow('rootMargin');
  expect(() => watch({ threshold: 40 })).toThrow('threshold');
});

it('looks at what a scroller around it hides, and at a root of the app\'s own', () => {
  const root = page();
  const scroller = box(root, 'scroller', 100, 300);
  Object.defineProperty(scroller, 'isScrollable', { value: true });
  const [slide, line, outside] = [box(scroller, 'slide', 450), box(scroller, 'line', 150, 0), box(root, 'outside', 120)];
  const everywhere = watch();
  const inside = watch({ root: scroller });
  [slide, line].forEach((node) => everywhere.observer.observe(node));
  [slide, outside].forEach((node) => inside.observer.observe(node));
  draw();
  // It is in the window, and below the edge of what scrolls. A line of no height is in sight as a whole.
  expect(everywhere.take()).toEqual([['slide', false, 0], ['line', true, 1]]);
  expect(inside.take()).toEqual([['slide', false, 0], ['outside', false, 0]]);
  placeAt(slide, 350);
  mayHaveMoved();
  draw();
  expect(everywhere.take()).toEqual([['slide', true, 0.5]]);
  expect(inside.take()).toEqual([['slide', true, 0.5]]);
  everywhere.observer.disconnect();
  inside.observer.disconnect();
});

it('counts one that is not laid out, or that left the page, as out of sight', () => {
  const root = page();
  const row = NativeNode.element('div', 0);
  row.id = 'row';
  root.appendChild(row);
  const { observer, take } = watch();
  observer.observe(row);
  draw();
  expect(take()).toEqual([['row', false, 0]]);
  placeAt(row, 10);
  mayHaveMoved();
  draw();
  expect(take()).toEqual([['row', true, 1]]);
  row.remove();
  flushPage();
  draw();
  expect(take()).toEqual([['row', false, 0]]);
  observer.disconnect();
});

it('takes `<html>` for a root, which is the window, and for what is observed', () => {
  const root = page();
  (root.element as unknown as FakeElement).place = { left: 0, top: 0, width: 400, height: 800 };
  const [near, far] = [box(root, 'near', 10), box(root, 'far', 900)];
  const { observer, take } = watch({ root: documentElement });
  [near, far].forEach((node) => observer.observe(node));
  draw();
  expect(take()).toEqual([['near', true, 1], ['far', false, 0]]);
  observer.disconnect();
  const entries: unknown[] = [];
  const ofPage = new IntersectionObserver(([entry]) => entries.push([entry!.target, entry!.isIntersecting]));
  ofPage.observe(documentElement as never);
  draw();
  expect(entries).toEqual([[documentElement, true]]);
  ofPage.disconnect();
});

// ---- ResizeObserver ------------------------------------------------------------------------------

it('gives the size of an element with its padding and its edge, and without', async () => {
  const card = box(page(), 'card', 0);
  (card.element as unknown as FakeElement).styles = { 'padding-left': '16px', 'padding-right': '16px', 'padding-top': '8px', 'border-top-width': '2px' };
  const entries: unknown[] = [];
  const observer = new ResizeObserver(([entry]) => {
    const { contentRect, contentBoxSize, borderBoxSize } = entry!;
    entries.push({ contentRect, content: contentBoxSize[0], border: borderBoxSize[0] });
  });
  observer.observe(card);
  // Lynx is asked in a task of its own (`call-method.ts`).
  await new Promise((resolve) => setTimeout(resolve, 1));
  observer.disconnect();
  expect(entries).toEqual([{
    contentRect: { x: 16, y: 8, left: 16, top: 8, width: 168, height: 90 },
    content: { inlineSize: 168, blockSize: 90 },
    border: { inlineSize: 200, blockSize: 100 },
  }]);
});

it('tells nothing of a size once it was told to stop, also what Lynx was asked for before', async () => {
  const [gone, left, kept] = ['gone', 'left', 'kept'].map((name) => box(page(), name, 0));
  const told: unknown[] = [];
  let self: unknown;
  const observer = new ResizeObserver(function (this: unknown, [entry]) {
    self = this;
    told.push(entry!.target);
  });
  observer.observe(gone!);
  observer.observe(kept!);
  observer.unobserve(gone!);
  const other = new ResizeObserver(([entry]) => told.push(entry!.target));
  other.observe(left!);
  other.disconnect();
  await new Promise((resolve) => setTimeout(resolve, 1));
  expect(told).toEqual([kept]);
  expect(self).toBe(observer);
  observer.disconnect();
});

it('gives the size of the page for `<html>`', async () => {
  (page().element as unknown as FakeElement).place = { left: 0, top: 0, width: 400, height: 800 };
  const told: unknown[] = [];
  const observer = new ResizeObserver(([entry]) => told.push([entry!.target, entry!.contentRect.width]));
  observer.observe(documentElement as never);
  await new Promise((resolve) => setTimeout(resolve, 1));
  observer.disconnect();
  expect(told).toEqual([[documentElement, 400]]);
});
