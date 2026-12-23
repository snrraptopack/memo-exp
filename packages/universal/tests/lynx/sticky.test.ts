/** `position: sticky` on the desktop (`lynx/sticky.ts`): where the element goes as its scroller scrolls. */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { pageVariables, Sticky } from '../../lynx/sticky';

interface Box {
  top: number;
  height: number;
}

type Hear = (event: { detail: { scrollTop: number } }) => void;

let listeners: Hear[] = [];
/** How far the scroller is scrolled, as Lynx knows it. */
let scrolled = 0;

beforeEach(() => {
  listeners = [];
  scrolled = 0;
  stubGlobal('SystemInfo', { platform: 'Windows' });
  stubGlobal('__FlushElementTree', () => {});
  stubGlobal('__AddEventListener', (_element: unknown, _name: string, listener: Hear) => listeners.push(listener));
  stubGlobal('__RemoveEventListener', (_element: unknown, _name: string, listener: Hear) => {
    listeners = listeners.filter((one) => one !== listener);
  });
  // An element here is the box Lynx would give for it.
  stubGlobal('__InvokeUIMethod', (element: Box, method: string, _parameters: object, tell: (answer: object) => void) => {
    tell({ code: 0, data: method === 'getScrollInfo' ? { scrollTop: scrolled } : { ...element } });
  });
});
afterEach(unstubAllGlobals);

/** An element 100 px down a page of 1000 px, in a scroller at the top of the window. It is 40 px high. */
function page(top: number, parentHeight = 1000) {
  const element: Box = { top: 100, height: 40 };
  const parent: Box = { top: 0, height: parentHeight };
  const scroller: Box = { top: 0, height: 500 };
  const moves: number[] = [];
  const sticky = new Sticky(() => element as never, () => parent as never, scroller as never, top, (by) => moves.push(by));
  const scrollTo = async (scrollTop: number) => {
    scrolled = scrollTop;
    // As it is laid out: Lynx leaves out how far the element was moved.
    element.top = 100 - scrollTop;
    parent.top = -scrollTop;
    listeners.forEach((hear) => hear({ detail: { scrollTop } }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { sticky, scrollTo, moves };
}

it('stays at its `top` once the page has scrolled that far, and goes back', async () => {
  const { scrollTo, moves } = page(20);
  await scrollTo(50);
  expect(moves).toEqual([]);
  await scrollTo(200);
  expect(moves.at(-1)).toBe(120);
  await scrollTo(0);
  expect(moves.at(-1)).toBe(0);
});

it('stays where it is when Lynx is asked again', async () => {
  const { scrollTo, moves } = page(0);
  await scrollTo(200);
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(moves).toEqual([100]);
});

it('finds its place in a page that opens where the one before was scrolled to', async () => {
  scrolled = 300;
  const { moves } = page(0);
  await new Promise((resolve) => setTimeout(resolve, 200));
  // Lynx has the element at 100 in the window, so 400 down the page: nothing to do.
  expect(moves).toEqual([]);
});

it('does not leave its parent', async () => {
  const { scrollTo, moves } = page(0, 300);
  await scrollTo(900);
  // The parent ends at 300, and the element is 40 high and starts at 100.
  expect(moves.at(-1)).toBe(160);
});

it('is forgotten by the scroller when it sticks no more', async () => {
  const { sticky } = page(0);
  expect(listeners).toHaveLength(1);
  sticky.stop();
  expect(listeners).toHaveLength(0);
});

it('leaves it to Lynx on a phone', () => {
  expect(pageVariables()).toBe('');
  stubGlobal('SystemInfo', { platform: 'Android' });
  expect(pageVariables()).toContain('--aw-sticky: sticky;');
});
