/** `position: sticky` on the desktop (`lynx/layout/sticky.ts`): where the element goes as its scroller scrolls. */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { flushPage, pageChanged, pageMounted } from '../../lynx/tree/flush';
import { listenAgain, listen, silence, unlisten } from '../../lynx/tree/listeners';
import { layersChanged, pageVariables, recheckSticky, Sticky, type StickyState } from '../../lynx/layout/sticky';

/** Where Lynx has an element in the window. An element here is the function that says so. */
interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}
type Element = () => Box;

type Hear = (event: { detail: { scrollTop: number } }) => void;

let listeners: Hear[] = [];

beforeEach(() => {
  listeners = [];
  stubGlobal('SystemInfo', { platform: 'Windows' });
  stubGlobal('__FlushElementTree', () => {});
  stubGlobal('__AddEventListener', (_element: unknown, _name: string, listener: Hear) => listeners.push(listener));
  stubGlobal('__RemoveEventListener', (_element: unknown, _name: string, listener: Hear) => {
    listeners = listeners.filter((one) => one !== listener);
  });
  stubGlobal('__InvokeUIMethod', (element: Element, _method: string, _parameters: object, tell: (answer: object) => void) => {
    tell({ code: 0, data: element() });
  });
});
afterEach(unstubAllGlobals);

const wait = (milliseconds = 0) => new Promise((resolve) => setTimeout(resolve, milliseconds));

interface Laid {
  /** How far down what is scrolled the element is. */
  natural?: number;
  /** How high the box is that it stays in. None for one right in what scrolls. */
  parentHeight?: number | undefined;
  canPin?: boolean;
  width?: number;
  left?: number;
}

/** An element 100 px down a page, in a scroller at the top of the window. It is 40 px high, and its parent 1000. */
function page(top: number, options: Laid = {}) {
  const laid = { natural: 100, parentHeight: 1000, canPin: false, width: 480, left: 0, around: 480, scrolled: 0, isLayer: false, ...options };
  const states: StickyState[] = [];
  const isPinned = () => states.at(-1)?.kind === 'fixed';
  const inPage = (): Box => ({ left: laid.left, top: laid.natural - laid.scrolled, width: laid.width, height: 40 });
  // Lynx leaves out how far the element was moved. Pinned, it is where it was pinned, and its spacer in its place.
  const element: Element = () => {
    const state = states.at(-1);
    return state?.kind === 'fixed' ? { ...state } : inPage();
  };
  const spacer: Element = inPage;
  const parent: Element = () => ({ left: 0, top: -laid.scrolled, width: laid.around, height: laid.parentHeight! });
  const scroller: Element = () => ({ left: 0, top: 0, width: 480, height: 500 });
  const sticky = new Sticky({
    element: () => element as never,
    parent: () => (laid.parentHeight === undefined ? undefined : parent as never),
    spacer: () => (isPinned() ? spacer as never : undefined),
    canPin: () => laid.canPin && !laid.isLayer,
    apply: (state) => states.push(state),
  }, scroller as never, top);
  const scrollTo = async (scrollTop: number) => {
    laid.scrolled = scrollTop;
    listeners.forEach((hear) => hear({ detail: { scrollTop } }));
    await wait();
  };
  return { sticky, scrollTo, states, laid, scroller };
}

it('is not `position: fixed` while a box around it is a layer, nor right after, and then again by itself', async () => {
  const { sticky, scrollTo, states, laid } = page(0, { canPin: true });
  try {
    await scrollTo(200);
    expect(states.at(-1)?.kind).toBe('fixed');

    // The page fades. Fixed in there, it would go up by all that is scrolled.
    laid.isLayer = true;
    layersChanged();
    flushPage();
    expect(states.at(-1)).toEqual({ kind: 'flow', by: 100 });

    // It fades back, which takes a moment.
    laid.isLayer = false;
    layersChanged();
    flushPage();
    await scrollTo(220);
    expect(states.at(-1)).toEqual({ kind: 'flow', by: 120 });

    await wait(800);
    expect(states.at(-1)?.kind).toBe('fixed');
  } finally {
    sticky.stop();
  }
});

it('stays at its `top` once a nested scroller has scrolled that far, and goes back', async () => {
  const { sticky, scrollTo, states } = page(20);
  try {
    await scrollTo(50);
    expect(states).toEqual([]);
    await scrollTo(200);
    expect(states.at(-1)).toEqual({ kind: 'flow', by: 120 });
    await scrollTo(0);
    expect(states.at(-1)).toEqual({ kind: 'flow', by: 0 });
  } finally {
    sticky.stop();
  }
});

it('stays where it is when Lynx is asked again', async () => {
  const { sticky, scrollTo, states } = page(0);
  try {
    await scrollTo(200);
    await wait(200);
    expect(states).toEqual([{ kind: 'flow', by: 100 }]);
  } finally {
    sticky.stop();
  }
});

it('finds its place in a page that opens where the one before was scrolled to', async () => {
  const { sticky, states, laid } = page(0, { natural: 400 });
  laid.scrolled = 300;
  try {
    await wait(200);
    // It is 100 down the window: nothing to do.
    expect(states).toEqual([]);
  } finally {
    sticky.stop();
  }
});

it('does not leave its parent', async () => {
  const { sticky, scrollTo, states } = page(0, { parentHeight: 300 });
  try {
    await scrollTo(900);
    // The parent ends at 300, and the element is 40 high and starts at 100.
    expect(states.at(-1)).toEqual({ kind: 'flow', by: 160 });
  } finally {
    sticky.stop();
  }
});

it('stays however far it is scrolled when it is right in what scrolls', async () => {
  for (const canPin of [true, false]) {
    const { sticky, scrollTo, states } = page(0, { parentHeight: undefined, canPin });
    try {
      await scrollTo(5000);
      expect(states.at(-1)).toEqual(canPin ? { kind: 'fixed', top: 0, left: 0, width: 480, height: 40 } : { kind: 'flow', by: 4900 });
    } finally {
      sticky.stop();
    }
  }
});

it('stays as the page gets longer while it scrolls', async () => {
  const { sticky, scrollTo, states, laid } = page(0, { canPin: true, parentHeight: 500 });
  try {
    await wait(200);
    // What it waited for is there. Nothing was still since.
    laid.parentHeight = 5000;
    for (const at of [200, 900, 2000, 4000]) {
      await scrollTo(at);
      expect(states.map(({ kind }) => kind)).toEqual(['fixed']);
    }
  } finally {
    sticky.stop();
  }
});

it('is pinned before anything scrolls when it is in its place already, and stays so', async () => {
  const { sticky, scrollTo, states } = page(0, { canPin: true, natural: 0, parentHeight: undefined });
  try {
    flushPage();
    expect(states).toEqual([{ kind: 'fixed', top: 0, left: 0, width: 480, height: 40 }]);
    for (const at of [3, 700, 0]) {
      await scrollTo(at);
    }
    expect(states).toHaveLength(1);
  } finally {
    sticky.stop();
  }
});

it('is not pinned before it has to be when its width goes by what is in it', async () => {
  const { sticky, scrollTo, states } = page(0, { canPin: true, natural: 0, width: 90 });
  try {
    await wait(200);
    expect(states).toEqual([]);
    await scrollTo(10);
    expect(states.at(-1)?.kind).toBe('fixed');
  } finally {
    sticky.stop();
  }
});

it('pins `position: fixed` on the page scroller with zero updates while scrolling', async () => {
  const { sticky, scrollTo, states } = page(0, { canPin: true, parentHeight: 500, left: 12, width: 456 });
  try {
    await scrollTo(50);
    expect(states).toEqual([]);

    // Crosses natural (100): switches once to `fixed`.
    await scrollTo(150);
    expect(states).toEqual([{ kind: 'fixed', top: 0, left: 12, width: 456, height: 40 }]);

    // Further scrolling inside the sticky range emits zero state changes (no shake / no flush).
    await scrollTo(220);
    await scrollTo(310);
    await scrollTo(400);
    expect(states).toHaveLength(1);

    // Hits the parent bottom (room = 500 - 100 - 40 = 360, natural + room = 460): unpins to constant `flow(360)`.
    await scrollTo(500);
    expect(states.at(-1)).toEqual({ kind: 'flow', by: 360 });

    // Scrolling back into the sticky range re-pins cleanly, and back above natural returns to `flow(0)`.
    await scrollTo(200);
    expect(states.at(-1)).toEqual({ kind: 'fixed', top: 0, left: 12, width: 456, height: 40 });
    await scrollTo(0);
    expect(states.at(-1)).toEqual({ kind: 'flow', by: 0 });
  } finally {
    sticky.stop();
  }
});

it('changes nothing while Lynx tells of a scroll, which closes Lynxtron, and does it right after', async () => {
  const { sticky, scrollTo, states, laid } = page(0, { canPin: true });
  try {
    await scrollTo(50);
    laid.scrolled = 150;
    listeners.forEach((hear) => hear({ detail: { scrollTop: 150 } }));
    // A microtask still runs before Lynx is done.
    await Promise.resolve();
    expect(states).toEqual([]);
    laid.scrolled = 160;
    listeners.forEach((hear) => hear({ detail: { scrollTop: 160 } }));
    await wait();
    expect(states.map(({ kind }) => kind)).toEqual(['fixed']);
  } finally {
    sticky.stop();
  }
});

it('is moved along in the same frame until it can be pinned, unless something else is still to be shown', async () => {
  const { sticky, scrollTo, states, laid } = page(0, { canPin: true });
  const scrollNow = (scrolled: number) => {
    laid.scrolled = scrolled;
    listeners.forEach((hear) => hear({ detail: { scrollTop: scrolled } }));
  };
  flushPage();
  pageMounted();
  try {
    scrollNow(150);
    // By a movement alone: that takes nothing out of the scroller.
    expect(states).toEqual([{ kind: 'flow', by: 50 }]);
    await wait();
    expect(states.at(-1)?.kind).toBe('fixed');

    await scrollTo(0);
    const before = states.length;
    // A view may leave with this.
    pageChanged();
    scrollNow(150);
    expect(states).toHaveLength(before);
    await wait();
    expect(states.at(-1)?.kind).toBe('fixed');
  } finally {
    pageMounted(false);
    sticky.stop();
  }
});

it('takes its new width while it is pinned, when the window or the box around it gets another', async () => {
  const { sticky, scrollTo, states, laid } = page(0, { canPin: true });
  try {
    await scrollTo(200);
    expect(states.at(-1)).toEqual({ kind: 'fixed', top: 0, left: 0, width: 480, height: 40 });

    [laid.width, laid.around] = [800, 800];
    recheckSticky();
    await wait(20);
    expect(states.at(-1)).toEqual({ kind: 'fixed', top: 0, left: 0, width: 800, height: 40 });

    [laid.width, laid.around] = [600, 600];
    sticky.look();
    await wait(20);
    expect(states.at(-1)).toEqual({ kind: 'fixed', top: 0, left: 0, width: 600, height: 40 });
  } finally {
    sticky.stop();
  }
});

it('is forgotten by the scroller when it sticks no more', async () => {
  const { sticky } = page(0);
  expect(listeners).toHaveLength(1);
  sticky.stop();
  expect(listeners).toHaveLength(0);
});

it('does not come back with its scroller when it stopped while that was away', () => {
  const { sticky, scroller } = page(0);
  const kept = () => {};
  listen(scroller as never, 'scroll', kept);
  const all = silence(scroller as never);
  sticky.stop();
  listenAgain(scroller as never, all);
  expect(listeners).toEqual([kept]);
  unlisten(scroller as never, 'scroll', kept);
  expect(listeners).toEqual([]);
});

it('leaves it to Lynx on a phone', () => {
  expect(pageVariables()).toBe('');
  stubGlobal('SystemInfo', { platform: 'Android' });
  expect(pageVariables()).toContain('--aw-sticky: sticky;');
});
