/**
 * `navigator.vibrate` on a phone: a short buzz, or a pattern of them.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Navigator/vibrate
 */
import { callHost } from '../../lynx/host/host-calls';

export function installVibrate(navigator: Record<string, unknown>): void {
  /**
   * Buzz for `pattern` milliseconds; or, for a list, buzz and pause in turn. Zero, or an empty
   * list, stops a pattern still going. False for a pattern that is none.
   */
  navigator.vibrate = (pattern: number | readonly number[]): boolean => {
    const times = (typeof pattern === 'number' ? [pattern] : [...pattern]).map(Math.round);
    if (times.some((time) => !Number.isFinite(time) || time < 0)) {
      return false;
    }

    // Nothing waits for a buzz, as on the web, so neither does a failed one stop anything.
    callHost('vibrate', 'vibrate', times).catch(() => undefined);
    return true;
  };
}
