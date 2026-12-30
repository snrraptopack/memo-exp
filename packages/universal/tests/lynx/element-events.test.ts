/**
 * An element's events for code that uses them by hand (`lynx/tree/event-delivery.ts`, `listener-options.ts`,
 * `lynx/window/event-types.ts`): the options of a listener and `dispatchEvent` beside a real DOM's, and what a finger's
 * `touchmove` has.
 */
import { afterAll, afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { Window } from 'happy-dom';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';

/** The Lynx listeners, by element and by event. */
const heard = new Map<object, Map<string, ((event: object) => void)[]>>();

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

const { NativeNode } = await import('../../lynx/tree/native-tree');
const { flushPage } = await import('../../lynx/tree/flush');
const { Event } = await import('../../lynx/web-platform/events');
const { installEventTypes } = await import('../../lynx/window/event-types');
const { pageDocument } = await import('../../lynx/window/document');
const { windowEvents } = await import('../../lynx/window/outside-events');

type Node = InstanceType<typeof NativeNode>;

// The browser's own names, where the test's engine has any, are not the ones to test.
const names = ['CustomEvent', 'MouseEvent', 'PointerEvent', 'TouchEvent', 'KeyboardEvent', 'FocusEvent', 'InputEvent'];
const scope = globalThis as unknown as Record<string, unknown>;
const own = Object.fromEntries(names.map((name) => [name, scope[name]]));
names.forEach((name) => delete scope[name]);
installEventTypes();
const { CustomEvent, MouseEvent, PointerEvent, TouchEvent } = scope as Record<string, new (type: string, init?: object) => InstanceType<typeof Event>>;
names.forEach((name) => {
  delete scope[name];
  if (own[name] !== undefined) {
    scope[name] = own[name];
  }
});
afterAll(() => heard.clear());

beforeEach(() => {
  heard.clear();
  stubGlobal('SystemInfo', { platform: 'Android' });
  for (const name of ['__CreateView', '__CreateText', '__CreateElement', '__CreateScrollView']) {
    stubGlobal(name, () => ({}));
  }
  for (const name of ['__AppendElement', '__InsertElementBefore', '__RemoveElement', '__GetParent', '__SetAttribute', '__SetInlineStyles', '__SetID', '__SetClasses', '__GetElementUniqueID', '__InvokeUIMethod']) {
    stubGlobal(name, () => undefined);
  }
  stubGlobal('__AddEventListener', (element: object, name: string, listener: (event: object) => void) => {
    const events = heard.get(element) ?? new Map<string, ((event: object) => void)[]>();
    heard.set(element, events.set(name, [...events.get(name) ?? [], listener]));
  });
  stubGlobal('__RemoveEventListener', (element: object, name: string, listener: (event: object) => void) => {
    const events = heard.get(element);
    events?.set(name, (events.get(name) ?? []).filter((one) => one !== listener));
  });
});
afterEach(unstubAllGlobals);

/** The same steps with elements of a browser and with native ones: `a` in `b`, in `c`. */
function onBoth(steps: (elements: Record<'a' | 'b' | 'c', Element>, make: { Event: typeof globalThis.Event; CustomEvent: typeof globalThis.CustomEvent }, log: string[], around: { document: EventTarget; window: EventTarget; isWindow(node: unknown): boolean }) => void): string[] {
  const window = new Window();
  const document = window.document as unknown as Document;
  const page = NativeNode.page({} as never);
  const logs = [
    { make: (tag: string) => document.createElement(tag), root: document.body as unknown, events: window, around: { document, window, isWindow: (node: unknown) => node === window } },
    { make: (tag: string) => NativeNode.element(tag, 0) as unknown as Element, root: page as unknown, events: { Event, CustomEvent }, around: { document: pageDocument, window: windowEvents, isWindow: (node: unknown) => node === globalThis } },
  ].map(({ make, root, events, around }) => {
    const [a, b, c] = ['b', 'section', 'div'].map(make) as [Element, Element, Element];
    (root as Element).appendChild(c);
    c.appendChild(b);
    b.appendChild(a);
    const log: string[] = [];
    steps({ a, b, c }, events as never, log, around as never);
    return log;
  });
  expect(logs[1]).toEqual(logs[0]!);
  return logs[1]!;
}

it('runs the listeners on the way down and then up, as a browser does', () => {
  const log = onBoth(({ a, b, c }, { CustomEvent }, log) => {
    const say = (name: string) => (event: globalThis.Event) => log.push(`${name} ${event.eventPhase} ${(event as globalThis.CustomEvent).detail}`);
    c.addEventListener('added', say('c up'));
    c.addEventListener('added', say('c down'), true);
    b.addEventListener('added', say('b up'));
    b.addEventListener('added', say('b down'), { capture: true });
    a.addEventListener('added', say('a'));
    log.push(String(a.dispatchEvent(new CustomEvent('added', { bubbles: true, detail: 7 }))));
    // One that does not bubble is still heard on the way down.
    log.push(String(a.dispatchEvent(new CustomEvent('added', { detail: 8 }))));
  });
  expect(log).toEqual(['c down 1 7', 'b down 1 7', 'a 2 7', 'b up 3 7', 'c up 3 7', 'true', 'c down 1 8', 'b down 1 8', 'a 2 8', 'true']);
});

it('passes the window and `document` on the way down and up again, as in a browser', () => {
  const log = onBoth(({ a, c }, { CustomEvent }, log, { document, window, isWindow }) => {
    const where = (node: unknown) => (isWindow(node) ? 'window' : node === document ? 'document' : node === a ? 'a' : 'c');
    const off: (() => void)[] = [];
    const hear = (node: EventTarget, type: string, capture: boolean, more?: (event: globalThis.Event) => void) => {
      const listener = (event: globalThis.Event) => {
        // At the target the phase is 2 for both, which the DOM of these tests has wrong.
        const phase = event.currentTarget === event.target ? 'at' : event.eventPhase;
        log.push(`${where(event.currentTarget)} ${phase} of ${where(event.target)}${capture ? ', first' : ''}`);
        more?.(event);
      };
      node.addEventListener(type, listener, capture);
      off.push(() => node.removeEventListener(type, listener, capture));
    };
    for (const node of [a, c, document, window]) {
      hear(node, 'go', false);
      hear(node, 'go', true);
    }
    a.dispatchEvent(new CustomEvent('go', { bubbles: true }));
    log.push('- not bubbling');
    a.dispatchEvent(new CustomEvent('go'));
    log.push('- on document');
    document.dispatchEvent(new CustomEvent('go', { bubbles: true }));
    log.push('- on the window');
    window.dispatchEvent(new CustomEvent('go'));

    log.push('- stopped at document, up');
    hear(document, 'up', false, (event) => event.stopPropagation());
    hear(window, 'up', false);
    hear(window, 'up', true);
    a.dispatchEvent(new CustomEvent('up', { bubbles: true }));
    log.push('- stopped at document, down');
    hear(document, 'down', true, (event) => event.stopPropagation());
    hear(a, 'down', false);
    hear(window, 'down', false);
    a.dispatchEvent(new CustomEvent('down', { bubbles: true }));
    off.forEach((stop) => stop());
  });
  expect(log.slice(0, 3)).toEqual(['window 1 of a, first', 'document 1 of a, first', 'c 1 of a, first']);
  expect(log.slice(-1)).toEqual(['document 1 of a, first']);
});

it('tells who listens for the focus and the scrolling of all elements from outside', () => {
  const page = NativeNode.page({} as never);
  const [field, box] = [NativeNode.element('input', 0), NativeNode.element('div', 0)];
  box.setAttribute('style', 'overflow-y: auto');
  page.appendChild(field);
  page.appendChild(box);
  flushPage();
  // Nobody listens on the box itself.
  const frame: (() => void)[] = [];
  stubGlobal('requestAnimationFrame', (call: () => void) => frame.push(call));
  const scroll = (scrollTop: number) => {
    heard.get(box.element!)!.get('scroll')!.forEach((listener) => listener({ type: 'scroll', detail: { scrollTop } }));
    frame.splice(0).forEach((call) => call());
  };
  const seen: string[] = [];
  const say = (event: { readonly type: string; readonly target: unknown }) => seen.push(`${event.type} ${event.target === field ? 'field' : 'box'}`);
  const heardThere = [['focus', true], ['blur', true], ['focusin', false], ['focusout', false], ['scroll', true]] as const;
  heardThere.forEach(([type, capture]) => pageDocument.addEventListener(type, say as never, capture));
  heard.get(field.element!)!.get('focus')!.forEach((listener) => listener({ type: 'focus' }));
  heard.get(field.element!)!.get('blur')!.forEach((listener) => listener({ type: 'blur' }));
  expect(seen.splice(0)).toEqual(['focus field', 'focusin field', 'blur field', 'focusout field']);
  scroll(10);
  expect(seen.splice(0)).toEqual(['scroll box']);
  heardThere.forEach(([type, capture]) => pageDocument.removeEventListener(type, say as never, capture));
  scroll(20);
  expect(seen).toEqual([]);
});

it('stops where a listener says so, and tells of what was prevented', () => {
  onBoth(({ a, b, c }, { Event }, log) => {
    a.addEventListener('go', () => log.push('a'));
    b.addEventListener('go', (event) => { log.push('b'); event.stopPropagation(); });
    b.addEventListener('go', () => log.push('b too'));
    c.addEventListener('go', () => log.push('c'));
    a.dispatchEvent(new Event('go', { bubbles: true }));
    const stop = (event: globalThis.Event) => { log.push('c first'); event.stopPropagation(); event.preventDefault(); };
    c.addEventListener('go', stop, true);
    const event = new Event('go', { bubbles: true, cancelable: true });
    log.push(String(a.dispatchEvent(event)), String(event.defaultPrevented), String(event.target === a), String(event.currentTarget));
    c.removeEventListener('go', stop, true);
    a.dispatchEvent(new Event('go', { bubbles: true }));
  });
});

it('takes the options of a listener', () => {
  onBoth(({ a }, { Event }, log) => {
    a.addEventListener('go', () => log.push('once'), { once: true });
    const object = { handleEvent(event: globalThis.Event) { log.push(`object ${event.type} ${this === object}`); } };
    a.addEventListener('go', object);
    a.addEventListener('go', object);
    const stop = new AbortController();
    a.addEventListener('go', () => log.push('until stopped'), { signal: stop.signal });
    const plain = () => log.push('plain');
    a.addEventListener('go', plain, { passive: true });
    a.dispatchEvent(new Event('go'));
    log.push('-');
    a.dispatchEvent(new Event('go'));
    stop.abort();
    a.removeEventListener('go', object);
    log.push('-');
    a.dispatchEvent(new Event('go'));
    a.removeEventListener('go', plain);
    a.dispatchEvent(new Event('go'));
  });
});

it('takes the two options that the DOM of these tests has wrong', () => {
  const row = NativeNode.element('li', 0);
  NativeNode.page({} as never).appendChild(row);
  const seen: string[] = [];
  const plain = () => seen.push('plain');
  row.addEventListener('go', () => seen.push('never'), { signal: AbortSignal.abort() });
  row.addEventListener('go', plain);
  // It listens on the way up, and none was on the way down.
  row.removeEventListener('go', plain, true);
  row.dispatchEvent(new Event('go'));
  expect(seen).toEqual(['plain']);
});

it('passes an event that code sends on to `window`', () => {
  const page = NativeNode.page({} as never);
  const row = NativeNode.element('li', 0);
  page.appendChild(row);
  const seen: unknown[] = [];
  const hear = (event: unknown) => seen.push((event as { detail: unknown }).detail);
  windowEvents.addEventListener('picked', hear);
  row.dispatchEvent(new CustomEvent!('picked', { bubbles: true, detail: 'row' }));
  row.dispatchEvent(new CustomEvent!('picked', { detail: 'only here' }));
  windowEvents.removeEventListener('picked', hear);
  expect(seen).toEqual(['row']);
});

/** What Lynx tells `node` of a finger. */
function finger(node: Node, name: string, touches: object[], changedTouches: object[]): void {
  heard.get(node.element!)?.get(name)?.forEach((listener) => listener({ type: name, timestamp: 5, touches, changedTouches }));
}

it('follows a finger by its touches, for a package that knows no pointer events', () => {
  const page = NativeNode.page({} as never);
  const slides = NativeNode.element('div', 0);
  page.appendChild(slides);
  const seen: unknown[] = [];
  const say = (event: unknown) => {
    const { type, touches, changedTouches, cancelable } = event as globalThis.TouchEvent;
    seen.push([type, Array.from(touches, ({ clientX }) => clientX), Array.from(changedTouches, ({ identifier, clientY }) => [identifier, clientY]), cancelable]);
    expect([event instanceof TouchEvent!, event instanceof MouseEvent!]).toEqual([true, false]);
  };
  for (const type of ['touchstart', 'touchmove', 'touchend']) {
    slides.addEventListener(type, say as never, { passive: false });
  }
  // On Android the page's own place is `pageX`, and the number of one finger is a place in the memory.
  const at = (x: number, y: number) => ({ identifier: 4_123_456, pageX: x, pageY: y, clientX: x, clientY: y + 30 });
  finger(slides, 'touchstart', [at(10, 20)], [at(10, 20)]);
  finger(slides, 'touchmove', [], [at(40, 22)]);
  finger(slides, 'touchend', [at(40, 22)], [at(40, 22)]);
  expect(seen).toEqual([
    ['touchstart', [10], [[1, 20]], true],
    ['touchmove', [40], [[1, 22]], true],
    ['touchend', [], [[1, 22]], true],
  ]);
});

it('knows an event by its kind', () => {
  const press = new MouseEvent!('click', { bubbles: true, clientX: 4 });
  expect([press instanceof MouseEvent!, press instanceof PointerEvent!, press instanceof Event, press instanceof TouchEvent!]).toEqual([true, true, true, false]);
  expect([press.type, press.bubbles, (press as unknown as { clientX: number }).clientX]).toEqual(['click', true, 4]);
  expect([{} instanceof MouseEvent!, (null as unknown as object) instanceof MouseEvent!, { type: 'click' } instanceof MouseEvent!]).toEqual([false, false, false]);

  // Its `touches` are only there for a touch: code asks for them to tell the two apart.
  const page = NativeNode.page({} as never);
  const button = NativeNode.element('button', 0);
  page.appendChild(button);
  const seen: unknown[] = [];
  button.addEventListener('click', ((event: object) => seen.push(event instanceof MouseEvent!, event instanceof Event, event instanceof EventTarget, 'touches' in event)) as never);
  button.click();
  // As in a browser, an event is no target.
  expect(seen).toEqual([true, true, false, false]);
});

it('tells of the move to where a finger is lifted first, which Lynx leaves out after a quick swipe', () => {
  const page = NativeNode.page({} as never);
  const track = NativeNode.element('div', 0);
  const knob = NativeNode.element('div', 0);
  page.appendChild(track);
  track.appendChild(knob);
  const seen: unknown[] = [];
  const say = (event: unknown) => {
    const { type, clientX, timeStamp } = event as PointerEvent;
    seen.push([type, clientX, timeStamp]);
  };
  knob.addEventListener('pointerdown', say as never);
  knob.addEventListener('pointerup', say as never);
  // Another element follows the finger, which listens for no lift.
  track.addEventListener('pointermove', say as never);

  const at = (x: number) => [{ identifier: 1, pageX: x, pageY: 20 }];
  const tell = (name: string, x: number, timestamp: number) => {
    for (const node of [knob, track]) {
      heard.get(node.element!)?.get(name)?.forEach((listener) => {
        listener({ type: name, timestamp, target: { uid: (node.element as unknown as { id?: number }).id }, touches: at(x), changedTouches: at(x) });
      });
    }
  };
  tell('touchstart', 10, 100);
  tell('touchmove', 40, 120);
  tell('touchend', 180, 160);
  expect(seen).toEqual([['pointerdown', 10, 100], ['pointermove', 40, 120], ['pointermove', 180, 159], ['pointerup', 180, 160]]);

  // One that lifts where it was made no other move, and neither did a press.
  seen.length = 0;
  tell('touchstart', 10, 200);
  tell('touchmove', 40, 220);
  tell('touchend', 40, 230);
  tell('touchstart', 10, 300);
  tell('touchend', 10, 320);
  expect(seen).toEqual([
    ['pointerdown', 10, 200], ['pointermove', 40, 220], ['pointerup', 40, 230],
    ['pointerdown', 10, 300], ['pointerup', 10, 320],
  ]);
});

it('tells `document` of that move too, which an app listens on while something is dragged', () => {
  const page = NativeNode.page({} as never);
  const row = NativeNode.element('div', 0);
  page.appendChild(row);
  const seen: unknown[] = [];
  const say = (event: unknown) => seen.push([(event as PointerEvent).type, (event as PointerEvent).clientX]);
  row.addEventListener('pointerdown', say as never);
  pageDocument.addEventListener('pointermove', say as never);
  const at = (x: number) => [{ identifier: 1, pageX: x, pageY: 20 }];
  finger(row, 'touchstart', at(10), at(10));
  finger(page, 'touchmove', at(40), at(40));
  finger(page, 'touchend', at(180), at(180));
  pageDocument.removeEventListener('pointermove', say as never);
  expect(seen).toEqual([['pointerdown', 10], ['pointermove', 40], ['pointermove', 180]]);
});
