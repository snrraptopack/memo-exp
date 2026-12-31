/** Which values of a group an edit makes anew (`runtime/src/build-group.ts`). */
import { expect, it } from 'bun:test';
import { madeAgain, type BuildStep } from '../src/build-group';

const WORLD = 1;
const BOX = 2;
const EYE = 4;

it('an edit of a value that a step only changes makes nothing again', () => {
  // `const world = new World(); const box = new Box(); world.add(box);`
  const steps: BuildStep[] = [[0, 0, WORLD, 0], [0, 0, BOX, 0], [WORLD | BOX, WORLD | BOX, 0, WORLD | BOX]];
  expect(madeAgain(steps, WORLD)).toBe(0);
  expect(madeAgain(steps, BOX)).toBe(0);
});

it('a value made again takes with it all that its builders made', () => {
  const steps: BuildStep[] = [[0, 0, WORLD, 0], [0, 0, BOX, 0], [WORLD | BOX, WORLD | BOX, 0, WORLD | BOX], [0, 0, EYE, 0]];
  expect(madeAgain(steps, 0, BOX)).toBe(WORLD | BOX);
});

it('an edit runs the steps again that read the value and do not change it, and what follows from them', () => {
  // `const rows = table.shown(); const last = pick(rows);`
  const steps: BuildStep[] = [[0, 0, WORLD, 0], [WORLD, WORLD, BOX, 0], [BOX, BOX, EYE, 0]];
  expect(madeAgain(steps, WORLD)).toBe(BOX | EYE);
  expect(madeAgain(steps, BOX)).toBe(EYE);
});

it('a step that is given a library object only by identity runs again when it is made again, not when it is edited', () => {
  const steps: BuildStep[] = [[0, 0, WORLD, 0], [WORLD, 0, BOX, 0]];
  expect(madeAgain(steps, WORLD)).toBe(0);
  expect(madeAgain(steps, 0, WORLD)).toBe(WORLD | BOX);
});

it('a value that a handler has assigned is made by no step any more, and is an input of those that read it', () => {
  const steps: BuildStep[] = [[0, 0, WORLD, 0], [0, 0, BOX, 0], [WORLD | BOX, WORLD | BOX, 0, WORLD | BOX]];
  expect(madeAgain(steps, WORLD, 0, WORLD)).toBe(BOX);
  expect(madeAgain(steps, 0, WORLD, WORLD)).toBe(0);
});
