/**
 * `Intl.PluralRules` and `Intl.RelativeTimeFormat`: which form of a word a number takes, and "5 minutes
 * ago", "yesterday". https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/RelativeTimeFormat
 */
import { findLocale, supportedLocales, type LocaleData, type Part, type PluralKind, type PluralTable, type RequestedLocales } from './data';
import { NumberFormat } from './numbers';

/** The letters of a `PluralTable`. */
const PLURAL_LETTERS: Readonly<Record<string, PluralKind>> = {
  z: 'zero', o: 'one', t: 'two', f: 'few', m: 'many', x: 'other',
};

/** Which form of a word goes with `value`. */
function pluralKind(value: number, table: PluralTable): PluralKind {
  const amount = Math.abs(value);
  if (!Number.isInteger(amount)) {
    return PLURAL_LETTERS[table.fractions[Math.min(Math.floor(amount), 2)]!]!;
  }
  // From a hundred on, a language goes by the last two digits.
  return PLURAL_LETTERS[table.whole[amount < 200 ? amount : 100 + amount % 100]!]!;
}

export class PluralRules {
  readonly #locale: RequestedLocales;
  readonly #type: 'cardinal' | 'ordinal';

  constructor(locales?: RequestedLocales, { type = 'cardinal' }: { type?: 'cardinal' | 'ordinal' } = {}) {
    this.#locale = locales;
    this.#type = type;
  }

  static supportedLocalesOf(locales?: RequestedLocales): string[] {
    return supportedLocales(locales);
  }

  select(value: number): PluralKind {
    return pluralKind(value, findLocale(this.#locale).plurals[this.#type]);
  }

  resolvedOptions(): Record<string, unknown> {
    return { locale: findLocale(this.#locale).locale, type: this.#type };
  }
}

const UNITS = ['second', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year'];

export interface RelativeOptions {
  /** `auto` says "yesterday" for one day ago; `always` says "1 day ago". */
  numeric?: 'always' | 'auto';
  style?: 'long' | 'short' | 'narrow';
}

export class RelativeTimeFormat {
  readonly #locale: RequestedLocales;
  readonly #options: RelativeOptions;

  constructor(locales?: RequestedLocales, options: RelativeOptions = {}) {
    this.#locale = locales;
    this.#options = options;
  }

  static supportedLocalesOf(locales?: RequestedLocales): string[] {
    return supportedLocales(locales);
  }

  format(value: number, unit: string): string {
    return this.formatToParts(value, unit).map((part) => part.value).join('');
  }

  formatToParts(value: number, unit: string): Part[] {
    if (!Number.isFinite(value)) {
      throw new RangeError('Invalid number value');
    }
    const name = unit.replace(/s$/, '');
    if (!UNITS.includes(name)) {
      throw new RangeError(`Invalid unit argument for format() '${unit}'`);
    }

    const data = findLocale(this.#locale);
    const words = this.#wordsFor(data)[name];
    // Android has no words for a quarter of a year, so it is three months.
    if (words === undefined) {
      return this.formatToParts(value * 3, 'month');
    }

    const near = this.#options.numeric === 'auto' ? words.near[String(value)] : undefined;
    if (near !== undefined) {
      return [{ type: 'literal', value: near }];
    }

    const isPast = value < 0 || Object.is(value, -0);
    const forms = isPast ? words.past : words.future;
    const pattern = forms[pluralKind(value, data.plurals.cardinal)] ?? forms.other!;
    const parts: Part[] = [];
    for (const piece of pattern.split(/(#)/)) {
      if (piece === '#') {
        parts.push(...new NumberFormat(data.locale).formatToParts(Math.abs(value)));
      } else if (piece !== '') {
        parts.push({ type: 'literal', value: piece });
      }
    }
    return parts;
  }

  resolvedOptions(): Record<string, unknown> {
    return { style: 'long', numeric: 'always', ...this.#options, locale: findLocale(this.#locale).locale, numberingSystem: 'latn' };
  }

  /** A phone has no words narrower than the short ones. */
  #wordsFor(data: LocaleData) {
    return data.relative[this.#options.style === undefined || this.#options.style === 'long' ? 'long' : 'short'];
  }
}
