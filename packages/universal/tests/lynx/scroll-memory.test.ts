/**
 * Coming back to a page finds its lists where they were (`lynx/pages/scroll-memory.ts`). Lynx puts a list
 * at its place itself; the smoke tests (`bun run smoke`, motion) check that in Lynxtron.
 */
import { afterEach, beforeEach, expect, it, jest } from 'bun:test';
import { rememberScroll, restoreScroll } from '../../lynx/pages/scroll-memory';

/** A box that scrolls as the memory sees one, which writes down what it is asked. */
function scrollView(scrollTop: number, scrollHeight = 2000) {
  const asked: string[] = [];
  return {
    asked,
    isScrollable: true,
    isConnected: true,
    clientHeight: 500,
    scrollHeight,
    scrollTop,
    scrolling: {
      top: scrollTop,
      openAt: (top: number) => asked.push(`open at ${top}`),
    },
    scrollTo: ({ top }: { top: number }) => asked.push(`scroll to ${top}`),
  };
}

/** The page that holds `views`. */
function pageWith(...views: ReturnType<typeof scrollView>[]) {
  return { isScrollable: false, childNodes: views } as never;
}

beforeEach(() => {
  jest.useFakeTimers();
  rememberScroll('list', pageWith(scrollView(700)));
});

afterEach(() => {
  jest.useRealTimers();
});

it('has Lynx open a list where it was, and does not touch it once it is there', () => {
  const view = scrollView(0);
  restoreScroll('list', pageWith(view));
  expect(view.asked).toEqual(['open at 700']);

  view.scrollTop = 700;
  jest.advanceTimersByTime(1000);
  expect(view.asked).toEqual(['open at 700', 'open at 0']);
});

it('shows the end of a list that came back shorter', () => {
  const view = scrollView(0, 900);
  restoreScroll('list', pageWith(view));
  jest.advanceTimersByTime(1000);
  expect(view.asked).toEqual(['open at 700', 'open at 0', 'scroll to 400']);
});

it('leaves a list the person has moved meanwhile', () => {
  const view = scrollView(0, 900);
  restoreScroll('list', pageWith(view));
  view.scrollTop = 60;
  jest.advanceTimersByTime(1000);
  expect(view.asked).toEqual(['open at 700', 'open at 0']);
});

it('opens a page never seen before at its top', () => {
  const view = scrollView(0);
  restoreScroll('another', pageWith(view));
  jest.advanceTimersByTime(1000);
  expect(view.asked).toEqual([]);
});

it('tells the lists of a page apart by their order', () => {
  rememberScroll('lists', pageWith(scrollView(0), scrollView(420)));
  const [first, second] = [scrollView(0), scrollView(0)];
  restoreScroll('lists', pageWith(first, second));
  expect([first.asked, second.asked]).toEqual([[], ['open at 420']]);
});
