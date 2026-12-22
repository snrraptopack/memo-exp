/**
 * The journal: one page for each day. It is kept on the device, and goes nowhere else.
 */
import { storage } from '@auwla/universal/storage';
import { dayBefore, fullDate, monthName, monthOf, numberOf, todayKey, weekdayName, yearOf } from './dates';
import { weatherOf, type Mood } from './weather';

/** One day's page. */
export interface Page {
  /** The day: `2026-12-22`. */
  readonly day: string;
  /** How it felt. Null for a page with words and no weather yet. */
  readonly mood: Mood | null;
  readonly text: string;
  readonly tags: readonly string[];
}

/** A page as the list shows it, with its texts ready. */
export interface Row {
  readonly day: string;
  readonly mood: Mood | null;
  /** The day of the month. */
  readonly number: number;
  readonly weekday: string;
  readonly summary: string;
  readonly tags: string;
}

/** The days of one month that have a page, the newest first. */
export interface Month {
  readonly name: string;
  readonly rows: readonly Row[];
}

/** What often comes with a good or a hard day. */
export interface Pattern {
  readonly tag: string;
  readonly days: number;
  /** The mean mood of the days with it, from 1 to 5. */
  readonly mood: number;
}

const SAVED = 'pages';

/** A tag says something once it was on this many days. */
const ENOUGH_DAYS = 3;

/**
 * The pages, and what the screens show of them all together. That is worked out once, when a page changes,
 * and the screens only read it.
 *
 * It is plain data with functions beside it, not a class with methods: Auwla looks through all that an
 * object holds around each call of a method on it, and this one holds every page (`verse/auwla-bugs.md`).
 */
export const journal = {
  /** The pages, by their day. */
  pages: {} as Record<string, Page>,
  /** The list's rows, the newest first. */
  rows: [] as readonly Row[],
  /** How many days had each weather, from the hardest to the best. */
  counts: [0, 0, 0, 0, 0] as readonly number[],
  /** The tags on enough days, those of the best days first. */
  patterns: [] as readonly Pattern[],
};

/** Read what the device has. The app does it as it starts. */
export function openJournal(): void {
  show(storage.get<Record<string, Page>>(SAVED, {}));
}

/** Change part of a day's page, and keep it. A page with nothing left on it goes. */
export function writePage(day: string, change: Partial<Omit<Page, 'day'>>): void {
  const page: Page = { ...(journal.pages[day] ?? { day, mood: null, text: '', tags: [] }), ...change };
  const pages = { ...journal.pages };
  if (page.mood === null && page.text.trim() === '' && page.tags.length === 0) {
    delete pages[day];
  } else {
    pages[day] = page;
  }
  keep(pages);
}

export function removePage(day: string): void {
  const pages = { ...journal.pages };
  delete pages[day];
  keep(pages);
}

export function eraseJournal(): void {
  keep({});
}

/** The first `count` of `rows`, by month. */
export function monthsOf(rows: readonly Row[], count: number): Month[] {
  const months: { name: string; rows: Row[] }[] = [];
  let last = '';
  for (let index = 0; index < Math.min(count, rows.length); index++) {
    const row = rows[index]!;
    const month = row.day.slice(0, 7);
    if (month !== last) {
      last = month;
      months.push({ name: monthName(yearOf(row.day), monthOf(row.day)), rows: [] });
    }
    months[months.length - 1]!.rows.push(row);
  }
  return months;
}

/** How many days in a row have a page, up to `today`. Today still counts as open, not as missed. */
export function streakUpTo(today: string): number {
  let day = journal.pages[today] === undefined ? dayBefore(today) : today;
  let count = 0;
  while (journal.pages[day] !== undefined) {
    count++;
    day = dayBefore(day);
  }
  return count;
}

/** The whole journal as text, to send somewhere. */
export function journalAsText(): string {
  return journal.rows.map(({ day, mood, tags }) => {
    const title = fullDate(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const weather = mood === null ? '' : `${weatherOf(mood).name}. `;
    return `${title}\n${weather}${tags}\n${journal.pages[day]!.text}`.trim();
  }).join('\n\n');
}

/** Fill the last ten weeks with made-up days, to see what the app looks like with a past. */
export function fillWithExamples(): void {
  const pages: Record<string, Page> = {};
  let day = todayKey();
  for (let back = 1; back <= 5 * EXAMPLES.length; back++) {
    day = dayBefore(day);
    // A few days without a page, as in anyone's journal.
    if (back % 11 !== 0) {
      const [mood, tags, text] = EXAMPLES[(back - 1) % EXAMPLES.length]!;
      pages[day] = { day, mood, text, tags: [...tags] };
    }
  }
  keep({ ...pages, ...journal.pages });
}

function keep(pages: Record<string, Page>): void {
  storage.set(SAVED, pages);
  show(pages);
}

/** Put `pages` in place, with everything the screens show of them. */
function show(pages: Record<string, Page>): void {
  journal.pages = pages;
  journal.rows = rowsOf(pages);
  journal.counts = countsOf(pages);
  journal.patterns = patternsOf(pages);
}

function rowsOf(pages: Record<string, Page>): Row[] {
  const rows: Row[] = [];
  for (const day of Object.keys(pages).sort().reverse()) {
    const { mood, text, tags } = pages[day]!;
    rows.push({
      day,
      mood,
      number: numberOf(day),
      weekday: weekdayName(day, 'short'),
      summary: summaryOf(text, mood),
      tags: tags.join('  ·  '),
    });
  }
  return rows;
}

/** What a day says of itself in the list. */
function summaryOf(text: string, mood: Mood | null): string {
  if (text.trim() !== '') {
    return text;
  }
  return mood === null ? 'No words' : `${weatherOf(mood).name}, and no words`;
}

function countsOf(pages: Record<string, Page>): number[] {
  const counts = [0, 0, 0, 0, 0];
  for (const day in pages) {
    const { mood } = pages[day]!;
    if (mood !== null) {
      counts[mood - 1]!++;
    }
  }
  return counts;
}

function patternsOf(pages: Record<string, Page>): Pattern[] {
  const days: Record<string, number> = {};
  const sums: Record<string, number> = {};
  for (const day in pages) {
    const { mood, tags } = pages[day]!;
    if (mood === null) {
      continue;
    }
    for (const tag of tags) {
      days[tag] = (days[tag] ?? 0) + 1;
      sums[tag] = (sums[tag] ?? 0) + mood;
    }
  }

  const patterns: Pattern[] = [];
  for (const tag in days) {
    if (days[tag]! >= ENOUGH_DAYS) {
      patterns.push({ tag, days: days[tag]!, mood: sums[tag]! / days[tag]! });
    }
  }
  return patterns.sort((one, other) => other.mood - one.mood);
}

const EXAMPLES: readonly (readonly [Mood, readonly string[], string])[] = [
  [4, ['People', 'Food'], 'Lunch with Efua turned into three hours. We talked about moving, and about nothing. I had forgotten how easy it is.'],
  [3, ['Work'], 'A long day of small things. Nothing went wrong, nothing much happened.'],
  [5, ['Outside', 'Moving'], 'Walked to the beach before anyone was up. The water was completely flat.'],
  [2, ['Work'], 'The meeting went badly and I kept replaying it. Early night.'],
  [4, ['Learning'], 'It finally clicked! Two weeks stuck, and then it was one line.'],
  [4, ['Family', 'Food'], 'Called home. Mum is teaching the little ones to cook, with mixed results.'],
  [1, ['Work'], 'Too much of everything today. Writing it down so that it is out of my head.'],
  [3, ['Rest'], 'Slept until ten, read half a book, did not answer anybody.'],
  [5, ['People', 'Outside'], 'Kwame got the job! We stayed out on the roof until the lights went off in the street.'],
  [2, ['Rest'], 'Rain all day, inside and out.'],
  [4, ['Moving'], 'First run in a month. Slow, but I did not stop once.'],
  [3, ['Work', 'Learning'], 'Good questions today, few answers.'],
  [5, ['Family'], 'Everyone in one room for once. I took no pictures, and I will still remember it.'],
  [4, ['Rest', 'Food'], 'Made soup. That is all, and it was enough.'],
];
