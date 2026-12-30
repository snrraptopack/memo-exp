/**
 * `Intl.DateTimeFormat`: dates and times as the person's language writes them.
 * https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat
 *
 * The options say which parts to show. The language has a pattern for each choice of parts
 * (`LocaleData.patterns`), such as `EEE, MMM d`, and the pattern's letters are then filled in.
 *
 * Times are in the device's own time zone, or in UTC. The engine knows no others.
 */
import {
  deviceTimeZone,
  findLocale,
  hostLocales,
  supportedLocales,
  withDigits,
  type DateStyle,
  type HostLocales,
  type LocaleData,
  type Part,
  type RequestedLocales,
} from './data';

type Width = 'numeric' | '2-digit';
type Words = 'long' | 'short' | 'narrow';

export interface DateOptions {
  dateStyle?: DateStyle;
  timeStyle?: DateStyle;
  weekday?: Words;
  year?: Width;
  month?: Width | Words;
  day?: Width;
  hour?: Width;
  minute?: Width;
  second?: Width;
  hour12?: boolean;
  hourCycle?: 'h11' | 'h12' | 'h23' | 'h24';
  timeZone?: string;
  timeZoneName?: string;
}

const DATE_PARTS = ['weekday', 'year', 'month', 'day'] as const;
const TIME_PARTS = ['hour', 'minute', 'second'] as const;

/** What `formatToParts` calls each letter of a pattern. */
const PART_TYPES: Readonly<Record<string, string>> = {
  E: 'weekday', c: 'weekday', y: 'year', M: 'month', L: 'month', d: 'day',
  h: 'hour', H: 'hour', K: 'hour', k: 'hour', m: 'minute', s: 'second',
  a: 'dayPeriod', b: 'dayPeriod', B: 'dayPeriod', z: 'timeZoneName',
};

/**
 * What must be shown, whatever the options name: `toLocaleTimeString` always shows a time. `any` is a
 * formatter's own rule: the parts named, and a date when none is. `all` is `toLocaleString`'s: the
 * parts named, and a date with its time when none is.
 */
export type Shows = 'any' | 'all' | 'date' | 'time';

export class DateTimeFormat {
  readonly #locale: RequestedLocales;
  readonly #options: DateOptions;
  readonly #utc: boolean;
  #plan: Plan | undefined;

  constructor(locales?: RequestedLocales, options: DateOptions = {}, shows: Shows = 'any') {
    this.#locale = locales;
    this.#options = withDefaults(options, shows);
    this.#utc = isUTC(options.timeZone);
    // Handed around as a function: `days.map(format.format)`.
    this.format = this.format.bind(this);
  }

  static supportedLocalesOf(locales?: RequestedLocales): string[] {
    return supportedLocales(locales);
  }

  format(date: Date | number = Date.now()): string {
    const { data, pieces } = this.#planned();
    const fields = fieldsOf(validTime(date), this.#utc);
    let text = '';
    for (const { letter, count, literal } of pieces) {
      text += letter === undefined ? literal : write(letter, count, fields, data);
    }
    // With plain spaces, as Chrome writes it: code that takes the text apart expects them.
    return text.replace(/[\u202f\u2009]/g, ' ');
  }

  formatToParts(date: Date | number = Date.now()): Part[] {
    const { data, pieces } = this.#planned();
    return fill(pieces, fieldsOf(validTime(date), this.#utc), data);
  }

  #planned(): Plan {
    const { timeZone } = this.#options;
    // Checked here, as the device's zone is known only once the page has started.
    if (timeZone !== undefined && !this.#utc && timeZone.toLowerCase() !== deviceTimeZone().toLowerCase()) {
      throw new RangeError(`auwla: a native page writes times in the device's own time zone (${deviceTimeZone()}) or in UTC, not in ${timeZone}.`);
    }
    if (this.#plan === undefined || this.#plan.of !== hostLocales()) {
      this.#plan = planFor(this.#locale, this.#options);
    }
    return this.#plan;
  }

  formatRange(start: Date | number, end: Date | number): string {
    const [from, to] = [this.format(start), this.format(end)];
    return from === to ? from : `${from} – ${to}`;
  }

  resolvedOptions(): Record<string, unknown> {
    const data = findLocale(this.#locale);
    return {
      ...this.#options,
      locale: data.locale,
      calendar: 'gregory',
      numberingSystem: 'latn',
      timeZone: this.#utc ? 'UTC' : deviceTimeZone(),
      ...(this.#options.hour !== undefined || this.#options.timeStyle !== undefined
        ? { hour12: countsToTwelve(this.#options, data), hourCycle: countsToTwelve(this.#options, data) ? 'h12' : 'h23' }
        : {}),
    };
  }
}

function validTime(date: Date | number): Date {
  const time = new Date(date);
  if (Number.isNaN(time.getTime())) {
    throw new RangeError('Invalid time value');
  }
  return time;
}

/** One piece of a pattern: a letter that stands for a part of the date, so many times over; or a text. */
interface Piece {
  readonly letter: string | undefined;
  readonly count: number;
  readonly literal: string;
}

/** How to write a date in a language with some options. */
interface Plan {
  readonly data: LocaleData;
  readonly pieces: readonly Piece[];
  /** The host's languages it was made with. */
  readonly of: HostLocales;
}

/**
 * The plans made so far, by what was asked for. An app makes a formatter for each message it shows, or calls
 * `toLocaleTimeString`, which does. Working out the pattern each time took a second of opening a long chat.
 */
const plans = new Map<string, Plan>();

/** More different ones than any app has. Then they are made anew, so that they do not pile up. */
const MOST_PLANS = 200;

function planFor(locale: RequestedLocales, options: DateOptions): Plan {
  const asked = JSON.stringify([locale, options]);
  let plan = plans.get(asked);
  if (plan === undefined || plan.of !== hostLocales()) {
    if (plans.size >= MOST_PLANS) {
      plans.clear();
    }
    const data = findLocale(locale);
    plan = { data, pieces: piecesOf(patternFor(options, data)), of: hostLocales() };
    plans.set(asked, plan);
  }
  return plan;
}

function piecesOf(pattern: string): Piece[] {
  return [...pattern.matchAll(PATTERN_PIECES)].map(([piece, quoted, letter]) => ({
    letter,
    count: piece.length,
    // Two quotes are one: inside a quoted text, or as a text of nothing.
    literal: quoted === undefined ? piece : quoted === '' ? "'" : quoted.replaceAll("''", "'"),
  }));
}

function withDefaults(options: DateOptions, shows: Shows): DateOptions {
  const { dateStyle, timeStyle } = options;
  const names = (parts: readonly (keyof DateOptions)[]) => parts.some((part) => options[part] !== undefined);

  if (dateStyle !== undefined || timeStyle !== undefined) {
    if (names([...DATE_PARTS, ...TIME_PARTS])) {
      throw new TypeError("Can't set option of a part when dateStyle or timeStyle is used");
    }
    return options;
  }
  const enough = shows === 'date' ? DATE_PARTS : shows === 'time' ? TIME_PARTS : [...DATE_PARTS, ...TIME_PARTS];
  if (names(enough)) {
    return options;
  }
  const date = { year: 'numeric', month: 'numeric', day: 'numeric' } as const;
  const time = { hour: 'numeric', minute: 'numeric', second: 'numeric' } as const;
  return { ...options, ...(shows === 'time' ? {} : date), ...(shows === 'time' || shows === 'all' ? time : {}) };
}

function isUTC(timeZone: string | undefined): boolean {
  return timeZone !== undefined && /^(?:utc|gmt|etc\/utc|etc\/gmt)$/i.test(timeZone);
}

// ---- The pattern ----------------------------------------------------------------------------------

/** The pattern for the parts asked for, in the widths asked for. */
function patternFor(options: DateOptions, data: LocaleData): string {
  const date = options.dateStyle === undefined ? partsPattern(options, data) : data.dateStyles[options.dateStyle];
  let time = timePattern(options, data);
  if (options.timeZoneName !== undefined || options.timeStyle === 'full' || options.timeStyle === 'long') {
    time = time === '' ? 'z' : `${time} z`;
  }
  if (date === '' || time === '') {
    return date + time;
  }
  // Around their join, a function each: a `$` in a pattern stays a `$`.
  return data.joins[joinStyle(options)].replace('{1}', () => date).replace('{0}', () => time);
}

/** The more of a date is in words, the more words join it to its time. */
function joinStyle({ dateStyle, month, weekday }: DateOptions): DateStyle {
  if (dateStyle !== undefined) {
    return dateStyle;
  }
  if (month === 'long') {
    return weekday === undefined ? 'long' : 'full';
  }
  return month === 'short' ? 'medium' : 'short';
}

function partsPattern({ weekday, year, month, day }: DateOptions, data: LocaleData): string {
  const monthLetters = month === undefined ? '' : month === 'long' ? 'MMMM' : month === 'short' || month === 'narrow' ? 'MMM' : 'M';
  const key = `${year === undefined ? '' : 'y'}${monthLetters}${day === undefined ? '' : 'd'}`;
  if (weekday === undefined && key === '') {
    return '';
  }
  const pattern = weekday === undefined
    ? data.patterns[key]!
    : (weekday === 'long' ? data.patterns[`EEEE${key}`] : undefined) ?? data.patterns[`E${key}`]!;

  return adjust(pattern, (letter, count) => {
    switch (letter) {
      case 'E':
      case 'c':
        return weekday === 'long' ? 4 : weekday === 'narrow' ? 5 : 3;
      case 'M':
      case 'L':
        return month === 'narrow' ? 5 : count === 1 && month === '2-digit' ? 2 : count;
      case 'y':
        return year === '2-digit' ? 2 : count;
      case 'd':
        return day === '2-digit' ? 2 : count;
      default:
        return count;
    }
  });
}

function timePattern(options: DateOptions, data: LocaleData): string {
  let { hour, minute, second } = options;
  if (options.timeStyle !== undefined) {
    [hour, minute] = ['numeric', 'numeric'];
    second = options.timeStyle === 'short' ? undefined : 'numeric';
  }
  const hourLetter = hour === undefined ? '' : countsToTwelve(options, data) ? 'h' : 'H';
  // An hour and seconds have their minutes between them.
  const showsMinutes = minute !== undefined || (hour !== undefined && second !== undefined);
  const key = `${hourLetter}${showsMinutes ? 'm' : ''}${second === undefined ? '' : 's'}`;
  if (key === '') {
    return '';
  }
  return adjust(data.patterns[key] ?? key, (letter, count) => (
    'hHkK'.includes(letter) && hour === '2-digit' ? 2 : count
  ));
}

function countsToTwelve({ hour12, hourCycle }: DateOptions, data: LocaleData): boolean {
  if (hour12 !== undefined) {
    return hour12;
  }
  return hourCycle === undefined ? data.hour12 : hourCycle === 'h12' || hourCycle === 'h11';
}

/** The letters of a pattern in runs, and the texts between them, `'…'` around those with letters. */
const PATTERN_PIECES = /'((?:[^']|'')*)'|([a-zA-Z])\2*|[^a-zA-Z']+/g;

/** The pattern with each run of letters as long as `lengthOf` says. */
function adjust(pattern: string, lengthOf: (letter: string, count: number) => number): string {
  return pattern.replace(PATTERN_PIECES, (piece, _quoted, letter: string | undefined) => (
    letter === undefined ? piece : letter.repeat(lengthOf(letter, piece.length))
  ));
}

// ---- Filling it in --------------------------------------------------------------------------------

interface Fields {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly zone: string;
}

function fieldsOf(date: Date, utc: boolean): Fields {
  if (utc) {
    return {
      year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate(), weekday: date.getUTCDay(),
      hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds(), zone: 'UTC',
    };
  }
  return {
    year: date.getFullYear(), month: date.getMonth(), day: date.getDate(), weekday: date.getDay(),
    hour: date.getHours(), minute: date.getMinutes(), second: date.getSeconds(), zone: zoneName(-date.getTimezoneOffset()),
  };
}

/** `GMT+5:30`, from the minutes a zone is ahead. */
function zoneName(ahead: number): string {
  if (ahead === 0) {
    return 'GMT';
  }
  const minutes = Math.abs(ahead) % 60;
  return `GMT${ahead < 0 ? '-' : '+'}${Math.floor(Math.abs(ahead) / 60)}${minutes === 0 ? '' : `:${twoDigits(minutes)}`}`;
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

function fill(pieces: readonly Piece[], fields: Fields, data: LocaleData): Part[] {
  const parts: Part[] = [];
  const add = (type: string, value: string) => {
    const last = parts[parts.length - 1];
    if (type === 'literal' && last?.type === 'literal') {
      last.value += value;
    } else {
      parts.push({ type, value });
    }
  };

  for (const { letter, count, literal } of pieces) {
    if (letter !== undefined) {
      add(PART_TYPES[letter] ?? 'literal', write(letter, count, fields, data));
    } else {
      add('literal', literal);
    }
  }
  return parts;
}

function write(letter: string, count: number, fields: Fields, data: LocaleData): string {
  const digits = (value: number) => withDigits(count === 2 ? twoDigits(value) : String(value), data);
  const name = (letters: string, index: number) => (data.names[letters] ?? data.names[letters.slice(0, 3)]!)[index]!;
  switch (letter) {
    case 'y': return digits(count === 2 ? fields.year % 100 : fields.year);
    case 'M':
    case 'L': return count <= 2 ? digits(fields.month + 1) : name(letter.repeat(count), fields.month);
    case 'd': return digits(fields.day);
    case 'E': return name(count <= 3 ? 'EEE' : 'E'.repeat(count), fields.weekday);
    case 'c': return name(count <= 3 ? 'ccc' : 'c'.repeat(count), fields.weekday);
    case 'H': return digits(fields.hour);
    case 'k': return digits(fields.hour === 0 ? 24 : fields.hour);
    case 'h': return digits(fields.hour % 12 === 0 ? 12 : fields.hour % 12);
    case 'K': return digits(fields.hour % 12);
    case 'm': return digits(fields.minute);
    case 's': return digits(fields.second);
    case 'a':
    case 'b':
    case 'B': return data.dayPeriods[fields.hour < 12 ? 0 : 1];
    case 'z': return fields.zone;
    default: return '';
  }
}
