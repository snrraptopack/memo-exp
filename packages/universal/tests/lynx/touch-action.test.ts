/** `touch-action` reaches the Lynx element of what has it, where Android's `PageView` reads it (`lynx/layout/touch-action.ts`). */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { cssContext, toLynxCss } from '../../src/css/lynx-css';

interface FakeElement {
  readonly attributes: Record<string, unknown>;
}

const fakeElement = (): FakeElement => ({ attributes: {} });

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

const { flushPage } = await import('../../lynx/tree/flush');
const { scrollingLeft } = await import('../../lynx/layout/touch-action');
const { NativeNode } = await import('../../lynx/tree/native-tree');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');

type Node = InstanceType<typeof NativeNode>;

const CSS = `
  .board { touch-action: none }
  .row { touch-action: pan-y }
  .row.open { touch-action: auto }
  .locked .card { touch-action: none }
  .touch-pan-x { --tw-pan-x: pan-x; touch-action: var(--tw-pan-x,) var(--tw-pan-y,) var(--tw-pinch-zoom,) }
`;

beforeEach(() => {
  stubGlobal('SystemInfo', { platform: 'Android' });
  for (const name of ['__CreateView', '__CreateText', '__CreateElement', '__CreateScrollView', '__CreateImage']) {
    stubGlobal(name, fakeElement);
  }
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: unknown) => { element.attributes[name] = value; });
  stubGlobal('__GetElementUniqueID', () => 1);
  for (const name of [
    '__SetID', '__AddInlineStyle', '__SetInlineStyles', '__SetClasses', '__GetParent', '__AddEventListener', '__RemoveEventListener',
    '__InvokeUIMethod', '__AppendElement', '__InsertElementBefore', '__RemoveElement',
  ]) {
    stubGlobal(name, () => {});
  }
  const context = cssContext([CSS]);
  toLynxCss(CSS, context);
  setStyleNotes(context.notes);
});

afterEach(() => {
  setStyleNotes(undefined);
  unstubAllGlobals();
});

function put(parent: Node, className: string, tag = 'div'): Node {
  const node = NativeNode.element(tag, 0);
  node.className = className;
  parent.appendChild(node);
  return node;
}

/** What the Lynx element of `node` was told, once the page has shown its changes. */
function told(node: Node): unknown {
  flushPage();
  return (node.element as unknown as FakeElement).attributes['touch-action'];
}

describe('touch-action', () => {
  it('is told to the element that a rule gives it, and taken back with the class', () => {
    const page = NativeNode.element('div', 0);
    const row = put(page, 'row');
    expect(told(row)).toBe('pan-y');
    row.className = 'row open';
    expect(told(row)).toBe(null);
    row.className = 'row';
    expect(told(row)).toBe('pan-y');
    expect(told(put(page, 'other'))).toBeUndefined();
  });

  it('follows the class of what the element is in', () => {
    const page = NativeNode.element('div', 0);
    const card = put(page, 'card');
    expect(told(card)).toBeUndefined();
    page.className = 'locked';
    expect(told(card)).toBe('none');
    page.className = '';
    expect(told(card)).toBe(null);
  });

  it('is told to a canvas, and to a <View>', () => {
    const page = NativeNode.element('div', 0);
    expect(told(put(page, 'board', 'canvas'))).toBe('none');
    const view = NativeNode.element('view', 0);
    view.className = 'board';
    page.appendChild(view);
    expect(told(view)).toBe('none');
  });

  it('counts in the element’s own style before any rule', () => {
    const page = NativeNode.element('div', 0);
    const row = put(page, 'row');
    row.setAttribute('style', 'color: red; touch-action: none');
    expect(told(row)).toBe('none');
    row.setAttribute('style', 'color: red');
    expect(told(row)).toBe('pan-y');
  });

  it('knows the variables that Tailwind writes it with', () => {
    expect(told(put(NativeNode.element('div', 0), 'touch-pan-x'))).toBe('pan-x');
  });

  it('says nothing on the desktop, where no finger scrolls', () => {
    stubGlobal('SystemInfo', { platform: 'windows' });
    expect(told(put(NativeNode.element('div', 0), 'board'))).toBeUndefined();
  });

  it('leaves one way, none, or both', () => {
    expect(['none', 'pinch-zoom', 'pan-left', 'pan-up pinch-zoom', 'pan-x pan-y', 'manipulation', 'auto'].map(scrollingLeft))
      .toEqual(['none', 'none', 'pan-x', 'pan-y', undefined, undefined, undefined]);
  });
});
