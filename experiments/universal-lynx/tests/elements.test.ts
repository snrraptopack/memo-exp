import { afterEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../test-support/helpers';
import { createPressable, createText } from '../src/elements';

interface FakeElement {
  readonly children: FakeElement[];
  readonly attributes: Map<string, string>;
  readonly events: Map<string, () => void>;
  className: string;
}

function element(): FakeElement {
  return {
    children: [],
    attributes: new Map(),
    events: new Map(),
    className: '',
  };
}

function rawText(value: string): FakeElement {
  const node = element();
  node.attributes.set('text', value);
  return node;
}

function stubElements(): void {
  stubGlobal('__CreateView', element);
  stubGlobal('__CreateText', element);
  stubGlobal('__CreateRawText', rawText);
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => {
    parent.children.push(child);
  });
  stubGlobal('__SetAttribute', (node: FakeElement, key: string, value: string) => {
    node.attributes.set(key, value);
  });
  stubGlobal('__SetClasses', (node: FakeElement, value: string) => {
    node.className = value;
  });
  stubGlobal('__AddEventListener', (node: FakeElement, event: string, handler: () => void) => {
    node.events.set(event, handler);
  });
  stubGlobal('__RemoveEventListener', (node: FakeElement, event: string, handler: () => void) => {
    if (node.events.get(event) === handler) {
      node.events.delete(event);
    }
  });
}

afterEach(unstubAllGlobals);

it('updates a retained label and ignores taps after disable or disposal', () => {
  stubElements();

  const label = createText(1, 'Count 0');
  const text = (label.element as unknown as FakeElement).children[0]!;
  let count = 0;

  function increment(): void {
    count++;
    label.setText(`Count ${count}`);
  }

  const pressable = createPressable(1, label.element, increment);
  const control = pressable.element as unknown as FakeElement;
  const tap = control.events.get('tap')!;
  tap();
  expect(text.attributes.get('text')).toBe('Count 1');

  pressable.setDisabled(true);
  tap();
  expect(text.attributes.get('text')).toBe('Count 1');

  pressable.setDisabled(false);
  tap();
  expect(text.attributes.get('text')).toBe('Count 2');

  pressable.dispose();
  pressable.dispose();
  tap();
  expect(control.events.has('tap')).toBe(false);
  expect(text.attributes.get('text')).toBe('Count 2');
  expect((label.element as unknown as FakeElement).children[0]).toBe(text);
});
