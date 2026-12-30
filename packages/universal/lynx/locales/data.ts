/**
 * What the page knows of each language it can write dates and numbers in.
 *
 * A browser carries this for every language, which is megabytes. A page here has it for the ones the
 * person reads, which the host gives as the app starts (`apis/locales/locale-data.js` on the desktop,
 * `LocalesApi.java` on Android), and for American English and the languages the app names in its code,
 * which the build puts in the bundle (`src/build/native-build.ts`).
 */

/** The six kinds of number a language may have words for: 1 day, 2 days. */
export type PluralKind = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

/**
 * The kind of each whole number from 0 to 199, a letter for each (`PLURAL_LETTERS`), and of 0.5, 1.5 and
 * 2.5, which stand for the fractions of their size.
 */
export interface PluralTable {
  readonly whole: string;
  readonly fractions: string;
}

/** The words for one unit of time. `#` is where the number goes. */
export interface RelativeWords {
  readonly past: Readonly<Partial<Record<PluralKind, string>>>;
  readonly future: Readonly<Partial<Record<PluralKind, string>>>;
  /** The ones with a word of their own, by their distance: `-1` is "yesterday". */
  readonly near: Readonly<Record<string, string>>;
}

export interface LocaleData {
  /** Its tag: `en-GB`. */
  readonly locale: string;
  /**
   * The names of the months and the days (from Sunday), by the letters a pattern asks for them with:
   * `MMMM` is "January", `MMM` "Jan". `LLLL` is a month alone, which some languages write otherwise.
   */
  readonly names: Readonly<Record<string, readonly string[]>>;
  /** The words for before and after noon. */
  readonly dayPeriods: readonly [am: string, pm: string];
  /**
   * How it writes each choice of parts, as Unicode patterns
   * (https://unicode.org/reports/tr35/tr35-dates.html#Date_Format_Patterns): `yMMMd` is `MMM d, y` in
   * American English and `d MMM y` in British.
   */
  readonly patterns: Readonly<Record<string, string>>;
  /** Its four ways to write a whole date (`dateStyle`). */
  readonly dateStyles: Readonly<Record<DateStyle, string>>;
  /** How a date and a time stand together, for each of them: `{1}, {0}`, the date being `{1}`. */
  readonly joins: Readonly<Record<DateStyle, string>>;
  /** Whether it counts the hours to twelve. */
  readonly hour12: boolean;
  readonly number: {
    /** Its ten digits. */
    readonly digits: string;
    readonly decimal: string;
    readonly group: string;
    readonly minus: string;
    /** The size of the last group of digits, and of those before it: 3 and 2 in India. */
    readonly groups: readonly [last: number, others: number];
    /** How many digits must stand before the first separator: 2 where 1234 has none. */
    readonly firstGroup: number;
    /** `#%`, or `# %`. */
    readonly percent: string;
    /** `¤#`, or `# ¤`. */
    readonly currency: string;
    /** A thousand, ten thousand and so on up to 10^14: the zeros dropped, and the rest: `[3, '#K']`. */
    readonly compact: readonly (readonly [zeros: number, pattern: string])[];
  };
  /** The symbols of the currencies, by their codes. One it has no symbol for is left out. */
  readonly currencies: Readonly<Record<string, string>>;
  /** The narrow symbols, where they are others: `GH₵` for `GHS`. An older Android has none to give. */
  readonly narrowCurrencies?: Readonly<Record<string, string>>;
  readonly plurals: { readonly cardinal: PluralTable; readonly ordinal: PluralTable };
  readonly relative: {
    readonly long: Readonly<Record<string, RelativeWords>>;
    readonly short: Readonly<Record<string, RelativeWords>>;
  };
}

export type DateStyle = 'full' | 'long' | 'medium' | 'short';

/** What the host gives as the page starts. */
export interface HostLocales {
  /** The languages the person reads, the preferred one first. */
  readonly languages: readonly LocaleData[];
  /** Where the device's clock is: `Africa/Accra`. */
  readonly timeZone: string;
}

/** The languages in the bundle, the first being American English. */
let bundled: readonly LocaleData[] = [];
let host: HostLocales = { languages: [], timeZone: 'UTC' };

/** Called by the build's own module, before any of the app's. */
export function setBundledLocales(locales: readonly LocaleData[]): void {
  bundled = locales;
}

export function setHostLocales(locales: HostLocales): void {
  host = locales;
}

/** What the host gave last: another object once it has given something else. */
export function hostLocales(): HostLocales {
  return host;
}

export function deviceTimeZone(): string {
  return host.timeZone;
}

/** The languages an app asked for, as `Intl` takes them: one tag, several, or none. */
export type RequestedLocales = string | readonly string[] | undefined;

/**
 * The language to write in: the first asked for that the page has, or has in another country's form;
 * and otherwise the person's own, as a browser does for a language it lacks.
 */
export function findLocale(requested: RequestedLocales): LocaleData {
  const known = [...host.languages, ...bundled];
  for (const tag of requestedTags(requested)) {
    const language = tag.split('-')[0]!;
    // English without a country is American, as in a browser, also on a phone set to another.
    const wanted = tag === 'en' ? 'en-us' : tag;
    const found = known.find(({ locale }) => locale.toLowerCase() === wanted)
      ?? known.find(({ locale }) => locale.toLowerCase().split('-')[0] === language);
    if (found !== undefined) {
      return found;
    }
  }
  return known[0]!;
}

/** Those of the languages asked for the page has, as `supportedLocalesOf` answers. */
export function supportedLocales(requested: RequestedLocales): string[] {
  const known = new Set([...host.languages, ...bundled].map(({ locale }) => locale.toLowerCase().split('-')[0]));
  const tags = requested === undefined ? [] : typeof requested === 'string' ? [requested] : [...requested];
  return tags.filter((tag) => known.has(tag.toLowerCase().split('-')[0]!));
}

/** In lower case, and without what a tag may ask for beside the language: `ar-EG-u-nu-latn`. */
function requestedTags(requested: RequestedLocales): string[] {
  const tags = requested === undefined ? [] : typeof requested === 'string' ? [requested] : [...requested];
  return tags.map((tag) => {
    if (!/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(tag)) {
      throw new RangeError(`Incorrect locale information provided: ${tag}`);
    }
    return tag.toLowerCase().replace(/-[a-z0-9]-.*$/, '');
  });
}

/** `text` with the digits 0 to 9 written as the language writes them. */
export function withDigits(text: string, { number }: LocaleData): string {
  if (number.digits === '0123456789') {
    return text;
  }
  const digits = [...number.digits];
  return text.replace(/[0-9]/g, (digit) => digits[Number(digit)]!);
}

/** One piece of a formatted date or number, as `formatToParts` gives them. */
export interface Part {
  type: string;
  value: string;
}

export function joinParts(parts: readonly Part[]): string {
  return parts.map(({ value }) => value).join('');
}
