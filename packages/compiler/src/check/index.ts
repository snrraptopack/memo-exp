/**
 * `auwla check` (`wiki/compiler/check.md`): opens the pages of a finished build as somebody with a phone and a slow
 * connection does, and says what to fix.
 *
 * The tool that built the app starts it and hands over its address, its routes and its files. Everything else is here, so
 * every tool checks the same.
 */
import { openBrowser, type Browser } from './browser';
import { BuiltCode, type BuiltFile } from './built-code';
import { findingsOf, LONG_BLOCK_MS, movedTogether, together, type CheckedPage, type SharedFinding } from './findings';
import { openPhoneLine, type PhoneLine } from './phone-line';
import { measureComputer, slowerThanThis } from './phone-speed';
import { scoreOf, type PageSpeed } from './score';
import { longWorkAtStart, visitForCode, visitForWork, visitOnPhone, type Visit } from './visit';

export { findBrowser } from './browser';
export type { BuiltFile } from './built-code';
export type { CheckedPage, Finding, Kind, SharedFinding } from './findings';
export { formatCheck } from './print';

export interface CheckOptions {
  readonly root: string;
  /** Where the built app answers: `http://127.0.0.1:4321`. */
  readonly origin: string;
  /** The browser's program (`findBrowser`). */
  readonly browser: string;
  /** The paths to open. Left out: each route once, and for a route with parameters, the first link to one. */
  readonly paths?: readonly string[];
  /** The app's routes, as the build report has them: `/posts/:id`. */
  readonly routes: readonly string[];
  /** The browser's scripts with their source maps. Without them, a file is named and not a module. */
  readonly files: readonly BuiltFile[];
  /** Called before each page is opened. */
  onPage?(path: string): void;
}

export interface CheckResult {
  readonly pages: readonly CheckedPage[];
  readonly findings: readonly SharedFinding[];
  /** Routes with parameters that no opened page links to, and routes over the limit. */
  readonly notOpened: readonly string[];
}

/** Each page takes some ten seconds. */
const MOST_PAGES = 12;
const MOST_LINKS = 200;

const hasParameters = (pattern: string): boolean => /[:*]/.test(pattern);

/** Whether a path is one of a route: `/posts/12` of `/posts/:id`. */
export function belongsTo(path: string, pattern: string): boolean {
  const parts = path.split('?')[0]!.split('/').filter((part) => part !== '');
  const wanted = pattern.split('/').filter((part) => part !== '');

  for (const [index, want] of wanted.entries()) {
    if (want.startsWith('*')) return true;
    const part = parts[index];
    if (part === undefined) return want.endsWith('?') || want.endsWith('*');
    if (!want.startsWith(':') && want !== part) return false;
  }

  return parts.length === wanted.length;
}

/** What to open next. Links found on a page give the routes with parameters an address. */
class Pages {
  private readonly waiting: string[];
  private readonly unlinked: Set<string>;
  private readonly seen = new Set<string>();

  constructor(routes: readonly string[], paths: readonly string[] | undefined) {
    // An app without routes is one page.
    const plain = routes.filter((route) => !hasParameters(route));
    this.waiting = [...paths ?? (plain.length === 0 ? ['/'] : plain)];
    // `/*` is the page for an address that does not exist.
    this.unlinked = new Set(paths === undefined ? routes.filter((route) => hasParameters(route) && route !== '/*') : []);
  }

  next(): string | undefined {
    if (this.seen.size >= MOST_PAGES) return undefined;
    const path = this.waiting.shift();
    if (path !== undefined) this.seen.add(path);
    return path;
  }

  found(links: readonly string[]): void {
    for (const pattern of this.unlinked) {
      const link = links.find((path) => belongsTo(path, pattern));
      if (link === undefined) continue;
      this.unlinked.delete(pattern);
      if (!this.seen.has(link) && !this.waiting.includes(link)) this.waiting.push(link);
    }
  }

  left(): string[] {
    return [...this.waiting, ...this.unlinked];
  }
}

async function computerSpeed(browser: Browser): Promise<number> {
  const tab = await browser.openTab();
  try {
    return slowerThanThis(await tab.evaluate<number>(`(${measureComputer})()`));
  } finally {
    await tab.close();
  }
}

function speedOf(visit: Visit): PageSpeed {
  const firstPaint = visit.firstPaint ?? visit.largest?.at ?? 0;
  return {
    firstPaint,
    largestPaint: visit.largest?.at ?? firstPaint,
    // Lighthouse's "total blocking time": of each piece of work while the page starts, what is over 50 ms.
    blocked: longWorkAtStart(visit).reduce((sum, { ms }) => sum + ms - 50, 0),
    moved: movedTogether(visit.shifts),
  };
}

/** A page with fewer points than this is opened again. */
const SURELY_GOOD = 95;
const MOST_VISITS = 3;

/** Under this, the times of a page are clearly longer than a phone's would be. */
const TOO_SLOW = 0.8;

type TimedVisit = Pick<CheckedPage, 'visit' | 'speed' | 'score' | 'answered' | 'onSlowComputer'>;

/** Opens the page as on a phone. Other programs on this computer can only make it slower, so the best of its visits counts. */
async function bestVisit(browser: Browser, line: PhoneLine, path: string): Promise<TimedVisit> {
  let best: TimedVisit | undefined;
  for (let visits = 0; visits < MOST_VISITS && (best === undefined || best.score < SURELY_GOOD); visits++) {
    // Asked each time: how busy this computer is changes while the check runs.
    const slower = await computerSpeed(browser);
    line.takeAnswered();
    const visit = await visitOnPhone(browser, line.origin, path, slower);
    const speed = speedOf(visit);
    const score = scoreOf(speed);
    if (best === undefined || score > best.score) {
      best = { visit, speed, score, answered: line.takeAnswered(), onSlowComputer: slower < TOO_SLOW };
    }
  }
  return best!;
}

/** Asks once, so that the server's first work is not counted, and then for the time. */
async function serverTime(url: string): Promise<number> {
  const ask = async () => {
    const started = performance.now();
    const response = await fetch(url, { headers: { accept: 'text/html' }, redirect: 'manual' });
    const took = performance.now() - started;
    await response.arrayBuffer();
    return took;
  };
  // The first answer starts the app, and something else on the computer can hold up any one of the others.
  await ask();
  return Math.min(await ask(), await ask(), await ask());
}

/** Links that lead nowhere, each with the page it is on. */
async function deadLinks(origin: string, links: ReadonlyMap<string, string>): Promise<SharedFinding[]> {
  const dead: string[] = [];
  const pages = new Set<string>();
  const waiting = [...links].slice(0, MOST_LINKS);

  const follow = async () => {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const [link, page] = next;
      const response = await fetch(origin + link, { headers: { accept: 'text/html' }, redirect: 'manual' }).catch(() => null);
      await response?.body?.cancel();
      if (response !== null && response.status < 400) continue;
      dead.push(`${link} answers ${response?.status ?? 'nothing'}, linked from ${page}`);
      pages.add(page);
    }
  };
  await Promise.all([follow(), follow(), follow(), follow()]);

  if (dead.length === 0) return [];
  return [{
    kind: 'broken', title: 'Links lead nowhere', pages: [...pages], places: [{ pages: [...pages], details: dead.sort() }], weight: 80,
    advice: 'Correct the address, or take the link away.',
  }];
}

export async function checkApp(options: CheckOptions): Promise<CheckResult> {
  const { origin, routes, paths } = options;
  const code = new BuiltCode(options.root, options.files);
  const pages = new Pages(routes, paths);
  const checked: CheckedPage[] = [];
  const links = new Map<string, string>();
  const line = await openPhoneLine(origin);

  try {
    const browser = await openBrowser(options.browser);

    try {
      for (let path = pages.next(); path !== undefined; path = pages.next()) {
        options.onPage?.(path);
        const serverMs = await serverTime(origin + path);
        const best = await bestVisit(browser, line, path);
        const work = best.speed.blocked < LONG_BLOCK_MS ? [] : await visitForWork(browser, line.origin, path, await computerSpeed(browser));
        const used = await visitForCode(browser, origin, path);
        checked.push({ path, serverMs, ...best, time: code.timeByOwner(work), code: code.unusedByOwner(used) });

        pages.found(best.visit.links);
        for (const link of best.visit.links) if (!links.has(link)) links.set(link, path);
      }
    } finally {
      await browser.close();
    }
  } finally {
    await line.close();
  }

  const findings = together(checked.map((page) => ({ path: page.path, findings: findingsOf(page) })));
  return { pages: checked, findings: [...await deadLinks(origin, links), ...findings], notOpened: pages.left() };
}
