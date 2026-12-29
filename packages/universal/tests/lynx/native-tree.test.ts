/**
 * The native tree against a fake Lynx element API: classes, moves, removal and events. The
 * smoke tests (`bun run smoke`) run the same code in Lynxtron.
 */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { maskByOpacity, maskOverMasks } from '../../elements/svg/limits';

/** A Lynx element as the fake API keeps it. */
interface FakeElement {
  readonly id: number;
  readonly tag: string;
  readonly children: FakeElement[];
  readonly attributes: Map<string, unknown>;
  readonly listeners: Map<string, (event: unknown) => void>;
  classes: string;
}

let nextId = 1;
/** Every Lynx call that changes the tree, in order, as `remove 3 from 1`. */
let calls: string[] = [];
/** What `setValue` received. */
let setValues: unknown[] = [];
/** Every other method called on an element: its tag, the method and what it was given. */
let invoked: unknown[] = [];

function fakeElement(tag: string): FakeElement {
  return { id: nextId++, tag, children: [], attributes: new Map(), listeners: new Map(), classes: '' };
}

function stubLynx(): void {
  stubGlobal('SystemInfo', { platform: 'Linux' });
  stubGlobal('__CreateView', () => fakeElement('view'));
  stubGlobal('__CreateText', () => fakeElement('text'));
  stubGlobal('__CreateRawText', (text: string) => {
    const element = fakeElement('raw-text');
    element.attributes.set('text', text);
    return element;
  });
  stubGlobal('__CreateElement', (tag: string) => fakeElement(tag));
  stubGlobal('__CreateScrollView', () => fakeElement('scroll-view'));
  stubGlobal('__CreateImage', () => fakeElement('image'));
  stubGlobal('__SetInlineStyles', (element: FakeElement, text: string) => {
    element.attributes.set('inline-styles', text);
  });
  stubGlobal('__AddInlineStyle', (element: FakeElement, name: string, value: unknown) => {
    calls.push(`${element.classes || element.tag} ${name}: ${value}`);
  });
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => {
    calls.push(`append ${child.id} to ${parent.id}`);
    parent.children.push(child);
  });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    calls.push(`insert ${child.id} before ${before.id} in ${parent.id}`);
    parent.children.splice(parent.children.indexOf(before), 0, child);
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => {
    calls.push(`remove ${child.id} from ${parent.id}`);
    parent.children.splice(parent.children.indexOf(child), 1);
  });
  stubGlobal('__GetParent', () => undefined);
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: unknown) => {
    element.attributes.set(name, value);
  });
  stubGlobal('__SetID', () => {});
  stubGlobal('__SetClasses', (element: FakeElement, classes: string) => {
    element.classes = classes;
  });
  stubGlobal('__GetElementUniqueID', (element: FakeElement) => element.id);
  stubGlobal('__AddEventListener', (element: FakeElement, event: string, listener: (event: unknown) => void, options: unknown) => {
    element.listeners.set(event, listener);
    element.attributes.set(`listener:${event}`, options);
  });
  stubGlobal('__RemoveEventListener', (element: FakeElement, event: string) => {
    element.listeners.delete(event);
  });
  stubGlobal('__InvokeUIMethod', (element: FakeElement, method: string, params: { value: unknown }) => {
    calls.push(`ui ${method}`);
    if (method === 'setValue') setValues.push(params.value);
    else invoked.push([element.tag, method, params]);
  });
}

// The tree flushes Lynx's element tree and asks whether the host is closing.
mock.module('@lynx-js/lynx-runtime/mts', () => ({
  flushElementTree() {
    calls.push('flush');
  },
  isDestroyed: () => false,
}));

const { flushPage, pageMounted } = await import('../../lynx/tree/flush');
const { NativeNode, nativeComment, nativeRuntimeDocument, nativeText } = await import('../../lynx/tree/native-tree');
const { inputText } = await import('../../elements/form/text-field');
const { redrawWithin } = await import('../../elements/svg/redraw');
// As in every app with a drawing.
await import('../../elements/svg/drawing-styles');
const { installWindow } = await import('../../lynx/window/window');

beforeEach(() => {
  nextId = 1;
  calls = [];
  setValues = [];
  invoked = [];
  stubLynx();
});

afterEach(unstubAllGlobals);

/** A page with a view on it, as a mounted app has. */
function pageWithView() {
  const page = NativeNode.page(fakeElement('page') as never);
  const view = NativeNode.element('div', 0);
  page.appendChild(view);
  return { page, view };
}

function fake(node: { element?: unknown }): FakeElement {
  return node.element as FakeElement;
}

it('gives an element its scope classes, its authored class and the disabled class', () => {
  const button = NativeNode.element('div', 0);
  button.setAttribute('data-aw-s-ab-cd', '');
  button.className = 'add primary';
  expect(fake(button).classes).toBe('aw-html aw-div aw-s-ab-cd add primary');

  // The runtime writes `disabled` as a present or absent attribute.
  button.setAttribute('disabled', '');
  expect(fake(button).classes).toBe('aw-html aw-div aw-s-ab-cd add primary aw-disabled');
  button.removeAttribute('disabled');
  expect(fake(button).classes).toBe('aw-html aw-div aw-s-ab-cd add primary');
});

it('moves a view with its Lynx element, past logical anchors, without making a new one', () => {
  const { view } = pageWithView();
  const [first, anchor, second] = [NativeNode.element('div', 0), nativeComment(), NativeNode.element('div', 0)];
  view.appendChild(first);
  view.appendChild(anchor);
  view.appendChild(second);
  flushPage();
  const [one, two] = [fake(first), fake(second)];
  expect(fake(view).children).toEqual([one, two]);

  // Moving `first` last: Lynx keeps the same element and only reorders it.
  view.appendChild(first);
  flushPage();
  expect(view.childNodes).toEqual([anchor, second, first]);
  expect(fake(view).children).toEqual([two, one]);

  // Inserting before the anchor puts the element before the next native sibling.
  view.insertBefore(first, anchor);
  flushPage();
  expect(fake(view).children).toEqual([one, two]);
});

it('puts nodes in the place of another, as compiled code does with a small component', () => {
  const { view } = pageWithView();
  const [place, after] = [nativeText(''), NativeNode.element('div', 0)];
  view.appendChild(place);
  view.appendChild(after);

  const component = NativeNode.element('div', 0);
  place.replaceWith(component);
  expect(view.childNodes).toEqual([component, after]);
  flushPage();
  expect(fake(view).children).toEqual([fake(component), fake(after)]);
  expect(place.parentNode).toBeNull();

  // Several in place of one, that one among them; and nothing for a node that is nowhere.
  const more = NativeNode.element('div', 0);
  component.replaceWith(more, component);
  expect(view.childNodes).toEqual([more, component, after]);
  place.replaceWith(more);
  expect(view.childNodes).toEqual([more, component, after]);
});

it('shows a text made on its own once it is put inside an element', () => {
  const { view } = pageWithView();
  const [label, words] = [NativeNode.element('span', 0), nativeRuntimeDocument.createTextNode('Hello') as unknown as InstanceType<typeof NativeNode>];
  view.appendChild(label);
  label.appendChild(words);
  flushPage();
  expect(fake(label).children.map((child) => child.attributes.get('text'))).toEqual(['Hello']);

  words.data = 'Goodbye';
  expect(fake(words).attributes.get('text')).toBe('Goodbye');
});

it('takes a removed subtree out as a whole, and puts it back when inserted again', () => {
  const { view } = pageWithView();
  const row = NativeNode.element('div', 0);
  const label = NativeNode.element('p', 0);
  label.appendChild(nativeText('Buy milk'));
  row.appendChild(label);
  view.appendChild(row);
  flushPage();

  calls = [];
  view.removeChild(row);
  // Only the row leaves, with the label in it. Lynx looks in what leaves for what is drawn further out, such as a
  // bar with a `z-index`: one that was taken out of the row before it stayed on an Android phone's screen.
  expect(calls).toEqual([`remove ${fake(row).id} from ${fake(view).id}`]);
  expect(row.firstChild).toBe(label);

  view.appendChild(row);
  flushPage();
  expect(fake(row).children).toEqual([fake(label)]);
  expect(fake(label).children).toEqual([fake(label.firstChild!)]);
  expect(fake(view).children).toEqual([fake(row)]);
});

it('takes what holds a z-index or a fixed element off a phone after the update that may hide the box around it', async () => {
  stubGlobal('SystemInfo', { platform: 'Android' });
  await withStyles('.bar{z-index:2}.sheet{position:fixed}.day{position:sticky}.box{position:absolute}', () => {
    const page = NativeNode.page(fakeElement('page') as never);
    const pane = NativeNode.element('div', 0);
    page.appendChild(pane);
    const chatWith = (name: string) => {
      const chat = NativeNode.element('div', 0);
      const inner = NativeNode.element('div', 0);
      inner.className = name;
      chat.appendChild(inner);
      pane.appendChild(chat);
      flushPage();
      return chat;
    };
    type Chat = ReturnType<typeof chatWith>;
    const isIn = (chat: Chat) => fake(pane).children.includes(fake(chat));
    const isHidden = (chat: Chat) => fake(chat).attributes.get('inline-styles') === 'display: none !important;';

    for (const name of ['bar', 'sheet', 'day']) {
      // For good, and as a page that will be back.
      for (const leave of ['removeChild', 'setAside'] as const) {
        const chat = chatWith(name);
        pane[leave](chat);
        expect([isIn(chat), isHidden(chat)]).toEqual([true, true]);
        flushPage();
        expect(isIn(chat)).toBe(false);
        // And it is seen when it is.
        pane.appendChild(chat);
        flushPage();
        expect([isIn(chat), isHidden(chat)]).toEqual([true, false]);
        pane.removeChild(chat);
        flushPage();
      }
    }

    // Others leave at once.
    const plain = chatWith('box');
    pane.removeChild(plain);
    expect(isIn(plain)).toBe(false);
  });
});

it('puts a view back when it is inserted again before the flush', () => {
  const { view } = pageWithView();
  const row = NativeNode.element('div', 0);
  row.appendChild(NativeNode.element('div', 0));
  view.appendChild(row);
  view.appendChild(NativeNode.element('div', 0));
  flushPage();

  view.removeChild(row);
  view.appendChild(row);
  flushPage();
  expect(fake(view).children.at(-1)).toBe(fake(row));
  expect(fake(view).children).toHaveLength(2);
  expect(fake(row).children).toHaveLength(1);
});

it('passes a press on to document, also one that nothing on the page wants', () => {
  const { page, view } = pageWithView();
  const heard: string[] = [];
  const beside = NativeNode.element('div', 0);
  const button = NativeNode.element('div', 0);
  page.appendChild(beside);
  view.appendChild(button);
  let stops = false;
  button.addEventListener('click', ((event: MouseEvent) => {
    heard.push('button');
    if (stops) {
      event.stopPropagation();
    }
  }) as never);

  installWindow();
  const pageDocument = (globalThis as unknown as { document: Document }).document;
  const listener = (name: string) => (event: Event) => heard.push(`${name}${event.target === button ? ' from the button' : ''}`);
  const [onDocument, onCapture] = [listener('document'), listener('capture')];
  pageDocument.addEventListener('click', onDocument);
  pageDocument.addEventListener('click', onCapture, true);

  button.dispatchNative('click');
  expect(heard.splice(0)).toEqual(['capture from the button', 'button', 'document from the button']);
  stops = true;
  button.dispatchNative('click', { target: { uid: __GetElementUniqueID(button.element!) } } as never);
  expect(heard.splice(0)).toEqual(['capture from the button', 'button']);

  // The view beside it has no listener, so Lynx gives the press to the page.
  fake(page).listeners.get('tap')!({ target: { uid: 0 } });
  expect(heard.splice(0)).toEqual(['capture', 'document']);

  pageDocument.removeEventListener('click', onDocument);
  pageDocument.removeEventListener('click', onCapture, true);
  stops = false;
  button.dispatchNative('click');
  expect(heard).toEqual(['button']);
});

it('runs click listeners only while the view is on the page and enabled', () => {
  const { view } = pageWithView();
  const button = NativeNode.element('div', 0);
  view.appendChild(button);

  const clicked: unknown[] = [];
  button.addEventListener('click', (event) => {
    clicked.push((event as { type: string }).type);
  });
  // Lynx reports a tap, caught at the element so Lynx does not bubble it on.
  expect(fake(button).attributes.get('listener:tap')).toEqual({ bind_type: 4 });
  fake(button).listeners.get('tap')!({});
  expect(clicked).toEqual(['click']);

  button.setAttribute('disabled', '');
  fake(button).listeners.get('tap')!({});
  button.removeAttribute('disabled');

  // A tap still queued for a view that has left the page does nothing.
  const queued = fake(button).listeners.get('tap')!;
  view.removeChild(button);
  queued({});
  expect(clicked).toEqual(['click']);

  // Lynx keeps no listener of a view that left: it would keep the view for good.
  expect(fake(button).listeners.get('tap')).toBeUndefined();
  view.appendChild(button);
  fake(button).listeners.get('tap')!({});
  expect(clicked).toEqual(['click', 'click']);
});

it('gives handlers a web-shaped event that bubbles up from the element Lynx names', () => {
  const { view } = pageWithView();
  const card = NativeNode.element('div', 0);
  const label = NativeNode.element('p', 0);
  card.appendChild(label);
  view.appendChild(card);
  flushPage();

  const seen: string[] = [];
  let event: Record<string, unknown> | undefined;
  card.addEventListener('pointerdown', function (this: unknown, received) {
    event = received as Record<string, unknown>;
    seen.push(`card, target ${(received as { target: unknown }).target === label ? 'label' : 'other'}`);
  });
  view.addEventListener('pointerdown', () => {
    seen.push('view');
  });

  // The finger lands on the label, which does not listen: Lynx delivers it to the card. The page is scrolled.
  stubGlobal('scrollY', 300);
  fake(card).listeners.get('touchstart')!({
    target: { uid: fake(label).id },
    timestamp: 42,
    // Lynx's `client` is in the window, 24 pixels of it the status bar, and its `page` is in what the page shows.
    touches: [{ identifier: 3, clientX: 10, clientY: 44, pageX: 10, pageY: 20 }],
  });
  expect(seen).toEqual(['card, target label', 'view']);
  expect(event).toMatchObject({
    type: 'pointerdown',
    clientX: 10,
    clientY: 20,
    screenY: 44,
    pageX: 10,
    pageY: 320,
    pointerId: 3,
    pointerType: 'touch',
    buttons: 1,
    timeStamp: 42,
    currentTarget: null,
  });
});

it('stops bubbling at stopPropagation, and at a disabled element', () => {
  const { view } = pageWithView();
  const inner = NativeNode.element('div', 0);
  view.appendChild(inner);

  const seen: string[] = [];
  inner.addEventListener('click', (event) => {
    seen.push('inner');
    (event as { stopPropagation(): void }).stopPropagation();
  });
  view.addEventListener('click', () => {
    seen.push('outer');
  });
  fake(inner).listeners.get('tap')!({});
  expect(seen).toEqual(['inner']);

  // A press on a disabled control reaches nothing above it either.
  const disabled = NativeNode.element('div', 0);
  view.appendChild(disabled);
  disabled.setAttribute('disabled', '');
  seen.length = 0;
  fake(view).listeners.get('tap')!({ target: { uid: fake(disabled).id } });
  expect(seen).toEqual([]);
});

it('keeps the position of what scrolls for its handlers to read', async () => {
  await withStyles('.list{overflow-y:auto}', async () => {
    const { view } = pageWithView();
    const list = NativeNode.element('div', 0);
    list.className = 'list';
    view.appendChild(list);
    flushPage();

    const positions: number[] = [];
    list.addEventListener('scroll', (event) => {
      positions.push((event as { currentTarget: { scrollTop: number } }).currentTarget.scrollTop);
    });
    fake(list).listeners.get('scroll')!({ detail: { scrollTop: 120, scrollHeight: 900 } });
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(positions).toEqual([120]);
    expect([list.scrollTop, list.scrollHeight]).toEqual([120, 900]);
  });
});

it('scrolls a list, and gives a field the focus, once the page shows the current changes', async () => {
  await withStyles('.list{overflow-y:auto}', async () => {
    const { view } = pageWithView();
    const list = NativeNode.element('div', 0);
    list.className = 'list';
    const field = NativeNode.element('input', 0);
    view.appendChild(list);
    view.appendChild(field);
    flushPage();

    // Its own height comes with its layout, as `clientHeight` does on the web.
    fake(list).listeners.get('layoutchange')!({ detail: { height: 480 } });
    expect(list.clientHeight).toBe(480);

    invoked = [];
    list.scrollTop = 200;
    list.scrollTo({ top: 5000, behavior: 'smooth' });
    field.focus();
    field.blur();
    expect(invoked).toEqual([]);

    await Bun.sleep(1);
    expect(invoked).toEqual([
      ['scroll-view', 'scrollTo', { offset: 200, smooth: false }],
      ['scroll-view', 'scrollTo', { offset: 5000, smooth: true }],
      ['input', 'focus', {}],
      ['input', 'blur', {}],
    ]);
  });
});

it('passes typed text to `input` and calls setValue only for a different value', () => {
  const { view } = pageWithView();
  const input = NativeNode.element('input', 0);
  view.appendChild(input);

  const texts: unknown[] = [];
  input.addEventListener('input', () => {
    texts.push(input.value);
  });
  fake(input).listeners.get('input')!({ detail: { value: 'Buy' } });
  expect(texts).toEqual(['Buy']);
  expect(inputText(input.element!)).toBe('Buy');

  // Writing back what the user typed changes nothing; clearing it calls setValue.
  input.value = 'Buy';
  expect(setValues).toEqual([]);
  input.value = '';
  // Not in the middle of the app's update, where Lynx could answer with an event.
  expect(setValues).toEqual([]);
  flushPage();
  expect(setValues).toEqual(['']);

  // Lynx reports that change as an input of its own, which is not the user's.
  fake(input).listeners.get('input')!({ detail: { value: '' } });
  expect(texts).toEqual(['Buy']);
  fake(input).listeners.get('input')!({ detail: { value: 'E' } });
  expect(texts).toEqual(['Buy', 'E']);
});

/** A field in a form that empties it as it is sent, as a list of things to do does, with the focus in it. */
function fieldInForm() {
  const { view } = pageWithView();
  const [form, input] = [NativeNode.element('form', 0), NativeNode.element('input', 0)];
  form.appendChild(input);
  view.appendChild(form);
  input.value = 'Buy milk';
  flushPage();
  form.addEventListener('submit', (event) => {
    (event as Event).preventDefault();
    calls.push('handler');
    input.value = '';
  });
  fake(input).listeners.get('focus')!({});
  return input;
}

it('has Lynx keep the focus in a field after Enter, and gives it no focus of its own', () => {
  const input = fieldInForm();
  expect(fake(input).attributes.get('confirm-enter')).toBe(true);
  calls = [];
  // Lynx reports Enter as `confirm`.
  fake(input).listeners.get('confirm')!({});
  flushPage();
  expect(calls.filter((call) => call !== 'flush')).toEqual(['handler', 'ui setValue']);
});

it('leaves Enter in a <textarea> for new lines, unless its key says something else', () => {
  const words = NativeNode.element('textarea', 0);
  expect(fake(words).attributes.get('confirm-enter')).toBeUndefined();
  words.setAttribute('enterkeyhint', 'send');
  expect(fake(words).attributes.get('confirm-enter')).toBe(true);
  words.removeAttribute('enterkeyhint');
  expect(fake(words).attributes.get('confirm-enter')).toBe(false);
});

it('has the keyboard leave the words alone where a field asks for it', () => {
  const handle = NativeNode.element('input', 0);
  const asked = () => ['autocapitalize', 'ios-auto-correct', 'ios-spell-check'].map((name) => fake(handle).attributes.get(name));
  expect(asked()).toEqual([undefined, undefined, undefined]);

  handle.setAttribute('autocapitalize', 'none');
  handle.setAttribute('autocorrect', 'off');
  handle.setAttribute('spellcheck', 'false');
  expect(asked()).toEqual(['none', false, false]);

  handle.removeAttribute('autocapitalize');
  handle.removeAttribute('autocorrect');
  handle.removeAttribute('spellcheck');
  expect(asked()).toEqual(['sentences', true, true]);
});

it('gives Lynx a drawing as one text, once for all that changes at a time', () => {
  const { view } = pageWithView();
  const svg = NativeNode.element('svg', 0);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('width', '24');
  const path = NativeNode.shape('path');
  path.setAttribute('d', 'M0 0h4');
  path.setAttribute('data-aw-s-ab', '');
  svg.appendChild(path);
  view.appendChild(svg);

  // Not before the flush, and what belongs to the element stays out of it.
  expect(fake(svg).attributes.has('content')).toBe(false);
  flushPage();
  expect(fake(svg).attributes.get('content')).toBe('<svg fill="black" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h4"/></svg>');
  expect(fake(svg).attributes.get('inline-styles')).toBe('--auwla-own-width: 24px; --auwla-own-ratio: 1; ');
  expect(fake(svg).children).toEqual([]);

  // Words in a drawing are its own.
  const words = NativeNode.shape('text');
  words.appendChild(nativeText('Tom & Jerry'));
  svg.appendChild(words);
  path.remove();
  flushPage();
  expect(fake(svg).attributes.get('content')).toBe('<svg fill="black" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><text>Tom &amp; Jerry</text></svg>');

  expect(() => words.addEventListener('click', () => {})).toThrow('Listen on the <svg>');
});

it('limits a part of a drawing once, where Lynx gives a clip and a mask to all that is in it, and before its transform', () => {
  const { view } = pageWithView();
  const svg = NativeNode.element('svg', 0);
  const shape = (tag: string, attributes: Record<string, string>, parent: InstanceType<typeof NativeNode>) => {
    const node = NativeNode.shape(tag);
    Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
    parent.appendChild(node);
    return node;
  };
  const frame = shape('g', { 'clip-path': 'url(#round)' }, svg);
  const moved = shape('g', { transform: 'translate(5 5)', mask: 'url(#soft)' }, frame);
  shape('path', { d: 'M0 0h4', transform: 'scale(2)' }, moved);
  shape('use', { href: '#dot', transform: 'scale(2)' }, moved);
  // A clip holds shapes and no groups, so what is in one stays as it is.
  shape('path', { d: 'M0 0h9', 'clip-path': 'url(#round)' }, shape('clipPath', { id: 'both' }, svg));
  shape('path', { id: 'plain', d: 'M0 0h8', mask: 'none' }, svg);
  shape('path', { id: 'one', d: 'M0 0h5', fill: 'red', transform: 'scale(3)', mask: 'url("#soft")' }, svg);
  shape('path', { d: 'M0 0h3', mask: 'url(#solid)' }, svg);
  shape('path', { d: 'M0 0h7', fill: 'white' }, shape('mask', { id: 'soft' }, svg));
  shape('path', { d: 'M0 0h6' }, shape('mask', { id: 'solid', 'mask-type': 'alpha' }, svg));
  view.appendChild(svg);
  flushPage();
  const innermost = '<mask id="aw-innermost" maskUnits="userSpaceOnUse" x="0" y="0" width="1" height="1"/>';
  expect(fake(svg).attributes.get('content')).toBe('<svg fill="black" xmlns="http://www.w3.org/2000/svg">'
    + '<g><g clip-path="url(#round)"><g clip-path="none"><g>'
    + `<g transform="translate(5 5)">${innermost}`
    + '<g mask="url(#soft-over)"><g mask="url(#aw-innermost)"/><g mask="none"><g><path d="M0 0h4" transform="scale(2)"/><use href="#dot" transform="scale(2)"/></g></g></g></g>'
    + '</g></g></g></g>'
    + '<clipPath id="both"><path d="M0 0h9" clip-path="url(#round)"/></clipPath><path id="plain" d="M0 0h8" mask="none"/>'
    // Over a shape that has no other: once by how bright the mask's shapes are, and once by how opaque.
    + '<g id="one" transform="scale(3)"><g mask="url(#soft)"><g><g mask="none"><path d="M0 0h5" fill="#ff0000"/></g></g></g></g>'
    // One that goes by how opaque they are only, which Android's Lynx does not know.
    + `<g>${innermost}<g mask="url(#solid-over)"><g mask="url(#aw-innermost)"/><g mask="none"><path d="M0 0h3"/></g></g></g>`
    + '<mask id="soft"><path d="M0 0h7" fill="#ffffff"/></mask><mask id="solid" mask-type="alpha"><path d="M0 0h6"/></mask>'
    // What a <use> shows may have a mask, over which Lynx looks at how opaque a mask's shapes are, and not at how bright.
    + `<mask id="soft-over">${maskOverMasks('soft-over', '<path d="M0 0h7" fill="#ffffff"/>', [-300, -150, 900, 450])}</mask>`
    + `<mask id="solid-over">${maskByOpacity('solid-over', '<path d="M0 0h6"/>', [-300, -150, 900, 450])}</mask></svg>`);
  // Written in white, as Android's Lynx has no filter to make them so.
  expect(maskByOpacity('m', '<path fill="#123" stroke="none"/><path fill="url(#g)"/>', [0, 0, 9, 9])).toContain('<g fill="#fff"><path fill="#fff" stroke="none"/><path fill="url(#g)"/></g>');
});

it('reads an element\'s text as the DOM does, without the comments the runtime marks places with', () => {
  const { view } = pageWithView();
  const label = NativeNode.element('p', 0);
  view.appendChild(label);
  // A value slot: its opening comment, then the text its value wrote.
  label.appendChild(nativeRuntimeDocument.createComment('aw:value') as never);
  label.appendChild(nativeText('2 open'));

  expect(label.textContent).toBe('2 open');
  expect(view.textContent).toBe('2 open');
});

it('stops words that are in no element, which a native page would not show', () => {
  const { page, view } = pageWithView();
  const anchor = nativeText('');
  page.appendChild(anchor);

  const message = 'the text "Hello" is in no element';
  expect(() => {
    anchor.data = 'Hello';
  }).toThrow(message);
  expect(() => page.appendChild(nativeText('Hello'))).toThrow(message);

  // Those in an element that shows none of what is in it are for a browser that has no such element.
  const film = NativeNode.element('video', 0);
  film.appendChild(nativeText('Your browser shows no films.'));
  view.appendChild(film);
  flushPage();
  expect(fake(film).children).toEqual([]);

  expect(() => NativeNode.element('marquee', 0)).toThrow('<marquee> has no native element');
});

it('gives an element the inline styles its style attribute or style object sets', () => {
  const bar = NativeNode.element('div', 0);

  // A template's static style, then the runtime's writes: the whole text, or one property.
  bar.setAttribute('style', 'width: 10%; height: 6px');
  expect(fake(bar).attributes.get('inline-styles')).toBe('width: 10%; height: 6px');

  bar.style.setProperty('width', '40%');
  expect(fake(bar).attributes.get('inline-styles')).toBe('width: 40%; height: 6px;');

  bar.style.cssText = 'width: 75%;';
  expect(fake(bar).attributes.get('inline-styles')).toBe('width: 75%;');
  expect(bar.getAttribute('style')).toBe('width: 75%;');

  bar.style.removeProperty('width');
  expect(fake(bar).attributes.get('inline-styles')).toBe('');
});

it('makes an <img> a Lynx image, with its fit as the mode and its alt as the accessible label', () => {
  const picture = NativeNode.element('img', 0);
  expect(fake(picture).tag).toBe('image');

  picture.setAttribute('src', 'data:image/jpeg;base64,AAAA');
  picture.setAttribute('style', 'object-fit: cover');
  picture.setAttribute('alt', 'Kyoto at dusk');
  expect(fake(picture).attributes.get('src')).toBe('data:image/jpeg;base64,AAAA');
  expect(fake(picture).attributes.get('mode')).toBe('aspectFill');
  expect(fake(picture).attributes.get('accessibility-element')).toBe(true);
  expect(fake(picture).attributes.get('accessibility-label')).toBe('Kyoto at dusk');

  picture.setAttribute('style', 'object-fit: contain');
  expect(fake(picture).attributes.get('mode')).toBe('aspectFit');

  // An empty alt marks a decoration, which a screen reader skips.
  picture.setAttribute('alt', '');
  expect(fake(picture).attributes.get('accessibility-element')).toBe(false);
});

it('keeps a window menu item logical, and runs its select listeners when the head store fires one', () => {
  const item = NativeNode.element('menuitem', 0);
  expect(item.element).toBeUndefined();

  const selected: string[] = [];
  const listener = (event?: unknown) => {
    selected.push((event as { type: string }).type);
  };
  item.addEventListener('select', listener);
  item.dispatchEvent({ type: 'select' });
  expect(selected).toEqual(['select']);

  // No Lynx listener stands behind it, and once removed nothing runs.
  item.removeEventListener('select', listener);
  item.dispatchEvent({ type: 'select' });
  expect(selected).toEqual(['select']);
});

it('resolves SVG currentColor from ancestor CSS color, hides leaving z-index nodes, and strips aw-toggle for descendant appearance: none', async () => {
  const { setStyleNotes } = await import('../../lynx/styles/style-notes');
  const { cssContext, toLynxCss } = await import('../../src/css/lynx-css');
  const css = '.brand{color:white}.bar{z-index:2}.toggle input{appearance:none}';
  const ctx = cssContext([css]);
  toLynxCss(css, ctx);
  setStyleNotes(ctx.notes);

  try {
    const page = NativeNode.page(fakeElement('page') as never);

    // 1. SVG `currentColor` resolves from ancestor `.brand { color: white }`.
    const brand = NativeNode.element('div', 0);
    brand.className = 'brand';
    const icon = NativeNode.element('span', 0);
    icon.innerHTML = '<svg viewBox="0 0 24 24" stroke="currentColor"><path d="M1 1"/></svg>';
    brand.appendChild(icon);
    page.appendChild(brand);
    flushPage();
    const svg = icon.childNodes[0]!;
    expect(fake(svg).attributes.get('content')).toBe('<svg fill="black" viewBox="0 0 24 24" stroke="#ffffff"><path d="M1 1"/></svg>');

    // 2. Leaving ancestor hides deep `z-index` descendant and defers removal to the second flush.
    const chat = NativeNode.element('div', 0);
    const bar = NativeNode.element('header', 0);
    bar.className = 'bar';
    chat.appendChild(bar);
    page.appendChild(chat);
    flushPage();
    page.removeChild(chat);
    expect(fake(bar).attributes.get('inline-styles')).toBe('display: none !important;');
    expect(fake(chat).attributes.get('inline-styles')).toBe('display: none !important;');
    // Still attached until flushPage() completes the two-flush teardown.
    // The app stands in what scrolls the page.
    expect(fake(page).children[0]!.children).toContain(fake(chat));
    flushPage();
    expect(fake(page).children[0]!.children).not.toContain(fake(chat));

    // Re-inserting restores its inline styles.
    page.appendChild(chat);
    // Nothing of its own, in words that have Lynx take the other away (`lynx/styles/show-style.ts`).
    expect(fake(bar).attributes.get('inline-styles')).toBe('--aw-none: 0;');

    // 3. Descendant `.toggle input { appearance: none }` strips `.aw-toggle` once inserted.
    const label = NativeNode.element('label', 0);
    label.className = 'toggle';
    const checkbox = NativeNode.element('input', 0);
    checkbox.setAttribute('type', 'checkbox');
    label.appendChild(checkbox);
    page.appendChild(label);
    expect(fake(checkbox).classes).not.toContain('aw-toggle');

    // 4. Toggling `input.type` between `password` and `text` swaps the native `<input>` element
    //    and preserves its value so hosts that only read `type="password"` at creation unmask it.
    const password = NativeNode.element('input', 0);
    password.type = 'password';
    const firstEl = fake(password);
    expect(firstEl.attributes.get('type')).toBe('password');
    password.type = 'text';
    expect(fake(password)).not.toBe(firstEl);
    expect(fake(password).attributes.get('type')).toBe('text');

    // 5. Detaching `display: none` children from Flow parent and re-attaching when visible again.
    const shell = NativeNode.element('div', 0);
    const rail = NativeNode.element('nav', 0);
    shell.appendChild(rail);
    page.appendChild(shell);
    flushPage();
    expect(fake(shell).children).toContain(fake(rail));

    const hideCss = '.hidden-mobile{display:none}';
    const hideCtx = cssContext([hideCss]);
    toLynxCss(hideCss, hideCtx);
    setStyleNotes(hideCtx.notes);
    rail.className = 'hidden-mobile';
    flushPage();
    expect(fake(shell).children).not.toContain(fake(rail));

    rail.className = '';
    flushPage();
    expect(fake(shell).children).toContain(fake(rail));

    // 6. Theme-aware SVG `currentColor`: `var(--ink-2)` resolves to light or dark theme dynamically.
    const { setPageClasses } = await import('../../lynx/styles/style-notes');
    const themeCss = ":root{--ink-2:#4b5565}:root[data-theme='dark']{--ink-2:#b4bccb}.icon-button{color:var(--ink-2)}";
    const themeCtx = cssContext([themeCss]);
    toLynxCss(themeCss, themeCtx);
    setStyleNotes(themeCtx.notes);
    const darkClass = themeCtx.notes.attributes.find((a) => a.name === 'data-theme' && a.value === 'dark')!.className;

    const btn = NativeNode.element('button', 0);
    btn.className = 'icon-button';
    const ic = NativeNode.element('span', 0);
    ic.innerHTML = '<svg viewBox="0 0 24 24" stroke="currentColor"><path d="M1 1"/></svg>';
    btn.appendChild(ic);
    page.appendChild(btn);

    setPageClasses([]);
    flushPage();
    expect(fake(ic.childNodes[0]!).attributes.get('content')).toContain('stroke="#4b5565"');

    setPageClasses([darkClass]);
    redrawWithin(page);
    flushPage();
    expect(fake(ic.childNodes[0]!).attributes.get('content')).toContain('stroke="#b4bccb"');
    setPageClasses([]);

    // A rule for what stands in something else is for that alone, also where an attribute or a tag says in what.
    const placedCss = ".icon-button{color:#111}[data-look] .icon-button{color:#222}:root[data-theme='dark'] nav .icon-button{color:#333}";
    const placedCtx = cssContext([placedCss]);
    toLynxCss(placedCss, placedCtx);
    setStyleNotes(placedCtx.notes);
    const stroke = () => {
      flushPage();
      return /stroke="([^"]*)"/.exec(String(fake(ic.childNodes[0]!).attributes.get('content')))?.[1];
    };
    redrawWithin(page);
    expect(stroke()).toBe('#111');
    const nav = NativeNode.element('nav', 0);
    page.appendChild(nav);
    nav.appendChild(btn);
    nav.setAttribute('data-look', '');
    expect(stroke()).toBe('#222');
    nav.removeAttribute('data-look');
    expect(stroke()).toBe('#111');
    setPageClasses([placedCtx.notes.attributes.find((a) => a.name === 'data-theme')!.className]);
    page.tellThoseWithin();
    expect(stroke()).toBe('#333');
    setPageClasses([]);

    // 7. `!important` icon color wins over `.icon-button`, and `:hover` does not overwrite resting color.
    const hoverCss = '.new{color:white !important}.icon-button{color:#4b5565}.icon-button:hover{color:#000}';
    const hoverCtx = cssContext([hoverCss]);
    toLynxCss(hoverCss, hoverCtx);
    setStyleNotes(hoverCtx.notes);
    const plusBtn = NativeNode.element('a', 0);
    plusBtn.className = 'icon-button new';
    const plusIcon = NativeNode.element('span', 0);
    plusIcon.innerHTML = '<svg viewBox="0 0 24 24" stroke="currentColor"><path d="M1 1"/></svg>';
    plusBtn.appendChild(plusIcon);
    page.appendChild(plusBtn);
    flushPage();
    expect(fake(plusIcon.childNodes[0]!).attributes.get('content')).toContain('stroke="#ffffff"');

    // 8. Desktop HTML `<img>` without explicit height applies intrinsic width, aspect-ratio, and non-stretching mode on load.
    const img = NativeNode.element('img', 0);
    page.appendChild(img);
    fake(img).listeners.get('load')!({ detail: { width: 800, height: 400 } });
    expect(fake(img).attributes.get('inline-styles')).toContain('width: 800px; aspect-ratio: 2;');
    expect(fake(img).attributes.get('mode')).toBe('aspectFit');

    // 9. Descendant `object-fit` rules (`.stage img`, `.photo img`) apply when `<img>` is inserted under its ancestor,
    // and `auto-size` turns off only when both width and height are explicitly given so Fresco can decode at view size.
    const fitCss = '.stage img{max-width:100%;max-height:100%;object-fit:contain}.photo img{object-fit:cover}.card img{width:100%;height:100%;object-fit:cover}';
    const fitCtx = cssContext([fitCss]);
    toLynxCss(fitCss, fitCtx);
    setStyleNotes(fitCtx.notes);
    const stage = NativeNode.element('div', 0);
    stage.className = 'stage';
    const stageImg = NativeNode.element('img', 0);
    stage.appendChild(stageImg);
    page.appendChild(stage);
    expect(fake(stageImg).attributes.get('mode')).toBe('aspectFit');
    expect(fake(stageImg).attributes.get('auto-size')).toBe(true);
    const photo = NativeNode.element('button', 0);
    photo.className = 'photo';
    const photoImg = NativeNode.element('img', 0);
    photo.appendChild(photoImg);
    page.appendChild(photo);
    expect(fake(photoImg).attributes.get('mode')).toBe('aspectFill');
    expect(fake(photoImg).attributes.get('auto-size')).toBe(true);
    const card = NativeNode.element('div', 0);
    card.className = 'card';
    const cardImg = NativeNode.element('img', 0);
    card.appendChild(cardImg);
    page.appendChild(card);
    expect(fake(cardImg).attributes.get('mode')).toBe('aspectFill');
    expect(fake(cardImg).attributes.get('auto-size')).toBe(false);
  } finally {
    setStyleNotes(undefined);
  }
});

/** Run `check` with the notes of this CSS, and without them again after it. */
async function withStyles(css: string, check: () => void | Promise<void>): Promise<void> {
  const { setStyleNotes } = await import('../../lynx/styles/style-notes');
  const { cssContext, toLynxCss } = await import('../../src/css/lynx-css');
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  try {
    await check();
  } finally {
    setStyleNotes(undefined);
  }
}

it('puts the app of a page in what scrolls it', () => {
  const page = NativeNode.page(fakeElement('page') as never);
  const app = NativeNode.element('main', 0);
  page.appendChild(app);
  flushPage();
  const [scroller] = fake(page).children;
  expect(scroller!.tag).toBe('scroll-view');
  expect(scroller!.children).toEqual([fake(app)]);
  page.removeChild(app);
  flushPage();
  expect(scroller!.children).toEqual([]);
});

it('has all of a list in its scroller, however little of it the list may show', async () => {
  await withStyles('.people{max-height:300px;overflow-y:auto}', () => {
    const list = NativeNode.element('ul', 0);
    list.className = 'people';
    NativeNode.page(fakeElement('page') as never).appendChild(list);
    flushPage();
    const [inside] = fake(list).children;
    // It has the class of the list as well, and Lynx takes no `none` for a limit.
    expect(inside!.classes).toContain('people');
    expect(inside!.attributes.get('inline-styles')).toContain('max-height: 10000000px !important;');
  });
});

it('lifts a limit that an element lifts in its own style', () => {
  const box = NativeNode.element('div', 0);
  box.setAttribute('style', 'max-height: none; max-width: 40px');
  expect(fake(box).attributes.get('inline-styles')).toBe('max-height: 10000000px; max-width: 40px');
});

it('shows words with the letters their style asks for, and keeps them as they were written', async () => {
  await withStyles('.loud{text-transform:uppercase}.plain{text-transform:none}', () => {
    const box = NativeNode.element('p', 0);
    box.className = 'loud';
    const words = nativeText('Open a store');
    box.appendChild(words);
    const inner = NativeNode.element('b', 0);
    inner.className = 'plain';
    const own = nativeText('@kanso');
    inner.appendChild(own);
    box.appendChild(inner);
    NativeNode.page(fakeElement('page') as never).appendChild(box);
    flushPage();
    expect(fake(words).attributes.get('text')).toBe('OPEN A STORE');
    expect(words.data).toBe('Open a store');
    expect(fake(own).attributes.get('text')).toBe('@kanso');

    words.data = 'Closed';
    expect(fake(words).attributes.get('text')).toBe('CLOSED');

    // A class that comes or goes changes the words that are there.
    box.className = '';
    flushPage();
    expect(fake(words).attributes.get('text')).toBe('Closed');
    box.className = 'loud';
    flushPage();
    expect(fake(words).attributes.get('text')).toBe('CLOSED');
  });
});

it('gives the copy of a field in a template its type, so that what is typed in it is hidden', () => {
  const template = NativeNode.element('input', 0);
  template.setAttribute('placeholder', 'Password');
  template.setAttribute('type', 'password');
  template.setAttribute('class', 'secret');
  const copy = template.cloneNode(true);
  expect(copy.field?.sort).toBe('text');
  expect(['type', 'placeholder'].map((name) => fake(copy).attributes.get(name))).toEqual(['password', 'Password']);
  expect(fake(copy).classes).toBe(fake(template).classes);

  // Shown and hidden again, as by the eye beside it, it is another Lynx field each time, with the text.
  copy.value = 'ama123';
  copy.type = 'text';
  expect([fake(copy).attributes.get('type'), copy.value]).toEqual(['text', 'ama123']);

  // One that Lynx has no field for is a box, with what its other attributes say.
  const slider = NativeNode.element('input', 0);
  slider.setAttribute('max', '10');
  slider.setAttribute('value', '4');
  slider.setAttribute('type', 'range');
  expect([slider, slider.cloneNode(true)].map(({ field, value }) => [field?.sort, value])).toEqual([['range', '4'], ['range', '4']]);
});

it('takes letters and the color of an icon from the look around them, also once that is another', async () => {
  const css = ':root{--ink:#111;--letters:none}[data-look="a"]{--ink:#a00;--letters:uppercase}[data-look="b"]{--ink:#0b0}'
    + '.title{color:var(--ink);text-transform:var(--letters)}';
  await withStyles(css, () => {
    const store = NativeNode.element('div', 0);
    store.setAttribute('data-look', 'a');
    const title = NativeNode.element('h1', 0);
    title.className = 'title';
    const words = nativeText('Volt Kiosk');
    title.appendChild(words);
    const icon = NativeNode.element('span', 0);
    icon.className = 'title';
    icon.innerHTML = '<svg viewBox="0 0 24 24" stroke="currentColor"><path d="M1 1"/></svg>';
    store.appendChild(title);
    store.appendChild(icon);
    NativeNode.page(fakeElement('page') as never).appendChild(store);
    const shown = () => {
      flushPage();
      return [fake(words).attributes.get('text'), /stroke="([^"]*)"/.exec(String(fake(icon.childNodes[0]!).attributes.get('content')))?.[1]];
    };
    expect(shown()).toEqual(['VOLT KIOSK', '#a00']);

    store.setAttribute('data-look', 'b');
    expect(shown()).toEqual(['Volt Kiosk', '#0b0']);
    store.removeAttribute('data-look');
    expect(shown()).toEqual(['Volt Kiosk', '#111']);
    store.setAttribute('data-look', 'a');
    expect(shown()).toEqual(['VOLT KIOSK', '#a00']);
  });
});

it('gives a variable the value that a browser does', async () => {
  const { setPageClasses, valueAt } = await import('../../lynx/styles/style-notes');
  const css = ':root[data-theme="dark"]{--a:1px}[data-theme="dark"]{--b:1px}:root{--a:2px;--b:2px;--c:2px}[data-theme="dark"]{--c:1px}'
    + '.box{--none:initial;--same:inherit;--d:10 + 20}.outer{--none:red;--same:red}.use{color:var(--none) var(--same) var(--a) var(--b) var(--c) var(--d)}';
  await withStyles(css, () => {
    const [outer, box] = [NativeNode.element('div', 0), NativeNode.element('div', 0)];
    outer.className = 'outer';
    box.className = 'box';
    outer.appendChild(box);
    NativeNode.page(fakeElement('page') as never).appendChild(outer);
    setPageClasses(['aw-at-0']);
    const read = (text: string) => valueAt(text, box);
    // Of the page's own rules, the one that names more counts, and else the later one.
    expect(['var(--a)', 'var(--b)', 'var(--c)'].map(read)).toEqual(['1px', '2px', '1px']);
    expect(['var(--none, blue)', 'var(--none)', 'var(--same, blue)'].map(read)).toEqual(['blue', undefined, 'red']);
    // It stands there as it is written.
    expect(read('calc(var(--d) * 2)')).toBe('calc(10 + 20 * 2)');
    expect(read('url(avatar(1).png)')).toBe('url(avatar(1).png)');
    expect(read('var(--none, var(--a, 3px)) var(--a)')).toBe('1px 1px');
    setPageClasses([]);
  });
});

it('changes the letters of a text by a variable of the box around it', async () => {
  await withStyles('.loud{--t:uppercase;text-transform:var(--t)}', () => {
    const view = NativeNode.element('div', 0);
    view.className = 'loud';
    const line = NativeNode.element('p', 0);
    const words = nativeText('quiet');
    line.appendChild(words);
    view.appendChild(line);
    NativeNode.page(fakeElement('page') as never).appendChild(view);
    flushPage();
    expect(fake(words).attributes.get('text')).toBe('QUIET');
  });
});

it('gives a field its text once it is on the page, where Lynx refused it before', async () => {
  const frame = () => new Promise((resolve) => { setTimeout(resolve, 5); });
  const onPage = new Set<unknown>();
  let asked = 0;
  // Lynx's engine takes no element of Lynx's here, and throws.
  stubGlobal('WeakRef', class<T extends object> {
    constructor(private readonly held: T) {
      if ('classes' in held) {
        throw new TypeError('WeakRef: target must be an object');
      }
    }

    deref(): T {
      return this.held;
    }
  });
  stubGlobal('__InvokeUIMethod', (element: FakeElement, method: string, params: { value: unknown }, answered: (said: { code: number }) => void) => {
    asked += 1;
    const isThere = onPage.has(element);
    if (method === 'setValue' && isThere) setValues.push(params.value);
    answered({ code: isThere ? 0 : 2 });
  });
  const { page } = pageWithView();
  // As a form is made while the data around it loads: its texts are there, and it is not.
  const form = NativeNode.element('form', 0);
  const field = NativeNode.element('input', 0);
  const other = NativeNode.element('textarea', 0);
  form.append(field, other);
  pageMounted();
  try {
    field.value = 'Saddle';
    other.value = 'Leather';
    other.value = 'Tan leather';
    flushPage();
    expect(setValues).toEqual([]);
    // Waiting asks for no flush of its own, or it would go on for ever.
    await frame();
    calls = [];
    asked = 0;
    await frame();
    expect([calls, asked]).toEqual([[], 0]);

    onPage.add(field.element).add(other.element);
    page.appendChild(form);
    await frame();
    expect(setValues).toEqual(['Saddle', 'Tan leather']);
    flushPage();
    expect(setValues).toHaveLength(2);
    // It can still be emptied.
    field.value = '';
    flushPage();
    expect(setValues).toEqual(['Saddle', 'Tan leather', '']);
  } finally {
    pageMounted(false);
  }
});

it('shows what a timer or a promise changes with the next frame, once, and nothing that a flush has shown', async () => {
  const flushes = () => calls.filter((call) => call === 'flush').length;
  const frame = () => new Promise((resolve) => { setTimeout(resolve, 5); });
  // Another test may have left its app on the page, with a frame still to come.
  pageMounted(false);
  await frame();
  calls = [];
  const { page } = pageWithView();
  const title = NativeNode.element('p', 0);
  const words = nativeText('One');
  title.appendChild(words);
  page.appendChild(title);
  await frame();
  // Until the app is mounted, Lynx shows it all by itself.
  expect(flushes()).toBe(0);
  flushPage();

  pageMounted();
  try {
    calls = [];
    const changes: (() => void)[] = [
      () => { words.data = 'Two'; },
      () => { title.setAttribute('style', 'width: 40px'); },
      () => { title.className = 'large'; },
      () => { title.setAttribute('aria-label', 'A title'); },
      () => { page.appendChild(NativeNode.element('div', 0)); },
      () => { title.remove(); },
    ];
    for (const change of changes) {
      calls = [];
      change();
      expect(flushes()).toBe(0);
      await frame();
      expect(flushes()).toBe(1);
    }

    // Many at once are one, and none is left where a handler's flush came first.
    calls = [];
    changes.slice(0, 4).forEach((change) => change());
    page.appendChild(title);
    flushPage();
    await frame();
    expect(flushes()).toBe(1);
    await frame();
    expect(flushes()).toBe(1);
  } finally {
    pageMounted(false);
  }
});

describe('has Lynx make its copy of what an element inherits anew', () => {
  const css = '.tool.active{color:white}.card.on .label{font-weight:700}.wide{width:9px}.off:not(.dim){color:white}[data-theme="dark"] .card{color:white}';
  /** What a flush did, but for how often. */
  const flushed = () => {
    calls = [];
    flushPage();
    return calls;
  };
  function shown(classes: string) {
    const { page, view } = pageWithView();
    const node = NativeNode.element('div', 0);
    node.className = classes;
    view.appendChild(node);
    flushPage();
    return { page, view, node };
  }

  it('where a class gives the element a color of its own', async () => {
    await withStyles(css, () => {
      const { node } = shown('tool');
      node.className = 'tool active';
      // With the page's own value, so that those in it hear nothing.
      expect(flushed()).toEqual([
        'aw-html aw-div tool active implicit-animation: false',
        'flush',
        'aw-html aw-div tool active implicit-animation: null',
        'flush',
      ]);
      node.className = 'tool active wide';
      expect(flushed()).toEqual(['flush']);
    });
  });

  it('where a class that goes does', async () => {
    await withStyles(css, () => {
      const { node } = shown('off dim');
      node.className = 'off';
      expect(flushed()).toEqual([
        'aw-html aw-div off aw-not-0 implicit-animation: false',
        'flush',
        'aw-html aw-div off aw-not-0 implicit-animation: null',
        'flush',
      ]);
    });
  });

  it('where the class counts for what is in the element, for all of that', async () => {
    await withStyles(css, () => {
      const { node } = shown('card');
      node.className = 'card on';
      expect(flushed()).toEqual([
        'aw-html aw-div card on implicit-animation: true',
        'flush',
        'aw-html aw-div card on implicit-animation: null',
        'flush',
      ]);
    });
  });

  it("where the element's own style gives it one", async () => {
    await withStyles(css, () => {
      const { node } = shown('box');
      node.setAttribute('style', 'width: 4px');
      expect(flushed()).toEqual(['flush']);
      node.setAttribute('style', 'width: 4px; background-color: red; color: teal');
      expect(flushed()).toEqual([
        'aw-html aw-div box implicit-animation: false',
        'flush',
        'aw-html aw-div box implicit-animation: null',
        'flush',
      ]);
      // It has one now, so Lynx's copy has none.
      node.setAttribute('style', 'color: red');
      expect(flushed()).toEqual(['flush']);
    });
  });

  it('where all classes were off for a while', async () => {
    await withStyles(css, () => {
      const { view, node } = shown('tool active');
      view.undress();
      expect(flushed()).toEqual(['flush']);
      view.restyle();
      // Once, for all in it.
      expect(flushed()).toEqual([
        'aw-html aw-div implicit-animation: true',
        'flush',
        'aw-html aw-div implicit-animation: null',
        'flush',
      ]);
      expect(fake(node).classes).toBe('aw-html aw-div tool active');
    });
  });

  it('once what it is in is on the page, and not for what is new', async () => {
    await withStyles(css, () => {
      const { view } = pageWithView();
      flushPage();
      const holder = nativeRuntimeDocument.createDocumentFragment() as unknown as InstanceType<typeof NativeNode>;
      const node = NativeNode.element('div', 0);
      node.className = 'tool';
      node.className = 'tool active';
      expect(holder.isInheritedStale).toBe(false);
      holder.appendChild(node);
      node.className = 'tool';
      // A page that rests is held by one like this, and is gone over as it returns (`kept-pages.ts`).
      expect(holder.isInheritedStale).toBe(true);
      expect(flushed()).toEqual(['flush']);
      view.appendChild(node);
      expect(flushed().filter((call) => call.includes('implicit'))).toEqual([]);
    });
  });
});

it('has a color of the element itself in the variable that `currentColor` is', async () => {
  await withStyles('.dot{background-color:currentColor}', () => {
    const box = NativeNode.element('div', 0);
    box.setAttribute('style', 'width: 4px; color: teal');
    expect(fake(box).attributes.get('inline-styles')).toBe('--aw-color: teal; width: 4px; color: teal');
    box.setAttribute('style', 'border-color: currentColor');
    expect(fake(box).attributes.get('inline-styles')).toBe('border-color: var(--aw-color, black)');
  });
  await withStyles('.dot{color:red}', () => {
    const box = NativeNode.element('div', 0);
    box.setAttribute('style', 'color: teal');
    expect(fake(box).attributes.get('inline-styles')).toBe('color: teal');
  });
});

it('lays a fixed element over the fixed element it is in', async () => {
  await withStyles('.outer{position:fixed;z-index:95}.inner{position:fixed;z-index:90}', () => {
    const outer = NativeNode.element('div', 0);
    outer.className = 'outer';
    const inner = NativeNode.element('div', 0);
    inner.className = 'inner';
    outer.appendChild(inner);
    NativeNode.page(fakeElement('page') as never).appendChild(outer);
    flushPage();
    expect(fake(inner).attributes.get('inline-styles')).toContain('z-index: 95;');
    expect(fake(outer).attributes.get('inline-styles') ?? '').not.toContain('z-index');
  });
});
