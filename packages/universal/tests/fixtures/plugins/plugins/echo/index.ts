import { hostPlugin } from '@auwla/universal/plugin';

const echo = hostPlugin<{
  say(text: string, more: { deep: readonly unknown[] }): string;
  add(a: number, b: number): number;
  later(): string;
  fail(): void;
  hidden(): void;
}>('echo');

export const hasEcho = echo.isHere;
export const say = (text: string, more: { deep: readonly unknown[] }) => echo.call('say', text, more);
export const add = (a: number, b: number) => echo.call('add', a, b);
export const answerLater = () => echo.call('later');
export const failing = () => echo.call('fail');
/** A method that its class does not open to the page. */
export const forbidden = () => echo.call('hidden');
/** Counts up while someone listens. */
export const onTick = (changed: (count: number) => void) => echo.on('tick', changed);
