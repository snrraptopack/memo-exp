/**
 * `Intl.NumberFormat`: numbers, percentages, money, and short numbers such as 1.2K, as the person's
 * language writes them. https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat
 *
 * A number is rounded as decimal text, not as a binary fraction: 1.005 with two digits is 1.01, as a
 * browser says, where `toFixed` gives 1.00.
 */
import { findLocale, joinParts, supportedLocales, withDigits, type LocaleData, type Part, type RequestedLocales } from './data';

export interface NumberOptions {
  style?: 'decimal' | 'percent' | 'currency' | 'unit';
  currency?: string;
  currencyDisplay?: 'symbol' | 'narrowSymbol' | 'code' | 'name';
  notation?: 'standard' | 'compact' | 'scientific' | 'engineering';
  signDisplay?: 'auto' | 'always' | 'never' | 'exceptZero' | 'negative';
  useGrouping?: boolean | string;
  minimumIntegerDigits?: number;
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
  minimumSignificantDigits?: number;
  maximumSignificantDigits?: number;
}

/** The currencies without hundredths, and those with thousandths. */
const WHOLE_CURRENCIES = /^(?:BIF|CLP|DJF|GNF|ISK|JPY|KMF|KRW|PYG|RWF|UGX|UYI|VND|VUV|XAF|XOF|XPF)$/;
const THOUSANDTHS_CURRENCIES = /^(?:BHD|IQD|JOD|KWD|LYD|OMR|TND)$/;

/** A number without its sign, in decimal digits. */
interface Digits {
  readonly whole: string;
  readonly fraction: string;
}

/** How many digits to keep. */
interface Precision {
  readonly minimumFraction: number;
  readonly maximumFraction: number;
  /** Set when the app counts the digits that matter instead of those after the point. */
  readonly significant?: { readonly minimum: number; readonly maximum: number };
}

export class NumberFormat {
  readonly #locale: RequestedLocales;
  readonly #options: NumberOptions;
  readonly #precision: Precision;

  constructor(locales?: RequestedLocales, options: NumberOptions = {}) {
    const { style = 'decimal', notation = 'standard', currency } = options;
    if (style === 'unit' || notation === 'scientific' || notation === 'engineering') {
      throw new RangeError(`auwla: a native page's Intl.NumberFormat has no ${style === 'unit' ? "style: 'unit'" : `notation: '${notation}'`}.`);
    }
    if (style === 'currency' && currency === undefined) {
      throw new TypeError('Currency code is required with currency style.');
    }
    if (currency !== undefined && !/^[a-z]{3}$/i.test(currency)) {
      throw new RangeError(`Invalid currency code : ${currency}`);
    }
    // The language is looked up at each use: a formatter made as the app's modules load comes before
    // the host has said which languages the person reads.
    this.#locale = locales;
    this.#options = options;
    this.#precision = precisionOf(options);
    // Handed around as a function: `prices.map(money.format)`.
    this.format = this.format.bind(this);
  }

  static supportedLocalesOf(locales?: RequestedLocales): string[] {
    return supportedLocales(locales);
  }

  format(value: number | bigint | string): string {
    return joinParts(this.formatToParts(value));
  }

  formatToParts(value: number | bigint | string): Part[] {
    const data = findLocale(this.#locale);
    const { style = 'decimal', signDisplay = 'auto' } = this.#options;
    const number = typeof value === 'bigint' ? value : Number(value);
    const negative = number < 0 || Object.is(number, -0);

    let body: Part[];
    let isZero = false;
    if (typeof number === 'number' && !Number.isFinite(number)) {
      body = [Number.isNaN(number) ? { type: 'nan', value: 'NaN' } : { type: 'infinity', value: '∞' }];
    } else {
      let digits = digitsOf(number);
      if (style === 'percent') {
        digits = shift(digits, 2);
      }
      ({ body, isZero } = this.#writeDigits(digits, data));
    }

    if (style === 'percent') {
      body = around(data.number.percent, body, (text) => splitSign(text, '%', 'percentSign'));
    } else if (style === 'currency') {
      body = this.#withCurrency(body, data);
    }

    const showsMinus = negative && signDisplay !== 'never' && !(isZero && (signDisplay === 'exceptZero' || signDisplay === 'negative'));
    if (showsMinus) {
      return [{ type: 'minusSign', value: data.number.minus }, ...body];
    }
    const showsPlus = !negative && (signDisplay === 'always' || (signDisplay === 'exceptZero' && !isZero && number === number));
    return showsPlus ? [{ type: 'plusSign', value: '+' }, ...body] : body;
  }

  resolvedOptions(): Record<string, unknown> {
    const { minimumFraction, maximumFraction, significant } = this.#precision;
    return {
      style: 'decimal',
      notation: 'standard',
      signDisplay: 'auto',
      minimumIntegerDigits: 1,
      ...this.#options,
      locale: findLocale(this.#locale).locale,
      numberingSystem: 'latn',
      ...(significant === undefined
        ? { minimumFractionDigits: minimumFraction, maximumFractionDigits: maximumFraction }
        : { minimumSignificantDigits: significant.minimum, maximumSignificantDigits: significant.maximum }),
    };
  }

  /** The digits, rounded and in groups, with the word for thousands when the number is short. */
  #writeDigits(exact: Digits, data: LocaleData): { body: Part[]; isZero: boolean } {
    if (this.#options.notation !== 'compact') {
      const rounded = round(exact, this.#precision);
      return { body: this.#group(rounded, data, data.number.firstGroup), isZero: isZeroDigits(rounded) };
    }

    // 1234 is 1.2K: two digits that matter, or all those before the point.
    const { maximumFractionDigits, minimumFractionDigits, maximumSignificantDigits, minimumSignificantDigits } = this.#options;
    const own = maximumFractionDigits ?? minimumFractionDigits ?? maximumSignificantDigits ?? minimumSignificantDigits;
    const shorten = (digits: Digits) => round(digits, own !== undefined ? this.#precision : {
      minimumFraction: 0,
      maximumFraction: 0,
      ...(digits.whole.length === 1 ? { significant: { minimum: 1, maximum: 2 } } : {}),
    });

    const stepFor = (length: number) => data.number.compact[Math.min(length - 4, data.number.compact.length - 1)] ?? [0, '#'] as const;
    let [zeros, pattern] = stepFor(exact.whole.length);
    let rounded = shorten(shift(exact, -zeros));
    // 999,999 rounds to 1000K, which is 1M.
    const [nextZeros, nextPattern] = stepFor(rounded.whole.length + zeros);
    if (nextZeros !== zeros) {
      [zeros, pattern] = [nextZeros, nextPattern];
      rounded = shorten(shift(exact, -zeros));
    }
    const body = around(pattern, this.#group(rounded, data, Math.max(2, data.number.firstGroup)), (text) => [{ type: 'compact', value: text }]);
    return { body, isZero: isZeroDigits(rounded) };
  }

  #group({ whole, fraction }: Digits, data: LocaleData, firstGroup: number): Part[] {
    const { groups: [last, others], group, decimal } = data.number;
    const padded = whole.padStart(this.#options.minimumIntegerDigits ?? 1, '0');
    const { useGrouping = true } = this.#options;
    const integer = (value: string): Part => ({ type: 'integer', value: withDigits(value, data) });

    const parts: Part[] = [];
    if (useGrouping === false || useGrouping === 'false' || padded.length < last + firstGroup) {
      parts.push(integer(padded));
    } else {
      // From the end: the last group, then the others.
      let end = padded.length - last;
      parts.push(integer(padded.slice(end)));
      while (end > 0) {
        const start = Math.max(0, end - others);
        parts.unshift(integer(padded.slice(start, end)), { type: 'group', value: group });
        end = start;
      }
    }
    if (fraction !== '') {
      parts.push({ type: 'decimal', value: decimal }, { type: 'fraction', value: withDigits(fraction, data) });
    }
    return parts;
  }

  #withCurrency(body: Part[], data: LocaleData): Part[] {
    const { currencyDisplay = 'symbol' } = this.#options;
    const code = this.#options.currency!.toUpperCase();
    const narrow = currencyDisplay === 'narrowSymbol' ? data.narrowCurrencies?.[code] : undefined;
    const symbol = narrow ?? (currencyDisplay === 'symbol' || currencyDisplay === 'narrowSymbol' ? data.currencies[code] ?? code : code);

    // A symbol that ends in a letter keeps a space from the digits: `GHS 5.00`, but `$5.00`.
    const pattern = data.number.currency
      .replace('¤#', /\p{L}$/u.test(symbol) ? '¤\u00a0#' : '¤#')
      .replace('#¤', /^\p{L}/u.test(symbol) ? '#\u00a0¤' : '#¤');
    return around(pattern, body, (text) => (
      text.split(/(¤)/).filter((piece) => piece !== '').map((piece) => (
        piece === '¤' ? { type: 'currency', value: symbol } : { type: 'literal', value: piece }
      ))
    ));
  }
}

/** `body` where `pattern` has its `#`, and the texts around it as `write` makes them. */
function around(pattern: string, body: readonly Part[], write: (text: string) => Part[]): Part[] {
  const place = pattern.indexOf('#');
  const before = pattern.slice(0, place);
  const after = pattern.slice(place + 1);
  return [...(before === '' ? [] : write(before)), ...body, ...(after === '' ? [] : write(after))];
}

/** ` %` as a space and a sign. */
function splitSign(text: string, sign: string, type: string): Part[] {
  return text.split(/(\s+)/).filter((piece) => piece !== '').map((piece) => (
    /^\s+$/.test(piece) ? { type: 'literal', value: piece } : { type, value: piece === '' ? sign : piece }
  ));
}

function precisionOf(options: NumberOptions): Precision {
  const { style = 'decimal', currency = '', minimumFractionDigits, maximumFractionDigits } = options;
  const { minimumSignificantDigits, maximumSignificantDigits } = options;
  checkDigits('minimumFractionDigits', minimumFractionDigits, 0);
  checkDigits('maximumFractionDigits', maximumFractionDigits, 0);
  checkDigits('minimumSignificantDigits', minimumSignificantDigits, 1);
  checkDigits('maximumSignificantDigits', maximumSignificantDigits, 1);

  if (minimumSignificantDigits !== undefined || maximumSignificantDigits !== undefined) {
    const minimum = minimumSignificantDigits ?? 1;
    const maximum = maximumSignificantDigits ?? 21;
    if (minimum > maximum) {
      throw new RangeError('maximumSignificantDigits value is out of range.');
    }
    return { minimumFraction: 0, maximumFraction: 0, significant: { minimum, maximum } };
  }

  // What each style shows by itself. One end the app sets moves the other out of its way.
  const code = currency.toUpperCase();
  const cents = WHOLE_CURRENCIES.test(code) ? 0 : THOUSANDTHS_CURRENCIES.test(code) ? 3 : 2;
  const [usualMinimum, usualMaximum] = style === 'currency' ? [cents, cents] : style === 'percent' ? [0, 0] : [0, 3];
  const minimum = minimumFractionDigits ?? Math.min(usualMinimum, maximumFractionDigits ?? usualMinimum);
  const maximum = maximumFractionDigits ?? Math.max(usualMaximum, minimum);
  if (minimum > maximum) {
    throw new RangeError('maximumFractionDigits value is out of range.');
  }
  return { minimumFraction: minimum, maximumFraction: maximum };
}

function checkDigits(name: string, value: number | undefined, least: number): void {
  if (value !== undefined && !(value >= least && value <= 100)) {
    throw new RangeError(`${name} value is out of range.`);
  }
}

// ---- Decimal digits -------------------------------------------------------------------------------

/** The digits of a number, without its sign. `1e-7` is written out. */
function digitsOf(value: number | bigint): Digits {
  const [mantissa, exponent = '0'] = String(value).replace(/^-/, '').split('e');
  const [whole, fraction = ''] = mantissa!.split('.');
  return shift({ whole: whole!, fraction }, Number(exponent));
}

/** The number times ten, `places` times; divided for a negative count. */
function shift({ whole, fraction }: Digits, places: number): Digits {
  const point = whole.length + places;
  const all = whole + fraction;
  const digits = point <= 0 ? '0'.repeat(1 - point) + all : all.padEnd(point, '0');
  const at = Math.max(point, 1);
  return { whole: digits.slice(0, at).replace(/^0+(?=\d)/, ''), fraction: digits.slice(at) };
}

/** The number rounded to `precision`, a half going away from zero. */
function round(digits: Digits, { minimumFraction, maximumFraction, significant }: Precision): Digits {
  if (significant === undefined) {
    return trimZeros(cut(digits, maximumFraction), minimumFraction);
  }
  const { minimum, maximum } = significant;
  let rounded = cut(digits, maximum - placeOfFirstDigit(digits));
  // Rounding may have made one digit more: 9.99 to 10.0.
  rounded = cut(rounded, maximum - placeOfFirstDigit(rounded));
  return trimZeros(rounded, Math.max(0, minimum - placeOfFirstDigit(rounded)));
}

/** How far left of the point the first digit that matters stands: 3 for 123, 1 for 1.5, −1 for 0.05. */
function placeOfFirstDigit({ whole, fraction }: Digits): number {
  if (whole !== '0') {
    return whole.length;
  }
  const zeros = /^0*/.exec(fraction)![0].length;
  return zeros === fraction.length ? 1 : -zeros;
}

/** With at most `places` digits after the point; fewer than none rounds to tens, hundreds and so on. */
function cut({ whole, fraction }: Digits, places: number): Digits {
  if (places >= fraction.length) {
    return { whole, fraction };
  }
  const all = whole + fraction;
  const end = whole.length + places;
  if (end < 0) {
    return { whole: '0', fraction: '' };
  }
  let kept = all.slice(0, end) || '0';
  if (all.charCodeAt(end) >= 53 /* '5' */) {
    kept = String(BigInt(kept) + 1n).padStart(kept.length, '0');
  }
  if (places <= 0) {
    return { whole: (kept + '0'.repeat(-places)).replace(/^0+(?=\d)/, ''), fraction: '' };
  }
  return { whole: kept.slice(0, -places) || '0', fraction: kept.slice(-places) };
}

/** Without the zeros at the end of the fraction, but for the first `minimum` digits. */
function trimZeros({ whole, fraction }: Digits, minimum: number): Digits {
  let end = fraction.length;
  while (end > minimum && fraction[end - 1] === '0') {
    end--;
  }
  return { whole, fraction: fraction.slice(0, end).padEnd(minimum, '0') };
}

function isZeroDigits({ whole, fraction }: Digits): boolean {
  return /^0*$/.test(whole + fraction);
}
