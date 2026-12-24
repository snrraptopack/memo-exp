/**
 * What a page must know of a language to write dates and numbers in it (`LocaleData`,
 * `lynx/locales/data.ts`), read out of Node's own `Intl`.
 *
 * The desktop host gives it for the languages the person reads, and the build for those an app names in
 * its code. On Android `LocalesApi.java` gives the same from the phone.
 *
 * `Intl` does not show its patterns, only what it makes with them. So each is read back from a formatted
 * sample: the parts of the sample say what stands where, and their text how it was written.
 */

const DATE_STYLES = ['full', 'long', 'medium', 'short'];

/** The currencies whose symbols a page gets. Any other is written by its code. */
const CURRENCIES = (
  'AED ARS AUD BDT BRL CAD CDF CHF CLP CNY COP CZK DKK DZD EGP ETB EUR GBP GHS HKD HUF IDR ILS INR JPY KES '
  + 'KRW KWD LKR MAD MXN MYR NGN NOK NZD PEN PHP PKR PLN QAR RON RUB RWF SAR SEK SGD THB TND TRY TWD TZS UAH '
  + 'UGX USD VND XAF XOF ZAR ZMW'
).split(' ');

/** The units Android has words for. A page makes a quarter of three months. */
const UNITS = ['second', 'minute', 'hour', 'day', 'week', 'month', 'year'];

const PLURAL_LETTERS = { zero: 'z', one: 'o', two: 't', few: 'f', many: 'm', other: 'x' };

/** Noon has passed, the 4th of October 2026 is a Sunday, and each number tells which part it is. */
const SAMPLE = new Date(Date.UTC(2026, 9, 4, 17, 38, 59));

/** The data of each of `tags` that this Node knows. */
export function localeData(tags) {
  return [...new Set(Intl.getCanonicalLocales(tags))]
    .filter((tag) => Intl.DateTimeFormat.supportedLocalesOf(tag).length > 0)
    .map(readLocale);
}

function readLocale(locale) {
  // The page writes Gregorian dates, whichever calendar the language prefers.
  const dates = (options) => new Intl.DateTimeFormat(locale, { calendar: 'gregory', timeZone: 'UTC', ...options });
  const names = readNames(dates);
  const pattern = (options) => readPattern(dates(options), names, options);

  const patterns = {};
  for (const weekday of ['', 'E', 'EEEE']) {
    for (const year of ['', 'y']) {
      for (const [letters, month] of [['', undefined], ['M', 'numeric'], ['MMM', 'short'], ['MMMM', 'long']]) {
        for (const day of ['', 'd']) {
          const key = weekday + year + letters + day;
          if (key !== '') {
            patterns[key] = pattern({
              ...(weekday && { weekday: weekday === 'E' ? 'short' : 'long' }),
              ...(year && { year: 'numeric' }),
              ...(month && { month }),
              ...(day && { day: 'numeric' }),
            });
          }
        }
      }
    }
  }
  // Few languages place a whole day name otherwise than a short one, so only those keep both.
  for (const key of Object.keys(patterns)) {
    if (key.startsWith('EEEE') && withoutWidth(patterns[key]) === withoutWidth(patterns[key.slice(3)])) {
      delete patterns[key];
    }
  }
  for (const [letter, hour12] of [['h', true], ['H', false]]) {
    patterns[letter] = pattern({ hour: 'numeric', hour12 });
    patterns[`${letter}m`] = pattern({ hour: 'numeric', minute: 'numeric', hour12 });
    patterns[`${letter}ms`] = pattern({ hour: 'numeric', minute: 'numeric', second: 'numeric', hour12 });
  }
  patterns.ms = pattern({ minute: 'numeric', second: 'numeric' });

  const dateStyles = Object.fromEntries(DATE_STYLES.map((dateStyle) => [dateStyle, pattern({ dateStyle })]));
  // How they join: what is around the two in a pattern of both.
  const time = pattern({ timeStyle: 'short' });
  const joins = Object.fromEntries(DATE_STYLES.map((dateStyle) => [
    dateStyle,
    pattern({ dateStyle, timeStyle: 'short' }).replace(dateStyles[dateStyle], () => '{1}').replace(time, () => '{0}'),
  ]));
  for (const style of DATE_STYLES) {
    if (!joins[style].includes('{1}') || !joins[style].includes('{0}')) {
      joins[style] = '{1} {0}';
    }
  }

  const number = readNumbers(locale);
  return {
    locale,
    names,
    dayPeriods: [7, 17].map((hour) => partOf(dates({ hour: 'numeric', hour12: true }), new Date(Date.UTC(2026, 9, 4, hour)), 'dayPeriod') ?? ''),
    patterns,
    dateStyles,
    joins,
    hour12: dates({ hour: 'numeric' }).resolvedOptions().hour12,
    number,
    ...readCurrencies(locale),
    plurals: { cardinal: readPlurals(locale, 'cardinal'), ordinal: readPlurals(locale, 'ordinal') },
    relative: { long: readRelative(locale, 'long'), short: readRelative(locale, 'short') },
  };
}

function partOf(format, date, type) {
  return format.formatToParts(date).find((part) => part.type === type)?.value;
}

// ---- Dates ----------------------------------------------------------------------------------------

/** The names, in a date (`M`, `E`) and alone (`L`, `c`). */
function readNames(dates) {
  const months = (options) => Array.from({ length: 12 }, (_, month) => partOf(dates(options), new Date(Date.UTC(2026, month, 4)), 'month'));
  const days = (options) => Array.from({ length: 7 }, (_, day) => partOf(dates(options), new Date(Date.UTC(2026, 9, 4 + day)), 'weekday'));
  return {
    MMMM: months({ month: 'long', day: 'numeric' }),
    MMM: months({ month: 'short', day: 'numeric' }),
    MMMMM: months({ month: 'narrow' }),
    LLLL: months({ month: 'long' }),
    LLL: months({ month: 'short' }),
    EEEE: days({ weekday: 'long', day: 'numeric', month: 'long' }),
    EEE: days({ weekday: 'short', day: 'numeric', month: 'short' }),
    EEEEE: days({ weekday: 'narrow' }),
    cccc: days({ weekday: 'long' }),
    ccc: days({ weekday: 'short' }),
  };
}

/** The Unicode pattern `format` writes by. */
function readPattern(format, names, options) {
  const { hour12 } = format.resolvedOptions();
  return format.formatToParts(SAMPLE).map(({ type, value }) => {
    switch (type) {
      case 'weekday': return lettersOf(names, value, SAMPLE.getUTCDay(), options.weekday === undefined || options.day !== undefined ? ['EEE', 'EEEE', 'ccc', 'cccc'] : ['ccc', 'EEE']);
      // In words, or a number. A month without a day may have a form of its own.
      case 'month': return /\p{L}/u.test(value)
        ? lettersOf(names, value, 9, monthLetters(options))
        : numberLetters(format, 'month', 'M');
      case 'day': return numberLetters(format, 'day', 'd');
      case 'year': return [...value].length === 2 ? 'yy' : 'y';
      case 'hour': return numberLetters(format, 'hour', hour12 ? twelveLetter(format) : 'H');
      case 'minute': return numberLetters(format, 'minute', 'm');
      case 'second': return numberLetters(format, 'second', 's');
      case 'dayPeriod': return 'a';
      default: return quote(value);
    }
  }).join('');
}

function monthLetters({ month, day, dateStyle }) {
  const [inDate, alone] = month === 'short' || dateStyle === 'medium' || dateStyle === 'short' ? ['MMM', 'LLL'] : ['MMMM', 'LLLL'];
  return day === undefined && dateStyle === undefined
    ? [alone, inDate]
    : [inDate, alone, 'MMMM', 'MMM'];
}

/** A pattern with its day name as `E`, whatever its length. */
function withoutWidth(pattern) {
  return pattern.replace(/[Ec]+/, 'E');
}

/** Which of `kinds` of name `value` is. */
function lettersOf(names, value, index, kinds) {
  return kinds.find((letters) => names[letters][index] === value) ?? kinds[0];
}

/** `h` counts 12, 1, 2 from noon, and `K` counts 0, 1, 2, as in Japan. */
function twelveLetter(format) {
  return digitsIn(partOf(format, new Date(Date.UTC(2026, 0, 4, 12)), 'hour')) === 2 ? 'h' : 'K';
}

/** One letter, or two where a small number is written with a zero before it. */
function numberLetters(format, type, letter) {
  const small = partOf(format, new Date(Date.UTC(2026, 0, 4, 5, 6, 7)), type) ?? '';
  return letter.repeat(Math.min(2, Math.max(1, digitsIn(small))));
}

function digitsIn(text) {
  return [...text].filter((character) => /\p{Nd}/u.test(character)).length;
}

/** A text of a pattern, in quotes when it has letters, which would be taken for parts. */
function quote(text) {
  return /[a-zA-Z']/.test(text) ? `'${text.replaceAll("'", "''")}'` : text;
}

// ---- Numbers --------------------------------------------------------------------------------------

function readNumbers(locale) {
  const parts = (value, options) => new Intl.NumberFormat(locale, options).formatToParts(value);
  const find = (list, type) => list.find((part) => part.type === type)?.value;
  const sizes = parts(123456789).filter(({ type }) => type === 'integer').map(({ value }) => [...value].length);
  const digits = Array.from({ length: 10 }, (_, digit) => new Intl.NumberFormat(locale).format(digit)).join('');

  return {
    digits,
    decimal: find(parts(1.5), 'decimal'),
    group: find(parts(123456789), 'group') ?? '',
    minus: find(parts(-1), 'minusSign'),
    groups: sizes.length > 1 ? [sizes.at(-1), sizes.at(-2)] : [3, 3],
    firstGroup: find(parts(1234), 'group') === undefined ? 2 : 1,
    percent: aroundDigits(parts(0.05, { style: 'percent' })),
    currency: aroundDigits(parts(5, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }), 'currency'),
    compact: readCompact(locale),
  };
}

/** The parts as a pattern: `#` for the digits, and `¤` for a currency. */
function aroundDigits(parts) {
  return parts.map(({ type, value }) => (type === 'integer' ? '#' : type === 'currency' ? '¤' : value)).join('');
}

/** How it shortens 10^3 to 10^14: how many of the zeros go, and what is said instead. */
function readCompact(locale) {
  const format = new Intl.NumberFormat(locale, { notation: 'compact', useGrouping: false });
  return Array.from({ length: 12 }, (_, index) => {
    const power = index + 3;
    const parts = format.formatToParts(10 ** power);
    const kept = parts.filter(({ type }) => type === 'integer').reduce((sum, { value }) => sum + [...value].length, 0);
    return [power - (kept - 1), aroundDigits(parts)];
  });
}

/**
 * The symbols of the currencies, and the narrow ones where those are others: Ghana's cedi is `GHS` in British English,
 * which tells it from any other, and `GH₵` where the reader knows which is meant.
 */
function readCurrencies(locale) {
  const symbolOf = (currency, currencyDisplay) => (
    new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay }).formatToParts(1).find(({ type }) => type === 'currency').value
  );
  const currencies = {};
  const narrowCurrencies = {};
  for (const currency of CURRENCIES) {
    const symbol = symbolOf(currency, 'symbol');
    const narrow = symbolOf(currency, 'narrowSymbol');
    if (symbol !== currency) {
      currencies[currency] = symbol;
    }
    if (narrow !== symbol) {
      narrowCurrencies[currency] = narrow;
    }
  }
  return { currencies, narrowCurrencies };
}

// ---- Words ----------------------------------------------------------------------------------------

function readPlurals(locale, type) {
  const rules = new Intl.PluralRules(locale, { type });
  return {
    whole: Array.from({ length: 200 }, (_, value) => PLURAL_LETTERS[rules.select(value)]).join(''),
    fractions: [0.5, 1.5, 2.5].map((value) => PLURAL_LETTERS[rules.select(value)]).join(''),
  };
}

function readRelative(locale, style) {
  const always = new Intl.RelativeTimeFormat(locale, { style, numeric: 'always' });
  const auto = new Intl.RelativeTimeFormat(locale, { style, numeric: 'auto' });
  const rules = new Intl.PluralRules(locale);
  // A number of each kind, to hear the words that go with it.
  const samples = {};
  for (let value = 1; value < 200; value++) {
    samples[rules.select(value)] ??= value;
  }
  // Polish has a form for fractions alone.
  samples[rules.select(2.5)] ??= 2.5;

  return Object.fromEntries(UNITS.map((unit) => {
    const words = (sign) => Object.fromEntries(Object.entries(samples).map(([kind, value]) => [
      kind,
      always.formatToParts(sign * value, unit).map((part) => (part.unit === undefined ? part.value : '#')).join('').replace(/#+/, '#'),
    ]));
    const near = {};
    for (const distance of [-2, -1, 0, 1, 2]) {
      const parts = auto.formatToParts(distance, unit);
      if (parts.length === 1 && parts[0].type === 'literal' && parts[0].value !== always.format(distance, unit)) {
        near[distance] = parts[0].value;
      }
    }
    return [unit, { past: words(-1), future: words(1), near }];
  }));
}
