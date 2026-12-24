/** `position: sticky` on the desktop (`lynx/layout/sticky.ts`): where the element goes as its scroller scrolls. */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { flushPage } from '../../lynx/tree/flush';
import { layersChanged, pageVariables, recheckSticky, Sticky, type StickyState } from '../../lynx/layout/sticky';

interface Box {
  top: number;
  height: number;
  left?: number;
  width?: number;
}

type Hear = (event: { detail: { scrollTop: number } }) => void;

let listeners: Hear[] = [];
/** How far the scroller is scrolled, as Lynx knows it. */
let scrolled = 0;
let pendingResponses: Array<() => void> = [];
let deferInvoke = false;

beforeEach(() => {
  listeners = [];
  scrolled = 0;
  pendingResponses = [];
  deferInvoke = false;
  stubGlobal('SystemInfo', { platform: 'Windows' });
  stubGlobal('__FlushElementTree', () => {});
  stubGlobal('__AddEventListener', (_element: unknown, _name: string, listener: Hear) => listeners.push(listener));
  stubGlobal('__RemoveEventListener', (_element: unknown, _name: string, listener: Hear) => {
    listeners = listeners.filter((one) => one !== listener);
  });
  // An element here is the box Lynx would give for it.
  stubGlobal('__InvokeUIMethod', (element: Box, method: string, _parameters: object, tell: (answer: object) => void) => {
    const answer = { code: 0, data: method === 'getScrollInfo' ? { scrollTop: scrolled } : { ...element } };
    if (deferInvoke) {
      pendingResponses.push(() => tell(answer));
    } else {
      tell(answer);
    }
  });
});
afterEach(unstubAllGlobals);

/** An element 100 px down a page of 1000 px, in a scroller at the top of the window. It is 40 px high. */
function page(top: number, options: { parentHeight?: number; canPin?: boolean; width?: number; left?: number } = {}) {
  const { parentHeight = 1000, canPin = false, width = 480, left = 0 } = options;
  const element: Box = { top: 100, height: 40, left, width };
  const spacer: Box = { top: 100, height: 40, left, width };
  const parent: Box = { top: 0, height: parentHeight };
  const scroller: Box = { top: 0, height: 500 };
  const states: StickyState[] = [];
  /** Whether a box around the element is a layer now. */
  const around = { isLayer: false };
  let hasSpacer = false;
  const sticky = new Sticky(
    () => element as never,
    () => parent as never,
    () => (hasSpacer ? (spacer as never) : undefined),
    scroller as never,
    () => canPin && !around.isLayer,
    top,
    (state) => {
      hasSpacer = state.kind === 'fixed';
      states.push(state);
    },
  );
  const scrollTo = async (scrollTop: number) => {
    scrolled = scrollTop;
    // As it is laid out: Lynx leaves out how far the element was moved; when pinned `fixed`, the spacer tracks flow.
    element.top = hasSpacer ? top : 100 - scrollTop;
    spacer.top = 100 - scrollTop;
    parent.top = -scrollTop;
    listeners.forEach((hear) => hear({ detail: { scrollTop } }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { sticky, scrollTo, states, element, spacer, around };
}

it('is not `position: fixed` while a box around it is a layer, nor right after', async () => {
  const { sticky, scrollTo, states, around } = page(0, { canPin: true });
  try {
    await scrollTo(200);
    expect(states.at(-1)?.kind).toBe('fixed');

    // The page fades. Fixed in there, it would go up by all that is scrolled.
    around.isLayer = true;
    layersChanged();
    flushPage();
    expect(states.at(-1)).toEqual({ kind: 'flow', by: 100 });

    // It fades back, which takes a moment.
    around.isLayer = false;
    layersChanged();
    flushPage();
    await scrollTo(220);
    expect(states.at(-1)).toEqual({ kind: 'flow', by: 120 });

    await new Promise((resolve) => setTimeout(resolve, 650));
    await scrollTo(240);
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
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(states).toEqual([{ kind: 'flow', by: 100 }]);
  } finally {
    sticky.stop();
  }
});

it('finds its place in a page that opens where the one before was scrolled to', async () => {
  scrolled = 300;
  const { sticky, states } = page(0);
  try {
    await new Promise((resolve) => setTimeout(resolve, 200));
    // Lynx has the element at 100 in the window, so 400 down the page: nothing to do.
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
  const { sticky, scrollTo, states } = page(0, { canPin: true });
  try {
    await scrollTo(50);
    listeners.forEach((hear) => hear({ detail: { scrollTop: 150 } }));
    // A microtask still runs before Lynx is done.
    await Promise.resolve();
    expect(states).toEqual([]);
    listeners.forEach((hear) => hear({ detail: { scrollTop: 160 } }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(states.map(({ kind }) => kind)).toEqual(['fixed']);
  } finally {
    sticky.stop();
  }
});

it('re-measures width and position cleanly on window resize while pinned', async () => {
  const { sticky, scrollTo, states, element, spacer } = page(0, { canPin: true, left: 0, width: 480 });
  try {
    await scrollTo(200);
    expect(states.at(-1)).toEqual({ kind: 'fixed', top: 0, left: 0, width: 480, height: 40 });

    // Simulate window resize: element now lays out at width 800, top = 100 - 200 = -100.
    element.width = 800;
    spacer.width = 800;
    element.top = -100;
    recheckSticky();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(states.at(-1)).toEqual({ kind: 'fixed', top: 0, left: 0, width: 800, height: 40 });
  } finally {
    sticky.stop();
  }
});

it('discards stale async measurements when scrolling continues mid-query', async () => {
  const { sticky, scrollTo, states } = page(0);
  try {
    // Establish initial place at scrollTop = 200.
    await scrollTo(200);
    expect(states).toEqual([{ kind: 'flow', by: 100 }]);

    // Let STILL trigger a measure while deferring its UI callbacks, then scroll forward before they resolve.
    deferInvoke = true;
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(pendingResponses.length).toBeGreaterThan(0);

    // Scroll forward to 350 before the older 200-offset queries return.
    await scrollTo(350);
    expect(states.at(-1)).toEqual({ kind: 'flow', by: 250 });

    // Now flush the stale callbacks from scrollTop = 200: they must be ignored, not snap back to 100.
    deferInvoke = false;
    const stale = pendingResponses.splice(0);
    stale.forEach((finish) => finish());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(states.at(-1)).toEqual({ kind: 'flow', by: 250 });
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

it('leaves it to Lynx on a phone', () => {
  expect(pageVariables()).toBe('');
  stubGlobal('SystemInfo', { platform: 'Android' });
  expect(pageVariables()).toContain('--aw-sticky: sticky;');
});
