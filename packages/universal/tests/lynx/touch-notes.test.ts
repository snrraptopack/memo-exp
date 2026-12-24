/** What the page tells of a touch, for the report `auwla android --watch` writes. */
import { expect, it, jest } from 'bun:test';
import { noteCapture, noteEvent, noteScroll, startTouchNotes } from '../../lynx/tree/touch-notes';

/** An element, as far as a note names it. */
const row = { localName: 'div', getAttribute: () => 'row active' };

/** Lynx's event for a finger at `clientX`, `clientY`. */
const finger = (clientX: number, clientY: number) =>
  ({ changedTouches: [{ identifier: 0, clientX, clientY }] }) as unknown as Parameters<typeof noteEvent>[2];

it('tells of a touch once it is over, with what was heard of it', () => {
  jest.useFakeTimers();
  const notes: string[] = [];
  startTouchNotes((text) => notes.push(text));

  noteEvent('pointerdown', row, finger(200, 100), 1);
  noteEvent('pointermove', row, finger(180, 101), 40);
  noteCapture(1);
  noteScroll(false);
  noteEvent('pointerup', row, finger(90, 102), 3);
  expect(notes).toEqual([]);

  jest.advanceTimersByTime(1000);
  expect(notes).toEqual([
    'Touch, as the page heard it: pointerdown #0 at 200,100 on div.row.active (1 ms); captured after 1 moves, with 1 scrollers stopped; '
    + 'pointerup #0 at 90,102 on div.row.active (3 ms). 1 moves, 1 scroll events (1 without moving), the longest handlers took 40 ms.',
  ]);
  jest.useRealTimers();
});
