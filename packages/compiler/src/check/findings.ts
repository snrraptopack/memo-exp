/**
 * What to fix on a page, from what was seen there. Only things the app's author can change: each says where it is, what it
 * costs the visitor, and what to do.
 */
import { formatSize } from '../project/report';
import type { OwnerShare, OwnerTime } from './built-code';
import type { Shift } from './in-page';
import type { Answered } from './phone-line';
import type { PageSpeed } from './score';
import { longWorkAtStart, type Visit } from './visit';

/** All that is known of one page. */
export interface CheckedPage {
  /** The path that was opened. */
  readonly path: string;
  readonly visit: Visit;
  readonly speed: PageSpeed;
  readonly score: number;
  /** This computer was slower than a phone just then, so the times are too long. */
  readonly onSlowComputer: boolean;
  /** How long the app's own server took to begin its answer, at this computer's speed. */
  readonly serverMs: number;
  readonly answered: readonly Answered[];
  /** Whose the long work was. Empty for a page that answers quickly. */
  readonly time: readonly OwnerTime[];
  readonly code: readonly OwnerShare[];
}

/** Broken things come first, then what makes the page slow, then what keeps people out. */
export type Kind = 'broken' | 'slow' | 'access';

export interface Finding {
  readonly kind: Kind;
  /** What is wrong. The same on two pages is one finding. */
  readonly title: string;
  /** Where, a line each. */
  readonly details: readonly string[];
  readonly advice: string;
  /** How much it matters among its kind. */
  readonly weight: number;
}

/** Below this, a movement is too small to be seen. */
const SEEN_SHIFT = 0.01;
/** From here on, Lighthouse takes points off for the time a page cannot answer. */
export const LONG_BLOCK_MS = 200;
const UNUSED_BYTES = 20 * 1024;
const SLOW_SERVER_MS = 600;
const BIG_PICTURE_BYTES = 30 * 1024;
const MOST_DETAILS = 5;

/**
 * Chrome's "cumulative layout shift": the worst second-after-second burst of movements, at most five seconds long.
 */
export function movedTogether(shifts: readonly Shift[]): number {
  let worst = 0;
  let sum = 0;
  let start = 0;
  let last = -Infinity;

  for (const { at, value } of shifts) {
    if (at - last > 1000 || at - start > 5000) {
      sum = 0;
      start = at;
    }
    last = at;
    sum += value;
    worst = Math.max(worst, sum);
  }

  return worst;
}

function first(lines: readonly string[]): string[] {
  const shown = lines.slice(0, MOST_DETAILS);
  return lines.length > MOST_DETAILS ? [...shown, `and ${lines.length - MOST_DETAILS} more`] : shown;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const size = (bytes: number): string => formatSize(Math.round(bytes));

/** The file's name alone: an address can be very long. */
function fileName(address: string): string {
  return address.startsWith('data:') ? 'a picture in the page itself' : address.split('?')[0]!.split('/').at(-1)!;
}

function broken({ visit, answered }: CheckedPage): Finding[] {
  const findings: Finding[] = visit.problems.map(({ kind, text }) => kind === 'error' ? {
    kind: 'broken', title: `The page reported a mistake: ${text}`, details: [], weight: 100,
    advice: 'Run `auwla dev` and open the page: the console there shows the line.',
  } : {
    kind: 'broken', title: `Something did not load: ${text}`, details: [], weight: 90,
    advice: text.startsWith('/favicon.ico ')
      ? 'Browsers ask every site for its small picture. Put one in `public/favicon.ico`, or name another: `<link rel="icon" href="/icon.svg">`.'
      : 'Look at the address, and at what your server answers for it.',
  });

  const times = new Map<string, number>();
  for (const { method, path, use } of answered) {
    if (method === 'GET' && use === 'empty') times.set(path, (times.get(path) ?? 0) + 1);
  }
  const repeated = [...times].filter(([, count]) => count > 1);
  if (repeated.length > 0) {
    findings.push({
      kind: 'slow',
      title: 'The page asked its server for the same thing more than once',
      details: first(repeated.map(([path, count]) => `${count} times: ${path}`)),
      advice: 'Read it in one place, in a component above those that show it, and pass it down.',
      weight: 30,
    });
  }

  return findings;
}

function movement({ visit, speed }: CheckedPage): Finding[] {
  if (speed.moved < SEEN_SHIFT) return [];

  const biggest = [...visit.shifts].sort((one, other) => other.value - one.value).filter((shift) => shift.value >= SEEN_SHIFT / 2);
  const details = biggest.flatMap(({ at, parts }) => parts.slice(0, 2).map(({ name, from, to }) => `after ${seconds(at)}: ${name} went from ${from} to ${to}`));

  return [{
    kind: 'slow',
    title: 'Parts of the page move while it loads',
    details: first(details),
    advice: whyItMoved(visit, biggest),
    weight: 40 + speed.moved * 200,
  }];
}

/** A font that arrived this shortly before or after a movement is its reason. */
const SAME_MOMENT_MS = 150;

function whyItMoved({ fonts, pictures }: Visit, shifts: readonly Shift[]): string {
  const cameWith = (shift: Shift) => fonts.filter(({ at }) => Math.abs(at - shift.at) <= SAME_MOMENT_MS);
  const families = [...new Set(shifts.flatMap(cameWith).flatMap((font) => font.families))];
  const isExplained = families.length > 0 && shifts.every((shift) => cameWith(shift).length > 0);
  const unsized = pictures.filter((picture) => !picture.hasSize).map((picture) => picture.name);
  const reasons: string[] = [];

  if (families.length > 0) {
    reasons.push(`The font ${families.slice(0, 3).join(', ')} arrived just then, and its letters need other room than those before. `
      + 'Ask for its file early, with `<link rel="preload" as="font" type="font/woff2" crossorigin href="…">`, '
      + 'or give the font before it the same measures, with `size-adjust` in an `@font-face`.');
  }
  if (!isExplained && unsized.length > 0) {
    reasons.push(`These pictures have no size until they are there: ${unsized.slice(0, 3).join(', ')}. Give them \`width\` and \`height\`.`);
  } else if (!isExplained) {
    reasons.push('Something above or inside them grew: keep its room from the start, with a `min-height` or a placeholder of the same size.');
  }

  return reasons.join(' ');
}

function building({ visit, speed, time }: CheckedPage): Finding[] {
  const findings: Finding[] = [];
  const again = visit.rebuilt.filter(({ elements }) => elements > 1);

  if (again.length > 0) {
    findings.push({
      kind: 'slow',
      title: 'Parts that the server had sent were built again in the browser',
      details: first(again.map(({ name, elements }) => `${name}, ${elements} elements`)),
      advice: 'The browser came to another result than the server. Look for what differs between them: the time, a random number, `window`, `localStorage`.',
      weight: 50,
    });
  }

  if (speed.blocked >= LONG_BLOCK_MS) {
    // Shares, as the times are of a visit of their own, which was a little slower.
    const all = time.reduce((sum, { ms }) => sum + ms, 0);
    const framework = time.filter(({ name }) => isFramework(name)).reduce((sum, { ms }) => sum + ms, 0);
    const shares = [
      { name: 'Auwla itself, which builds and connects what the page shows', ms: framework },
      ...time.filter(({ name }) => !isFramework(name)),
    ].map(({ name, ms }) => ({ name, percent: Math.round((ms / all) * 100) })).filter(({ percent }) => percent >= 5);
    const pieces = longWorkAtStart(visit).length;
    findings.push({
      kind: 'slow',
      title: 'The page cannot answer a touch for a while',
      details: [
        `${Math.round(speed.blocked)} ms on a phone, in ${pieces} long ${pieces === 1 ? 'piece' : 'pieces'} of work`,
        ...first(shares.sort((one, other) => other.percent - one.percent).map(({ name, percent }) => `${percent} % of the JavaScript's time in ${name}`)),
      ],
      advice: 'Show less at first. What the first screen does not need can start when somebody gets there, or in `requestIdleCallback`.',
      weight: 30 + speed.blocked / 20,
    });
  }

  return findings;
}

/** The framework's own code is no work of the app's author. */
const isFramework = (name: string): boolean => name.startsWith('@auwla/') || name.startsWith('(');

function downloads({ visit, answered, code }: CheckedPage): Finding[] {
  const findings: Finding[] = [];
  const own = code.filter(({ name, unused }) => !isFramework(name) && unused >= 1024);
  const unused = own.reduce((sum, share) => sum + share.unused, 0);

  if (unused >= UNUSED_BYTES) {
    findings.push({
      kind: 'slow',
      title: 'The page loads code that it does not run',
      details: first(own.map((share) => `${size(share.unused)} of ${size(share.sent)} in ${share.name}`)),
      advice: 'Load it when somebody needs it: `const { draw } = await import(\'./chart\')`. A page that is only shown at a route gets a file of its own by itself.',
      weight: 10 + unused / 4096,
    });
  }

  const { largest } = visit;
  if (largest?.lazy === true) {
    findings.push({
      kind: 'slow',
      title: 'The largest picture of the first screen waits',
      details: [largest.name],
      advice: 'Take `loading="lazy"` off it, and add `fetchpriority="high"`.',
      weight: 45,
    });
  }

  const sizes = new Map(answered.filter(({ use }) => use === 'image').map(({ path, bytes }) => [path, bytes]));
  const tooLarge = visit.pictures.flatMap(({ name, source, width, shown }) => {
    const url = URL.canParse(source) ? new URL(source) : null;
    const bytes = url === null ? 0 : sizes.get(url.pathname + url.search) ?? 0;
    return shown > 0 && width > shown * 2 && bytes >= BIG_PICTURE_BYTES ? [{ name, source, width, shown, bytes }] : [];
  });
  if (tooLarge.length > 0) {
    findings.push({
      kind: 'slow',
      title: 'Pictures are much larger than they are shown',
      details: first(tooLarge.map(({ source, width, shown, bytes }) => `${fileName(source)}: ${formatSize(bytes)}, ${width} pixels wide, shown at ${shown}`)),
      advice: 'Save them smaller, or offer several sizes with `srcset`.',
      weight: 10 + tooLarge.reduce((sum, { bytes }) => sum + bytes, 0) / 20_000,
    });
  }

  return findings;
}

function server({ serverMs }: CheckedPage): Finding[] {
  if (serverMs < SLOW_SERVER_MS) return [];
  return [{
    kind: 'slow',
    title: 'The server takes long to begin its answer',
    details: [`${seconds(serverMs)} on this computer`],
    advice: 'Send the page before its slow data is there: put the part that waits into a `<Group>` with `pending`.',
    weight: 20 + serverMs / 100,
  }];
}

function access({ visit }: CheckedPage): Finding[] {
  const findings: Finding[] = [];
  const add = (title: string, details: readonly string[], advice: string, weight: number) => {
    findings.push({ kind: 'access', title, details: first(details), advice, weight });
  };

  const unnamed = new Map<string, string[]>();
  for (const { role, name } of visit.unnamed) unnamed.set(role, [...unnamed.get(role) ?? [], name]);
  for (const [role, names] of unnamed) {
    const isPicture = role === 'image' || role === 'img';
    add(
      isPicture ? 'Pictures have no words for people who cannot see them' : `A ${role} has no name for people who cannot see it`,
      names,
      isPicture ? 'Say in `alt` what the picture shows, or write `alt=""` if it is only decoration.' : 'Give it a text, a `<label>` or an `aria-label`.',
      30,
    );
  }

  if (visit.faint.length > 0) {
    add('Text is hard to read on what is behind it', visit.faint.map(({ name, count, colors, contrast, needed }) => `${colors}: contrast ${contrast}, needs ${needed}: ${name}${count > 1 ? ` and ${count - 1} more` : ''}`),
      'Make the text darker or lighter than its background.', 25);
  }
  if (visit.title.trim() === '') add('The page has no title', [], 'Write a `<title>` in the page\'s `<head>`.', 22);
  if (visit.description.trim() === '') {
    add('The page does not describe itself', [], 'Write `<meta name="description" content="…">` in the page\'s `<head>`: search engines show it.', 10);
  }
  if (visit.language === '') add('The page does not say its language', [], 'Write it on the page: `<html lang="en">`.', 20);
  if (!visit.hasViewport) {
    add('The page is not made for phones', [], 'Add `<meta name="viewport" content="width=device-width, initial-scale=1">`.', 40);
  }
  if (visit.headings !== 1) {
    add(visit.headings === 0 ? 'The page has no main heading' : `The page has ${visit.headings} main headings`, [], 'Give it one `<h1>` that says what it is about.', 8);
  }

  return findings;
}

/** Everything to fix on one page. */
export function findingsOf(page: CheckedPage): Finding[] {
  return [broken, movement, building, downloads, server, access].flatMap((look) => look(page));
}

/** One thing to fix, on all the pages that have it. */
export interface SharedFinding extends Omit<Finding, 'details'> {
  readonly pages: readonly string[];
  /** Where it is, the worst first. Pages where it is in the same places, such as a bar that each page has, are one entry. */
  readonly places: readonly { readonly pages: readonly string[]; readonly details: readonly string[] }[];
}

const ORDER: readonly Kind[] = ['broken', 'slow', 'access'];

/** The findings of all pages, each once, the most important first. */
export function together(pages: readonly { readonly path: string; readonly findings: readonly Finding[] }[]): SharedFinding[] {
  const found = new Map<string, { readonly path: string; readonly finding: Finding }[]>();
  for (const { path, findings } of pages) {
    for (const finding of findings) found.set(finding.title, [...found.get(finding.title) ?? [], { path, finding }]);
  }

  const shared = [...found.values()].map((all): SharedFinding => {
    const worstFirst = [...all].sort((one, other) => other.finding.weight - one.finding.weight);
    const places = new Map<string, { readonly pages: string[]; readonly details: readonly string[] }>();
    for (const { path, finding: { details } } of worstFirst) {
      const key = details.join('\n');
      const known = places.get(key);
      if (known === undefined) places.set(key, { pages: [path], details });
      else known.pages.push(path);
    }
    const { kind, title, advice, weight } = worstFirst[0]!.finding;
    return { kind, title, advice, weight, pages: all.map(({ path }) => path), places: [...places.values()] };
  });

  return shared.sort((one, other) => ORDER.indexOf(one.kind) - ORDER.indexOf(other.kind) || other.weight - one.weight);
}
