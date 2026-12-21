/**
 * The native tree against a fake Lynx element API: classes, moves, removal and events. The
 * smoke tests (`npm run smoke`) run the same code in Lynxtron.
 */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../test-support/helpers';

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

function fakeElement(tag: string): FakeElement {
  return { id: nextId++, tag, children: [], attributes: new Map(), listeners: new Map(), classes: '' };
}

function stubLynx(): void {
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
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: unknown) => {
    element.attributes.set(name, value);
  });
  stubGlobal('__SetClasses', (element: FakeElement, classes: string) => {
    element.classes = classes;
  });
  stubGlobal('__AddEventListener', (element: FakeElement, event: string, listener: (event: unknown) => void) => {
    element.listeners.set(event, listener);
  });
  stubGlobal('__RemoveEventListener', (element: FakeElement, event: string) => {
    element.listeners.delete(event);
  });
  stubGlobal('__InvokeUIMethod', (_element: FakeElement, method: string, params: { value: unknown }) => {
    calls.push(`ui ${method}`);
    if (method === 'setValue') setValues.push(params.value);
  });
}

// The tree flushes Lynx's element tree and asks whether the host is closing.
mock.module('@lynx-js/lynx-runtime/mts', () => ({
  flushElementTree() {
    calls.push('flush');
  },
  isDestroyed: () => false,
}));

const { NativeNode, nativeComment, nativeText } = await import('../src/native-tree');
const { inputText } = await import('../src/elements');

beforeEach(() => {
  nextId = 1;
  calls = [];
  setValues = [];
  stubLynx();
});

afterEach(unstubAllGlobals);

/** A page with a view on it, as a mounted app has. */
function pageWithView() {
  const page = NativeNode.page(fakeElement('page') as never);
  const view = NativeNode.element('view', 0);
  page.appendChild(view);
  return { page, view };
}

function fake(node: { element?: unknown }): FakeElement {
  return node.element as FakeElement;
}

it('gives an element its scope classes, its authored class and the disabled class', () => {
  const button = NativeNode.element('pressable', 0);
  button.setAttribute('data-aw-s-ab-cd', '');
  button.className = 'add primary';
  expect(fake(button).classes).toBe('aw-s-ab-cd add primary');

  // The runtime writes `disabled` as a present or absent attribute.
  button.setAttribute('disabled', '');
  expect(fake(button).classes).toBe('aw-s-ab-cd add primary aw-disabled');
  button.removeAttribute('disabled');
  expect(fake(button).classes).toBe('aw-s-ab-cd add primary');
});

it('moves a view with its Lynx element, past logical anchors, without making a new one', () => {
  const { view } = pageWithView();
  const [first, anchor, second] = [NativeNode.element('view', 0), nativeComment(), NativeNode.element('view', 0)];
  view.appendChild(first);
  view.appendChild(anchor);
  view.appendChild(second);
  expect(fake(view).children).toEqual([fake(first), fake(second)]);

  // Moving `first` last: Lynx keeps the same element and only reorders it.
  view.appendChild(first);
  expect(view.childNodes).toEqual([anchor, second, first]);
  expect(fake(view).children).toEqual([fake(second), fake(first)]);

  // Inserting before the anchor puts the element before the next native sibling.
  view.insertBefore(first, anchor);
  expect(fake(view).children).toEqual([fake(first), fake(second)]);
});

it('takes a removed subtree apart innermost first, and puts it back when inserted again', () => {
  const { view } = pageWithView();
  const row = NativeNode.element('view', 0);
  const label = NativeNode.element('text', 0);
  label.appendChild(nativeText('Buy milk', true));
  row.appendChild(label);
  view.appendChild(row);

  calls = [];
  view.removeChild(row);
  const [rawId, labelId, rowId, viewId] = [fake(label.firstChild!).id, fake(label).id, fake(row).id, fake(view).id];
  // The raw text leaves its label, the label leaves the row, then the row leaves the view.
  expect(calls).toEqual([
    `remove ${rawId} from ${labelId}`,
    `remove ${labelId} from ${rowId}`,
    'flush',
    `remove ${rowId} from ${viewId}`,
  ]);
  // The row still holds its label here, ready to be inserted again.
  expect(row.firstChild).toBe(label);

  view.appendChild(row);
  expect(fake(row).children).toEqual([fake(label)]);
  expect(fake(label).children).toEqual([fake(label.firstChild!)]);
  expect(fake(view).children).toEqual([fake(row)]);
});

it('runs press listeners only while the view is on the page and enabled', () => {
  const { view } = pageWithView();
  const button = NativeNode.element('pressable', 0);
  view.appendChild(button);

  const pressed: unknown[] = [];
  button.addEventListener('press', () => {
    pressed.push('press');
  });
  // Lynx reports a tap.
  fake(button).listeners.get('tap')!({});
  expect(pressed).toEqual(['press']);

  button.setAttribute('disabled', '');
  fake(button).listeners.get('tap')!({});
  button.removeAttribute('disabled');

  // A tap still queued for a view that has left the page does nothing.
  view.removeChild(button);
  fake(button).listeners.get('tap')!({});
  expect(pressed).toEqual(['press']);
});

it('passes typed text to changetext and calls setValue only for a different value', () => {
  const { view } = pageWithView();
  const input = NativeNode.element('textinput', 0);
  view.appendChild(input);

  const texts: unknown[] = [];
  input.addEventListener('changetext', (text) => {
    texts.push(text);
  });
  fake(input).listeners.get('input')!({ detail: { value: 'Buy' } });
  expect(texts).toEqual(['Buy']);
  expect(inputText(input.element!)).toBe('Buy');

  // Writing back what the user typed changes nothing; clearing it calls setValue.
  input.value = 'Buy';
  expect(setValues).toEqual([]);
  input.value = '';
  expect(setValues).toEqual(['']);
});

it('keeps the focus in a text input after Enter, once the handler has cleared it', () => {
  const { view } = pageWithView();
  const input = NativeNode.element('textinput', 0);
  view.appendChild(input);
  input.value = 'Buy milk';

  input.addEventListener('submit', () => {
    // The handler clears the draft, as the todo app's `add` does.
    calls.push('handler');
    input.value = '';
  });

  calls = [];
  // Lynx reports Enter as `confirm`.
  fake(input).listeners.get('confirm')!({});
  expect(calls).toEqual(['handler', 'ui setValue', 'flush', 'ui focus']);
});

it('stops text that is not inside a <Text>, which a native host would not show', () => {
  const { view } = pageWithView();
  const anchor = nativeText('', false);
  view.appendChild(anchor);

  expect(() => {
    anchor.data = 'Hello';
  }).toThrow('the text "Hello" is not inside a <Text>');
  expect(() => NativeNode.element('div', 0)).toThrow('<div> has no native element');
});

it('gives an element the inline styles its style attribute or style object sets', () => {
  const bar = NativeNode.element('view', 0);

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

it('makes an Image a Lynx image, with its fit as the mode and its alt as the accessible label', () => {
  const picture = NativeNode.element('image', 0);
  expect(fake(picture).tag).toBe('image');

  picture.setAttribute('src', 'data:image/jpeg;base64,AAAA');
  picture.setAttribute('fit', 'cover');
  picture.setAttribute('alt', 'Kyoto at dusk');
  expect(fake(picture).attributes.get('src')).toBe('data:image/jpeg;base64,AAAA');
  expect(fake(picture).attributes.get('mode')).toBe('aspectFill');
  expect(fake(picture).attributes.get('accessibility-element')).toBe(true);
  expect(fake(picture).attributes.get('accessibility-label')).toBe('Kyoto at dusk');

  picture.setAttribute('fit', 'contain');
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
