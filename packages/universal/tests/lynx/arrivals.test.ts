/** What comes from the network while a page moves (`lynx/network/arrivals.ts`). */
import { afterEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { onceStill } from '../../lynx/network/arrivals';
import { setMoving } from '../../lynx/pages/still';

const told: string[] = [];
const come = (...names: string[]) => names.forEach((name) => onceStill(() => told.push(name)));
const soon = (time = 1) => new Promise((resolve) => { setTimeout(resolve, time); });

afterEach(async () => {
  setMoving(false);
  await soon(5);
  told.length = 0;
});

it('is told at once while nothing moves', () => {
  come('head', 'end');
  expect(told).toEqual(['head', 'end']);
});

it('waits until the page is in its place, and keeps its order', async () => {
  setMoving(true);
  come('head', 'chunk');
  await soon(10);
  expect(told).toEqual([]);

  setMoving(false);
  // Before those that wait have been told: it must not go before them.
  come('end');
  expect(told).toEqual([]);
  await soon(5);
  expect(told).toEqual(['head', 'chunk', 'end']);
  come('later');
  expect(told.at(-1)).toBe('later');
});

it('goes on waiting when another page moves right after the first', async () => {
  setMoving(true);
  come('first');
  setMoving(false);
  setMoving(true);
  await soon(5);
  expect(told).toEqual([]);
  setMoving(false);
  await soon(5);
  expect(told).toEqual(['first']);
});

it('does not wait for a page that moves for seconds', async () => {
  setMoving(true);
  come('head');
  await soon(500);
  come('end');
  expect(told).toEqual([]);
  await soon(150);
  expect(told).toEqual(['head', 'end']);
});

it('tells the others when one fails', () => {
  // The test runs the timers itself, as an error in one would end it.
  const timers: (() => void)[] = [];
  stubGlobal('setTimeout', (run: () => void) => timers.push(run));
  stubGlobal('clearTimeout', () => {});
  try {
    setMoving(true);
    come('one');
    onceStill(() => { throw new Error('two'); });
    come('three');
    timers.length = 0;
    setMoving(false);
    expect(timers.shift()).toThrow('two');
    expect(told).toEqual(['one']);
    timers.shift()!();
    expect(told).toEqual(['one', 'three']);
  } finally {
    unstubAllGlobals();
  }
});
