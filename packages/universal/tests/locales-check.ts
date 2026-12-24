/**
 * Asks a native page's `Intl` (`lynx/locales/`) and Node's own the same questions, and prints every
 * difference as JSON. `locales.test.ts` runs it in Node, whose `Intl` is Chrome's.
 *
 * The page's data is read out of the same `Intl` (`apis/locales/locale-data.js`), or from the files named on
 * the command line, which hold what Android's own library gave (`LocalesApi.java`).
 */
import { readFileSync } from 'node:fs';
import { localeData } from '../apis/locales/locale-data.js';
import { setBundledLocales } from '../lynx/locales/data';
import { DateTimeFormat, type DateOptions } from '../lynx/locales/dates';
import { NumberFormat, type NumberOptions } from '../lynx/locales/numbers';
import { PluralRules, RelativeTimeFormat } from '../lynx/locales/words';

const LOCALES = ['en-US', 'en-GB', 'en-GH', 'en-IN', 'fr-FR', 'de-DE', 'es-ES', 'pt-BR', 'it-IT', 'ru-RU', 'pl-PL', 'tr-TR', 'sw-KE', 'ar-EG', 'hi-IN', 'zh-CN', 'ja-JP', 'ko-KR'];

const [, , ...files] = process.argv;
setBundledLocales(files.length === 0 ? localeData(LOCALES) : files.map((file) => JSON.parse(readFileSync(file, 'utf8'))));

let asked = 0;

/** Without the marks that only tell Arabic text which way to run, which stand in other places here. */
const visible = (text: string) => text.replace(/[\u061c\u200e\u200f]/g, '');

/** Every difference between the two, as `locale, what was asked: ours, not theirs`. */
function differences(ask: (locale: string, says: (what: unknown, ours: () => string, theirs: () => string) => void) => void): string[] {
  const found: string[] = [];
  for (const locale of LOCALES) {
    ask(locale, (what, ours, theirs) => {
      asked++;
      if (visible(ours()) !== visible(theirs())) {
        found.push(`${locale}, ${JSON.stringify(what)}: ${ours()}, not ${theirs()}`);
      }
    });
  }
  return found;
}

function dates(): string[] {
  const options: DateOptions[] = [
    {},
    { dateStyle: 'full' }, { dateStyle: 'long' }, { dateStyle: 'medium' }, { dateStyle: 'short' },
    { timeStyle: 'short' }, { timeStyle: 'medium' },
    { dateStyle: 'medium', timeStyle: 'short' }, { dateStyle: 'long', timeStyle: 'short' },
    { weekday: 'long' }, { weekday: 'short' }, { month: 'long' }, { month: 'short' }, { year: 'numeric' },
    { month: 'long', year: 'numeric' }, { month: 'short', day: 'numeric' }, { month: 'long', day: 'numeric' },
    { day: 'numeric', month: 'short', year: 'numeric' },
    { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' },
    { weekday: 'short', month: 'short', day: 'numeric' },
    { year: 'numeric', month: '2-digit', day: '2-digit' },
    // Not `minute: '2-digit'` with a numeric hour, for which Chrome alone turns 09:04 into 9:04.
    { hour: 'numeric', minute: 'numeric' }, { hour: '2-digit', minute: '2-digit' },
    { hour: 'numeric', minute: 'numeric', hour12: true }, { hour: '2-digit', minute: '2-digit', hour12: false },
    { hour: 'numeric', minute: 'numeric', second: 'numeric' },
    { month: 'short', day: 'numeric', hour: 'numeric', minute: 'numeric' },
  ];
  const days = [new Date('2026-01-05T09:04:07Z'), new Date('2026-09-30T18:45:00Z'), new Date('2026-05-10T00:30:59Z')];
  return differences((locale, says) => {
    for (const parts of options) {
      for (const date of days) {
        const all = { ...parts, timeZone: 'UTC' };
        says(all, () => new DateTimeFormat(locale, all).format(date), () => new Intl.DateTimeFormat(locale, { ...all, calendar: 'gregory' } as Intl.DateTimeFormatOptions).format(date));
      }
    }
  });
}

function numbers(): string[] {
  const options: NumberOptions[] = [
    {}, { minimumFractionDigits: 2 }, { maximumFractionDigits: 0 }, { maximumFractionDigits: 1 },
    { maximumSignificantDigits: 3 }, { minimumSignificantDigits: 4, maximumSignificantDigits: 6 },
    { useGrouping: false }, { minimumIntegerDigits: 2 }, { signDisplay: 'always' }, { signDisplay: 'exceptZero' },
    { style: 'percent' }, { style: 'percent', maximumFractionDigits: 1 },
    { style: 'currency', currency: 'USD' }, { style: 'currency', currency: 'GHS' }, { style: 'currency', currency: 'EUR' },
    { style: 'currency', currency: 'JPY' }, { style: 'currency', currency: 'KWD' },
    { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }, { style: 'currency', currency: 'EUR', currencyDisplay: 'code' },
    { style: 'currency', currency: 'GHS', currencyDisplay: 'narrowSymbol' }, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' },
    { style: 'currency', currency: 'SEK', currencyDisplay: 'narrowSymbol' },
    { notation: 'compact' }, { notation: 'compact', maximumFractionDigits: 1 },
  ];
  const values = [0, 1, -1, 0.5, 1.005, 2.5, 9.995, 12, 99.99, 999, 1234.5, 12345.678, 999999, 1234567.891, -98765.4321, 1e21, 1.5e-7, 123456789012];
  return differences((locale, says) => {
    for (const parts of options) {
      // Shortened, Japanese goes on past the 10^14 a page knows.
      for (const number of parts.notation === 'compact' ? values.filter((value) => value < 1e15) : values) {
        says([number, parts], () => new NumberFormat(locale, parts).format(number), () => new Intl.NumberFormat(locale, parts as Intl.NumberFormatOptions).format(number));
      }
    }
    says('a big one', () => new NumberFormat(locale).format(12345678901234567890n), () => new Intl.NumberFormat(locale).format(12345678901234567890n));
  });
}

function words(): string[] {
  const units = ['second', 'minute', 'hours', 'day', 'weeks', 'month', 'year'] as const;
  return differences((locale, says) => {
    for (const style of ['long', 'short'] as const) {
      for (const numeric of ['always', 'auto'] as const) {
        for (const unit of units) {
          for (const value of [-30, -5, -2, -1, 0, 1, 2, 3, 11, 21, 1200, 1.5]) {
            const options = { style, numeric };
            says([value, unit, options], () => new RelativeTimeFormat(locale, options).format(value, unit), () => new Intl.RelativeTimeFormat(locale, options).format(value, unit));
          }
        }
      }
    }
    for (const type of ['cardinal', 'ordinal'] as const) {
      for (const value of [0, 1, 2, 3, 4, 11, 21, 100, 101, 102, 111, 1002, 1.5]) {
        says([value, type], () => new PluralRules(locale, { type }).select(value), () => new Intl.PluralRules(locale, { type }).select(value));
      }
    }
  });
}

const different = [...dates(), ...numbers(), ...words()];
console.log(JSON.stringify({ asked, different }));
