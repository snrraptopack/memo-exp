/**
 * `Intl`, and the `toLocaleString`s of numbers and dates, on the main thread, whose engine has no `Intl`
 * and whose `toLocaleString` knows no language.
 *
 * It has what apps use most: `DateTimeFormat`, `NumberFormat`, `PluralRules` and `RelativeTimeFormat`.
 * The rest of `Intl` (`Collator`, `ListFormat`, `DisplayNames`) is not here, and `Segmenter` is in `segmenter.ts`.
 */
import { defineMissing } from '../web-platform/define';
import type { RequestedLocales } from './data';
import { DateTimeFormat, type DateOptions, type Shows } from './dates';
import { NumberFormat, type NumberOptions } from './numbers';
import { PluralRules, RelativeTimeFormat } from './words';

/** `Class`, which can also be called without `new`: `Intl.DateTimeFormat().resolvedOptions()`. */
function callable<Arguments extends unknown[], Instance extends object>(
  Class: (new (...args: Arguments) => Instance) & { supportedLocalesOf: unknown },
): unknown {
  function Callable(...args: Arguments): Instance {
    return new Class(...args);
  }
  Callable.prototype = Class.prototype;
  Callable.supportedLocalesOf = Class.supportedLocalesOf;
  return Callable;
}

/** Put them in place, unless the engine has its own `Intl`. */
export function installIntl(): void {
  if ((globalThis as { Intl?: { readonly DateTimeFormat?: unknown } }).Intl?.DateTimeFormat !== undefined) {
    return;
  }
  // `segmenter.ts` may have made it, for its own part.
  defineMissing('Intl', {});
  Object.assign((globalThis as unknown as { Intl: object }).Intl, {
    // The last argument is ours alone, so it is not taken from a caller.
    DateTimeFormat: callable(class extends DateTimeFormat {
      constructor(locales?: RequestedLocales, options?: DateOptions) {
        super(locales, options);
      }
    }),
    NumberFormat: callable(NumberFormat),
    PluralRules,
    RelativeTimeFormat,
    getCanonicalLocales: (locales?: RequestedLocales) => (locales === undefined ? [] : typeof locales === 'string' ? [locales] : [...locales]),
  });

  function formatNumber(this: number | bigint, locales?: RequestedLocales, options?: NumberOptions): string {
    return new NumberFormat(locales, options).format(this.valueOf() as number);
  }
  replaceMethod(Number.prototype, 'toLocaleString', formatNumber);
  replaceMethod(BigInt.prototype, 'toLocaleString', formatNumber);

  const formatDate = (shows: Shows) => function (this: Date, locales?: RequestedLocales, options?: DateOptions): string {
    if (Number.isNaN(this.getTime())) {
      return 'Invalid Date';
    }
    return new DateTimeFormat(locales, options, shows).format(this);
  };
  replaceMethod(Date.prototype, 'toLocaleString', formatDate('all'));
  replaceMethod(Date.prototype, 'toLocaleDateString', formatDate('date'));
  replaceMethod(Date.prototype, 'toLocaleTimeString', formatDate('time'));
}

function replaceMethod(target: object, name: string, value: unknown): void {
  Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false });
}
