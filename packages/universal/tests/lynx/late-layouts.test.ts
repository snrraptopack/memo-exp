/** What the page does itself of Lynx's layouts (`lynx/tree/late-layouts.ts`), and of flushes in one another (`flush.ts`). */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';

interface FakeElement {
  place: { left: number; top: number; width: number; height: number } | undefined;
}

let duringFlush: () => void = () => {};
mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree: () => duringFlush(), isDestroyed: () => false }));

const { afterFlush, flushPage, isFlushing, pageChanged } = await import('../../lynx/tree/flush');
const { listen, unlisten } = await import('../../lynx/tree/listeners');

let given: ((event: unknown) => void)[] = [];
beforeEach(() => {
  given = [];
  duringFlush = () => {};
  stubGlobal('SystemInfo', { platform: 'Windows' });
  // For what another file has left to be done.
  stubGlobal('__RemoveElement', () => {});
  stubGlobal('__GetParent', () => undefined);
  flushPage();
  stubGlobal('__AddEventListener', (_element: FakeElement, _name: string, heard: (event: unknown) => void) => { given.push(heard); });
  stubGlobal('__RemoveEventListener', (_element: FakeElement, _name: string, heard: (event: unknown) => void) => { given = given.filter((one) => one !== heard); });
  stubGlobal('__InvokeUIMethod', ({ place }: FakeElement, _method: string, _wanted: object, answered: (said: object) => void) => (
    answered(place === undefined ? { code: 1 } : { code: 0, data: place })
  ));
});
afterEach(() => {
  flushPage();
  unstubAllGlobals();
});

const at = (top: number, height = 10) => ({ left: 0, top, width: 100, height });

it('tells a listener that came late of each layout, and no more once Lynx does', () => {
  const box: FakeElement = { place: at(0) };
  const seen: number[] = [];
  const heard = ({ detail }: { detail: { top: number } }) => { seen.push(detail.top); };
  listen(box as never, 'layoutchange', heard as never);
  flushPage();
  flushPage();
  box.place = at(20);
  flushPage();
  expect(seen).toEqual([0, 20]);

  given[0]!({ detail: at(30) });
  box.place = at(40);
  flushPage();
  expect(seen).toEqual([0, 20, 30]);

  unlisten(box as never, 'layoutchange', heard as never);
  expect(given).toEqual([]);
});

it('leaves that to Lynx for an element that has not been laid out, and on a phone', () => {
  const seen: unknown[] = [];
  const box: FakeElement = { place: undefined };
  listen(box as never, 'layoutchange', (event) => { seen.push(event); });
  flushPage();
  box.place = at(20);
  flushPage();
  stubGlobal('SystemInfo', { platform: 'Android' });
  listen({ place: at(0) } as never, 'layoutchange', (event) => { seen.push(event); });
  flushPage();
  expect(seen).toEqual([]);
});

it('flushes after a flush, and never in the middle of one', () => {
  const did: string[] = [];
  let isFirst = true;
  duringFlush = () => {
    did.push('begins');
    if (isFirst) {
      isFirst = false;
      pageChanged();
      afterFlush(() => did.push(`waited, ${isFlushing()}`));
      flushPage();
    }
    did.push('ends');
  };
  flushPage();
  expect(did).toEqual(['begins', 'ends', 'waited, false', 'begins', 'ends']);
});
