/** The web's timers over Lynx's (`lynx/web-platform/timers.ts`). */
import { expect, it } from 'bun:test';
import { webTimers } from '../../lynx/web-platform/timers';

it('gives Lynx whole milliseconds, as it takes any other delay for none', () => {
  const delays: number[] = [];
  const set = (_handler: () => void, delay: number) => delays.push(delay);
  const { setTimeout, setInterval } = webTimers({ setTimeout: set, setInterval: set, clearTimeout: () => {}, clearInterval: () => {} });
  setTimeout(() => {}, 23456.78);
  setInterval(() => {}, 16.6);
  setTimeout(() => {});
  expect(delays).toEqual([23456, 16, 0]);
});
