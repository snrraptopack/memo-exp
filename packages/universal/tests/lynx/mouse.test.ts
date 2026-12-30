/**
 * The desktop's mouse, which Lynx tells of by events of its own and never by touches: as the web's pointer events, also
 * for an element that has the mouse for itself.
 */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';

type Heard = (event: object) => void;

interface FakeElement {
  readonly id: number;
  parent?: FakeElement;
  styles: string;
  readonly listeners: Map<string, Set<Heard>>;
}

let nextId = 1;
const made: FakeElement[] = [];

function fakeElement(): FakeElement {
  const element = { id: nextId++, styles: '', listeners: new Map() };
  made.push(element);
  return element;
}

function stubLynx(platform: string): void {
  stubGlobal('SystemInfo', { platform });
  for (const name of ['__CreateView', '__CreateText', '__CreateRawText', '__CreateScrollView', '__CreateElement']) {
    stubGlobal(name, fakeElement);
  }
  for (const name of ['__SetID', '__SetClasses', '__SetAttribute', '__RemoveElement']) {
    stubGlobal(name, () => {});
  }
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__GetElementUniqueID', (element: FakeElement) => element.id);
  stubGlobal('__GetParent', (element: FakeElement) => element.parent);
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => { child.parent = parent; });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement) => { child.parent = parent; });
  stubGlobal('__AddEventListener', (element: FakeElement, name: string, listener: Heard) => {
    element.listeners.set(name, (element.listeners.get(name) ?? new Set()).add(listener));
  });
  stubGlobal('__RemoveEventListener', (element: FakeElement, name: string, listener: Heard) => {
    element.listeners.get(name)?.delete(listener);
  });
  // A slider that is 200 wide, at 100.
  stubGlobal('__InvokeUIMethod', (_element: FakeElement, _method: string, _parameters: object, answer: (result: object) => void) => {
    answer({ code: 0, data: { left: 100, width: 200 } });
  });
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

const { NativeNode } = await import('../../lynx/tree/native-tree');
const { pageDocument } = await import('../../lynx/window/document');
const { getActiveApplicationRuntime } = await import('@auwla/runtime/client');
type Node = InstanceType<typeof NativeNode>;

let page: Node;
let time = 0;

beforeEach(() => {
  made.length = 0;
  stubLynx('windows');
  page = NativeNode.page(fakeElement() as never);
});

afterEach(unstubAllGlobals);

const fake = (node: Node) => node.element as unknown as FakeElement;

function add(parent: Node, tag = 'div'): Node {
  const node = NativeNode.element(tag, 0);
  parent.appendChild(node);
  return node;
}

/** The mouse does something over `node`: Lynx tells that element and each around it, with one time for all. */
function mouse(node: Node, type: string, more: object = {}): void {
  time += 1;
  const event = { type, timestamp: time, target: { uid: fake(node).id }, clientX: 10, clientY: 20, button: 0, buttons: type === 'mouseup' ? 0 : 1, ...more };
  for (let element: FakeElement | undefined = fake(node); element !== undefined; element = element.parent) {
    for (const listener of [...(element.listeners.get(type) ?? [])]) {
      listener(event);
    }
  }
}

/** Write down each of `types` that `node` hears of. */
function note(node: Node, name: string, types: readonly string[], seen: string[]): void {
  for (const type of types) {
    node.addEventListener(type, () => seen.push(`${name} ${type}`));
  }
}

it('gives the mouse as a pointer, with its place, its buttons and the keys held', () => {
  const card = add(page);
  const events: Record<string, unknown>[] = [];
  for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
    card.addEventListener(type, (event) => events.push(event as Record<string, unknown>));
  }

  mouse(card, 'mousemove', { buttons: 0 });
  mouse(card, 'mousedown', { shiftKey: true });
  mouse(card, 'mouseup');
  expect(events).toMatchObject([
    // Without a button held, as it only passes over.
    { type: 'pointermove', pointerType: 'mouse', clientX: 10, clientY: 20, button: -1, buttons: 0, shiftKey: false },
    { type: 'pointerdown', pointerType: 'mouse', pointerId: 1, button: 0, buttons: 1, shiftKey: true },
    { type: 'pointerup', button: 0, buttons: 0 },
  ]);
});

it('tells each element once, whichever of the names it listens for', () => {
  const outer = add(page);
  const inner = add(outer);
  const seen: string[] = [];
  note(outer, 'outer', ['pointerdown', 'mousedown'], seen);
  note(inner, 'inner', ['pointerdown'], seen);

  mouse(inner, 'mousedown');
  expect(seen).toEqual(['inner pointerdown', 'outer pointerdown', 'outer mousedown']);

  // The mouse is on the outer one alone a moment later.
  mouse(outer, 'mousedown');
  expect(seen.slice(3)).toEqual(['outer pointerdown', 'outer mousedown']);
});

it('tells the document once of a click, whether an element listens for it too or none does', () => {
  // An app is on the page, which the document's handlers run in.
  const app = add(page);
  Object.assign(app, { runtime: getActiveApplicationRuntime() });
  const [button, plain] = [add(app, 'button'), add(app)];
  const seen: string[] = [];
  note(button, 'button', ['click'], seen);
  const heard = () => seen.push('document click');
  pageDocument.addEventListener('click', heard);

  mouse(button, 'tap');
  expect(seen).toEqual(['button click', 'document click']);
  mouse(plain, 'tap');
  expect(seen.slice(2)).toEqual(['document click']);
  pageDocument.removeEventListener('click', heard);
});

it('tells an element when the mouse comes and goes, and when its other button asks for a menu', () => {
  const card = add(page);
  const seen: string[] = [];
  note(card, 'card', ['pointerenter', 'pointerleave', 'mouseenter', 'mouseleave', 'contextmenu'], seen);

  mouse(card, 'mouseenter');
  mouse(card, 'mouseup');
  mouse(card, 'mouseup', { button: 2 });
  mouse(card, 'mouseleave');
  expect(seen).toEqual(['card pointerenter', 'card mouseenter', 'card contextmenu', 'card pointerleave', 'card mouseleave']);
});

it('gives an element that captured the mouse all it does, wherever it goes, until its button is up', () => {
  const canvas = add(page);
  const other = add(page);
  const seen: string[] = [];
  canvas.addEventListener('pointerdown', (event) => canvas.setPointerCapture((event as { pointerId: number }).pointerId));
  note(canvas, 'canvas', ['pointermove', 'pointerup'], seen);
  note(other, 'other', ['pointermove', 'pointerup'], seen);
  const onPage = () => [...fake(page).listeners.values()].reduce((all, { size }) => all + size, 0);
  const before = onPage();

  mouse(canvas, 'mousedown');
  expect(canvas.hasPointerCapture(1)).toBe(true);
  mouse(canvas, 'mousemove');
  mouse(other, 'mousemove');
  mouse(other, 'mouseup');
  expect(seen).toEqual(['canvas pointermove', 'canvas pointermove', 'canvas pointerup']);
  expect(canvas.hasPointerCapture(1)).toBe(false);

  mouse(other, 'mousemove', { buttons: 0 });
  expect(seen.slice(3)).toEqual(['other pointermove']);
  // Nothing goes on listening for it.
  expect(onPage()).toBe(before);
});

it('ends a capture whose button came up outside the window', () => {
  const canvas = add(page);
  const seen: string[] = [];
  canvas.addEventListener('pointerdown', () => canvas.setPointerCapture(1));
  note(canvas, 'canvas', ['pointermove', 'pointerup'], seen);

  mouse(canvas, 'mousedown');
  mouse(page, 'mousemove', { buttons: 0 });
  expect(seen).toEqual(['canvas pointerup']);
  expect(canvas.hasPointerCapture(1)).toBe(false);
});

it('follows a drag of a slider, also beside it', () => {
  const slider = NativeNode.element('input', 0);
  slider.setAttribute('type', 'range');
  page.appendChild(slider);
  const values: string[] = [];
  slider.addEventListener('input', () => values.push(`input ${slider.value}`));
  slider.addEventListener('change', () => values.push(`change ${slider.value}`));

  mouse(slider, 'mousedown', { clientX: 150 });
  mouse(page, 'mousemove', { clientX: 200 });
  mouse(page, 'mousemove', { clientX: 900 });
  mouse(page, 'mouseup', { clientX: 900 });
  mouse(slider, 'mousemove', { clientX: 120, buttons: 0 });
  expect(values).toEqual(['input 25', 'input 50', 'input 100', 'change 100']);
});

it('listens for no mouse on a phone', () => {
  stubLynx('Android');
  const card = add(page);
  note(card, 'card', ['pointerdown', 'pointerup', 'pointerleave', 'mousedown', 'mouseenter'], []);
  expect([...fake(card).listeners.keys()].sort()).toEqual(['touchend', 'touchstart']);
});

it('leaves an `<input type="range">` where the finger was lifted, though Lynx told of no move there', () => {
  stubLynx('Android');
  const slider = NativeNode.element('input', 0);
  slider.setAttribute('type', 'range');
  page.appendChild(slider);
  const values: string[] = [];
  slider.addEventListener('input', () => values.push(`input ${slider.value}`));
  slider.addEventListener('change', () => values.push(`change ${slider.value}`));

  for (const [type, pageX] of [['touchstart', 150], ['touchmove', 160], ['touchend', 250]] as const) {
    fake(slider).listeners.get(type)?.forEach((listener) => listener({ type, changedTouches: [{ identifier: 1, pageX, pageY: 5 }] }));
  }
  expect(values).toEqual(['input 25', 'input 30', 'input 75', 'change 75']);
});
