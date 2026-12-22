/**
 * The journal: one page for each day. It is kept on the device, and goes nowhere else.
 */
import { storage } from '@auwla/universal/storage';
import { dateOf, dayKey, daysFrom } from './dates';
import { TAGS, weatherOf, type Mood } from './weather';

/** One day's page. */
export interface Page {
  /** The day: `2026-12-22`. */
  readonly day: string;
  /** How it felt. Null for a page with words and no weather yet. */
  readonly mood: Mood | null;
  readonly text: string;
  readonly tags: readonly string[];
}

/** The days of one month that have a page, the newest first. */
export interface Month {
  readonly name: string;
  readonly pages: readonly Page[];
}

/** What often comes with a good or a hard day. */
export interface Pattern {
  readonly tag: string;
  readonly days: number;
  /** The mean mood of the days with it, from 1 to 5. */
  readonly mood: number;
}

const SAVED = 'pages';

class Journal {
  /** The pages, by their day. */
  pages: Record<string, Page> = {};

  /** Read what the device has. The app does it as it starts. */
  open(): void {
    this.pages = storage.get<Record<string, Page>>(SAVED, {});
  }

  page(day: string): Page {
    return this.pages[day] ?? { day, mood: null, text: '', tags: [] };
  }

  /** Change part of a day's page, and keep it. A page with nothing left on it goes. */
  write(day: string, change: Partial<Omit<Page, 'day'>>): void {
    const page = { ...this.page(day), ...change };
    const pages = { ...this.pages };
    if (page.mood === null && page.text.trim() === '' && page.tags.length === 0) {
      delete pages[day];
    } else {
      pages[day] = page;
    }
    this.keep(pages);
  }

  remove(day: string): void {
    const pages = { ...this.pages };
    delete pages[day];
    this.keep(pages);
  }

  erase(): void {
    this.keep({});
  }

  /** Every page, the newest first. */
  get all(): Page[] {
    return Object.values(this.pages).sort((one, other) => (one.day < other.day ? 1 : -1));
  }

  get months(): Month[] {
    const months: { name: string; pages: Page[] }[] = [];
    for (const page of this.all) {
      const name = dateOf(page.day).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      const last = months[months.length - 1];
      if (last?.name === name) {
        last.pages.push(page);
      } else {
        months.push({ name, pages: [page] });
      }
    }
    return months;
  }

  /** How many days in a row have a page, up to `today`. Today still counts as open, not as missed. */
  streak(today: string): number {
    let day = this.pages[today] === undefined ? daysFrom(today, -1) : today;
    let count = 0;
    while (this.pages[day] !== undefined) {
      count++;
      day = daysFrom(day, -1);
    }
    return count;
  }

  /** The tags on three days or more, those of the best days first. */
  get patterns(): Pattern[] {
    return TAGS.map((tag) => {
      const moods = this.all.flatMap(({ mood, tags }) => (mood !== null && tags.includes(tag) ? [mood as number] : []));
      const sum = moods.reduce((total, mood) => total + mood, 0);
      return { tag, days: moods.length, mood: moods.length === 0 ? 0 : sum / moods.length };
    }).filter(({ days }) => days >= 3).sort((one, other) => other.mood - one.mood);
  }

  /** The whole journal as text, to send somewhere. */
  asText(): string {
    return this.all.map(({ day, mood, text, tags }) => {
      const title = dateOf(day).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      const weather = mood === null ? '' : `${weatherOf(mood).name}. `;
      return `${title}\n${weather}${tags.join(', ')}\n${text}`.trim();
    }).join('\n\n');
  }

  /** Fill the last ten weeks with made-up days, to see what the app looks like with a past. */
  fillWithExamples(): void {
    const today = dayKey(new Date());
    const pages: Record<string, Page> = {};
    EXAMPLES.forEach(([mood, tags, text], index) => {
      for (let week = 0; week < 5; week++) {
        const back = index + 1 + week * EXAMPLES.length;
        // A few days without a page, as in anyone's journal.
        if (back % 11 !== 0) {
          const day = daysFrom(today, -back);
          pages[day] = { day, mood, text, tags: [...tags] };
        }
      }
    });
    this.keep({ ...pages, ...this.pages });
  }

  private keep(pages: Record<string, Page>): void {
    this.pages = pages;
    storage.set(SAVED, pages);
  }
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

export const journal = new Journal();
