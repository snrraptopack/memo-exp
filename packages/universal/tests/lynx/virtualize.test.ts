/**
 * Virtualized HTML containers (`<div virtualize>`): turning an HTML scroll box into Lynx's `<list>`,
 * deferring off-screen row flow settlement until `componentAtIndex`, and jumping straight to the
 * bottom row on `scrollTop = scrollHeight`.
 */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { cssContext, toLynxCss } from '../../src/css/lynx-css';

interface FakeElement {
  readonly id: number;
  readonly tag: string;
  readonly children: FakeElement[];
  readonly attributes: Map<string, unknown>;
  classes: string;
}

type RowAt = (list: FakeElement, listId: number, index: number, operationId: number) => number;

let nextId = 1;
let listRowAt: RowAt | undefined;
let listElement: FakeElement | undefined;
let invoked: { readonly tag: string; readonly method: string; readonly params: unknown }[] = [];

function fakeElement(tag: string): FakeElement {
  return { id: nextId++, tag, children: [], attributes: new Map(), classes: '' };
}

function stubHost(): void {
  stubGlobal('SystemInfo', { platform: 'Android' });
  stubGlobal('__CreateView', () => fakeElement('view'));
  stubGlobal('__CreateText', () => fakeElement('text'));
  stubGlobal('__CreateRawText', (text: string) => {
    const el = fakeElement('raw-text');
    el.attributes.set('text', text);
    return el;
  });
  stubGlobal('__CreateElement', (tag: string) => fakeElement(tag));
  stubGlobal('__CreateScrollView', () => fakeElement('scroll-view'));
  stubGlobal('__CreateList', (_pageId: number, rowAt: RowAt) => {
    listRowAt = rowAt;
    listElement = fakeElement('list');
    return listElement;
  });
  stubGlobal('__SetInlineStyles', (el: FakeElement, text: string) => {
    el.attributes.set('inline-styles', text);
  });
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => {
    parent.children.push(child);
  });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    const at = parent.children.indexOf(before);
    parent.children.splice(at === -1 ? parent.children.length : at, 0, child);
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => {
    const at = parent.children.indexOf(child);
    if (at !== -1) parent.children.splice(at, 1);
  });
  stubGlobal('__GetParent', () => undefined);
  stubGlobal('__SetAttribute', (el: FakeElement, name: string, value: unknown) => {
    el.attributes.set(name, value);
  });
  stubGlobal('__SetID', () => {});
  stubGlobal('__SetClasses', (el: FakeElement, classes: string) => {
    el.classes = classes;
  });
  stubGlobal('__GetElementUniqueID', (el: FakeElement) => el.id);
  stubGlobal('__AddEventListener', () => {});
  stubGlobal('__RemoveEventListener', () => {});
  stubGlobal('__FlushElementTree', () => {});
  stubGlobal('__InvokeUIMethod', (el: FakeElement, method: string, params: unknown) => {
    invoked.push({ tag: el.tag, method, params });
  });
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({
  flushElementTree: () => {},
  isDestroyed: () => false,
  onMessage: () => () => {},
  sendMessage: () => {},
}));

const { NativeNode, nativeText } = await import('../../lynx/tree/native-tree');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');
const { flushPage } = await import('../../lynx/tree/flush');

const MESSAGES_CSS = `
  .messages { overflow-y: auto; display: flex; flex-direction: column; }
`;

describe('virtualize on HTML elements', () => {
  beforeEach(() => {
    nextId = 1;
    listRowAt = undefined;
    listElement = undefined;
    invoked = [];
    stubHost();
    const ctx = cssContext([MESSAGES_CSS]);
    toLynxCss(MESSAGES_CSS, ctx);
    setStyleNotes(ctx.notes);
  });

  afterEach(() => {
    setStyleNotes(undefined);
    unstubAllGlobals();
  });

  it('turns <div virtualize> into a Lynx <list> and keeps it across flow flushes', () => {
    const page = NativeNode.page(fakeElement('page') as never);
    const messages = NativeNode.element('div', 1);
    messages.setAttribute('virtualize', '');
    messages.className = 'messages';
    page.appendChild(messages);

    flushPage();

    expect(messages.outerElement).toBe(listElement as unknown as typeof messages.outerElement);
    expect((messages.outerElement as unknown as FakeElement).tag).toBe('list');
    expect(messages.isScrollable).toBe(true);
  });

  it('defers settling off-screen HTML row flows until componentAtIndex asks for them', () => {
    const page = NativeNode.page(fakeElement('page') as never);
    const messages = NativeNode.element('div', 1);
    messages.setAttribute('virtualize', '');
    messages.className = 'messages';
    page.appendChild(messages);

    const rows: InstanceType<typeof NativeNode>[] = [];
    for (let i = 0; i < 5; i++) {
      const row = NativeNode.element('div', 1);
      const p = NativeNode.element('p', 1);
      p.appendChild(nativeText(`Message ${i}`, false));
      row.appendChild(p);
      messages.appendChild(row);
      rows.push(row);
    }

    flushPage();

    // None of the rows have been materialized by Lynx yet, so their HTML flows have not placed children.
    for (const row of rows) {
      expect((row.outerElement as unknown as FakeElement).children).toHaveLength(0);
    }

    // Lynx asks for row 3 via componentAtIndex: only row 3 settles and attaches its Lynx subtree.
    const itemId = listRowAt!(listElement!, listElement!.id, 3, 1);
    expect(itemId).toBeGreaterThan(0);
    expect((rows[3]!.outerElement as unknown as FakeElement).children).toHaveLength(1);
    expect((rows[0]!.outerElement as unknown as FakeElement).children).toHaveLength(0);
    expect((rows[4]!.outerElement as unknown as FakeElement).children).toHaveLength(0);
  });

  it('jumps straight to the last row on scrollTop = scrollHeight before and after flush', async () => {
    const page = NativeNode.page(fakeElement('page') as never);
    const messages = NativeNode.element('div', 1);
    messages.setAttribute('virtualize', '');
    page.appendChild(messages);

    for (let i = 0; i < 40; i++) {
      messages.appendChild(NativeNode.element('div', 1));
    }

    // Before the first flush, `scrollHeight` estimates the list height and `scrollTop = scrollHeight`
    // sets `initial-scroll-index` directly to the last row (39).
    expect(messages.scrollHeight).toBeGreaterThan(0);
    messages.scrollTop = messages.scrollHeight;
    expect(listElement!.attributes.get('initial-scroll-index')).toBe(39);

    flushPage();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(invoked).toContainEqual({
      tag: 'list',
      method: 'scrollToPosition',
      params: { position: 39, alignTo: 'bottom', smooth: false },
    });
  });
});
