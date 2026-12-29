/** What a changing `<svg>` or `<canvas>` shows on the desktop (`elements/svg/shown-drawing.ts`): never nothing in between. */
import { afterEach, beforeEach, expect, it, jest, mock } from 'bun:test';
import type { ElementRef } from '@lynx-js/type-element-api';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';

interface FakeElement {
  content?: string;
  styles?: string;
  loaded?: () => void;
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() { flushes++; }, isDestroyed: () => false }));
stubGlobal('SystemInfo', { platform: 'windows' });
const { attachPage } = await import('../../lynx/tree/attached-page');
const { flushPage, pageMounted } = await import('../../lynx/tree/flush');
const { ShownDrawing } = await import('../../elements/svg/shown-drawing');

let flushes = 0;
/** The size that Lynx says, and the elements that are on the page beside what it holds itself. */
let size = { width: 600, height: 600 };
let beside: FakeElement[] = [];
/** The texts that each element was given, in order. */
let given: string[] = [];

const svg = (inside: string) => `<svg>${inside}</svg>`;
/** The same as the graphics card draws it. */
const quick = (inside: string) => `<svg>${inside}<g opacity="0.5"></g></svg>`;

function stubLynx(platform = 'windows'): void {
  stubGlobal('SystemInfo', { platform, pixelRatio: 1.5 });
  stubGlobal('__MAIN_THREAD__', true);
  stubGlobal('__CreateElement', () => ({}));
  stubGlobal('__GetElementUniqueID', () => 1);
  stubGlobal('__SetClasses', () => {});
  stubGlobal('__AppendElement', (_page: object, element: FakeElement) => { beside.push(element); });
  stubGlobal('__RemoveElement', (_page: object, element: FakeElement) => { beside = beside.filter((one) => one !== element); });
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__AddEventListener', (element: FakeElement, name: string, listener: () => void) => {
    expect(name).toBe('load');
    // Lynx tells nothing of what is heard of only once it is on the page.
    expect(beside).not.toContain(element);
    element.loaded = listener;
  });
  stubGlobal('__RemoveEventListener', (element: FakeElement) => { element.loaded = undefined; });
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: string) => {
    expect(name).toBe('content');
    element.content = value;
    given.push(`${beside.includes(element) ? 'beside' : 'page'} ${value}`);
  });
  stubGlobal('__InvokeUIMethod', (_element: object, _method: string, _wanted: object, answer: (result: object) => void) => answer({ code: 0, data: size }));
  stubGlobal('__GetComputedStyleByKey', () => '0px');
}

/** An element on the page that shows `first` already. */
function showing(first: string) {
  const element: FakeElement = {};
  const drawing = new ShownDrawing(element as unknown as ElementRef);
  drawing.show(first);
  given = [];
  return { element, drawing };
}

/** Lynx has the picture of what is drawn beside the page. */
function finish(): void {
  beside[0]!.loaded!();
  jest.advanceTimersByTime(0);
}

beforeEach(() => {
  jest.useFakeTimers();
  [flushes, size, beside, given] = [0, { width: 600, height: 600 }, [], []];
  stubLynx();
  attachPage({ element: {}, childNodes: [] } as unknown as Parameters<typeof attachPage>[0]);
  pageMounted();
  flushPage();
});

afterEach(() => {
  jest.runAllTimers();
  pageMounted(false);
  jest.useRealTimers();
  unstubAllGlobals();
});

it('shows the first drawing at once, as nothing is there to stay', () => {
  const { element } = showing(svg('one'));
  expect(element.content).toBe(svg('one'));
  expect(beside).toEqual([]);
});

it('keeps what a large one shows until the next has its picture', () => {
  const { element, drawing } = showing(svg('one'));
  drawing.show(svg('two'));
  expect(element.content).toBe(svg('one'));
  expect(beside[0]!.content).toBe(quick('two'));
  finish();
  expect(element.content).toBe(quick('two'));
  // It shows without anything else being changed.
  expect(flushes).toBeGreaterThan(0);
  // The other one still has it: Lynx keeps a picture only for as long as something shows it.
  expect(beside[0]!.content).toBe(quick('two'));
});

it('draws only the last of what comes while it is at one', () => {
  const { element, drawing } = showing(svg('one'));
  for (const text of ['two', 'three', 'four']) {
    drawing.show(svg(text));
  }
  finish();
  finish();
  expect(element.content).toBe(quick('four'));
  // The page's own has each text before the other lets go of it.
  expect(given).toEqual([`beside ${quick('two')}`, `page ${quick('two')}`, `beside ${quick('four')}`, `page ${quick('four')}`]);
  expect(beside.length).toBe(1);
});

it('draws it finely once nothing new comes, and lets the other one go', () => {
  const { element, drawing } = showing(svg('one'));
  drawing.show(svg('two'));
  finish();
  jest.advanceTimersByTime(300);
  expect(beside[0]!.content).toBe(svg('two'));
  expect(element.content).toBe(quick('two'));
  finish();
  expect(element.content).toBe(svg('two'));
  jest.advanceTimersByTime(2100);
  expect(beside).toEqual([]);
  expect(element.content).toBe(svg('two'));
});

it('leaves the fine one for something new', () => {
  const { element, drawing } = showing(svg('one'));
  drawing.show(svg('two'));
  finish();
  jest.advanceTimersByTime(300);
  drawing.show(svg('three'));
  expect(beside[0]!.content).toBe(quick('three'));
  finish();
  expect(element.content).toBe(quick('three'));
});

it('draws once what is no less fine by the card, and what the card draws anyway', () => {
  const { element, drawing } = showing(svg('one'));
  drawing.show(svg('squares'), true);
  finish();
  jest.advanceTimersByTime(300);
  expect(beside[0]!.content).toBe(quick('squares'));
  drawing.show(svg('<image href="a.png"/>'));
  finish();
  expect(element.content).toBe(svg('<image href="a.png"/>'));
  jest.advanceTimersByTime(300);
  expect(given.length).toBe(4);
});

it('shows a small one at once, which has its picture in time', () => {
  size = { width: 100, height: 100 };
  const { element, drawing } = showing(svg('one'));
  drawing.show(svg('two'));
  expect(element.content).toBe(svg('two'));
  expect(beside).toEqual([]);
});

it('shows it at once on a phone', () => {
  stubLynx('Android');
  const { element, drawing } = showing(svg('one'));
  drawing.show(svg('two'));
  expect(element.content).toBe(svg('two'));
});

it('gives Lynx nothing for the drawing that is there, or on its way', () => {
  const { element, drawing } = showing(svg('one'));
  drawing.show(svg('one'));
  expect(given).toEqual([]);
  drawing.show(svg('two'));
  drawing.show(svg('two'));
  finish();
  expect(given).toEqual([`beside ${quick('two')}`, `page ${quick('two')}`]);
  // It still gets its fine one, and another drawing after it.
  drawing.show(svg('two'));
  jest.advanceTimersByTime(300);
  finish();
  expect(element.content).toBe(svg('two'));
  drawing.show(svg('one'));
  finish();
  expect(element.content).toBe(quick('one'));
});

it('does not wait for ever, as a window that is not on the screen draws nothing', () => {
  const { element, drawing } = showing(svg('one'));
  drawing.show(svg('two'));
  jest.advanceTimersByTime(1100);
  expect(element.content).toBe(quick('two'));
});

it('is drawn in the very same size, without the padding and the border', () => {
  stubGlobal('__GetComputedStyleByKey', (_element: object, name: string) => (name.startsWith('padding') ? '19.999998px' : '5.333333px'));
  const { drawing } = showing(svg('one'));
  drawing.show(svg('two'));
  const [, width, height] = /width: ([\d.]+)px; height: ([\d.]+)px/.exec(beside[0]!.styles!)!.map(Number);
  // 600 without 2 × (20 + 5⅓) is 549⅓: 824 of the screen's pixels.
  expect(Math.trunc(width! * 1.5)).toBe(824);
  expect(Math.trunc(height! * 1.5)).toBe(824);
});
