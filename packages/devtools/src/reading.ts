/**
 * What the page shows at every place the compiler noted, read before and after a reaction, and what is different
 * (`wiki/devtools.md`). Read from the page itself, so an input's value counts too, which a DOM observer would miss.
 */
import { markHandle } from '@auwla/runtime';
import type { SiteNote } from '@auwla/runtime/hot';
import { settings } from './settings';
import { elementOf, fileName, held, inWords, where, type Held } from './sites';

/** What the page shows differently. */
export interface Change {
  readonly kind: 'changed' | 'added' | 'removed';
  /** The state the site reads, by name (`count`), or its code when not noted. */
  readonly reads: string;
  readonly where: string;
  readonly before: string;
  readonly after: string;
  /** The component that shows it, and its file and line; empty when it is not known. */
  readonly component: string;
  readonly place: string;
  /** The element to light up; for a removed part, the element it was in, now off the page (`places.ts` knows where it was). */
  readonly element: Element | null;
}

/** A noted site, and what the page held there. Only what changed is put into words. */
interface Shown {
  readonly note: SiteNote;
  readonly value: Held;
  readonly element: Element | null;
}

/**
 * What the page shows at each node with noted sites. Most nodes have one or two, so they are a plain list: a page has
 * thousands, and is read at each reaction.
 */
export type Reading = ReadonlyMap<Node, Shown[]>;

/**
 * What each noted site on the page shows now, by its node and what it writes there: an element the runtime builds from
 * props gets new notes at each update, which are still the same site (the Add button was "removed" and "added" each time).
 */
export function readPage(): Reading {
  const { inspector, document } = settings;
  const reading = new Map<Node, Shown[]>();

  for (const note of inspector.sitesUnder(document.body)) {
    if (note.kind === 'event') continue;
    const site: Shown = { note, value: held(note), element: elementOf(note) };
    const sites = reading.get(note.node);
    if (sites === undefined) {
      reading.set(note.node, [site]);
      continue;
    }
    // Two notes of one place: the later one counts.
    const at = sites.findIndex((earlier) => isSameSite(earlier.note, note));
    if (at === -1) sites.push(site);
    else sites[at] = site;
  }

  return reading;
}

export function elementsIn(reading: Reading): Set<Element> {
  const elements = new Set<Element>();
  for (const sites of reading.values()) {
    for (const { element } of sites) {
      if (element !== null) elements.add(element);
    }
  }
  return elements;
}

/** Whether two notes of one node are of one place: the kind and the name of what is written there. */
function isSameSite(one: SiteNote, other: SiteNote): boolean {
  return one.kind === other.kind && one.name === other.name;
}

function siteIn(sites: readonly Shown[] | undefined, note: SiteNote): Shown | undefined {
  return sites?.find((site) => isSameSite(site.note, note));
}

/** An empty text node a list or a slot adds to mark its place shows nothing. */
function showsNothing({ note, value }: Shown): boolean {
  return value !== undefined && inWords(value, note) === '""';
}

/** `shown`: the site as it is now, or as it was last seen where it left the page. */
function change(kind: Change['kind'], { note, element }: Shown, before: string, after: string): Change {
  const reads = note.reads.length === 0 ? note.code : note.reads.map((read) => read.name).join(', ');
  const maker = settings.inspector.makerOf(note.node);
  return markHandle({
    kind, reads, where: where(note, element), before, after, element,
    component: maker?.name ?? '',
    place: fileName(note.place),
  });
}

/** What `after` shows differently from `before`. */
export function changesBetween(before: Reading, after: Reading): Change[] {
  const changes: Change[] = [];

  for (const [node, sites] of after) {
    const earlier = before.get(node);

    for (const site of sites) {
      const was = siteIn(earlier, site.note);

      if (was === undefined) {
        if (!showsNothing(site)) changes.push(change('added', site, '', shownBy(site)));
        continue;
      }

      if (Object.is(was.value, site.value)) continue;

      const words = inWords(was.value, was.note);
      const nowWords = inWords(site.value, site.note);
      // Spaces that the page does not show are no change.
      if (words !== nowWords) changes.push(change('changed', site, words, nowWords));
    }
  }

  for (const [node, sites] of before) {
    const later = after.get(node);

    for (const site of sites) {
      if (siteIn(later, site.note) !== undefined || showsNothing(site)) continue;
      changes.push(change('removed', site, shownBy(site), ''));
    }
  }

  return changes;
}

/** Changes told as one: the same place in every row of a list, or all that a component added. */
export interface ChangeGroup {
  readonly kind: Change['kind'];
  /** `text of <h1>`; for what came or went, `<li>`, or `12 parts`. */
  readonly what: string;
  /** What it reads: `count`; empty for parts that came or went. */
  readonly reads: string;
  readonly component: string;
  readonly place: string;
  readonly times: number;
  /** The first few, in words: `"coun 10" → "coun 11"`. */
  readonly examples: readonly string[];
}

const MOST_EXAMPLES = 3;

/** What a part that came or went shows; nothing for an attribute it does not have. */
function shownBy({ note, value }: Shown): string {
  return value === null ? '' : inWords(value, note);
}

/** How a change reads: `"coun 10" → "coun 11"`; of a part that came or went, what it shows. */
export function values(change: Change): string {
  const text = change.kind === 'added' ? change.after : change.kind === 'removed' ? change.before : `${change.before} → ${change.after}`;
  return text.replace(/\s+/g, ' ');
}

/** Whether a person would name it: of a part that came or went its text, and not each of its attributes. */
export function isTelling(change: Change): boolean {
  return change.kind === 'changed' || change.where.startsWith('text of') || change.where.startsWith('value of');
}

/** What a person sees first: text that changed, then what came and went, then attributes. */
function weight(kind: Change['kind'], where: string): number {
  if (kind !== 'changed') return 1;
  return where.startsWith('text of') || where.startsWith('value of') ? 0 : 2;
}

/** The changes of a reaction as a person or an agent wants to read them: most telling first, and each only once. */
export function grouped(changes: readonly Change[]): ChangeGroup[] {
  const groups = new Map<string, { first: Change; all: Change[] }>();
  for (const change of changes) {
    const key = change.kind === 'changed'
      ? [change.kind, change.where, change.reads, change.component, change.place].join('\n')
      : [change.kind, change.component].join('\n');
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { first: change, all: [change] });
    else group.all.push(change);
  }

  return [...groups.values()]
    .sort((left, right) => weight(left.first.kind, left.first.where) - weight(right.first.kind, right.first.where))
    .map(({ first, all }) => {
      const isChange = first.kind === 'changed';
      const examples = [...new Set(all.filter(isTelling).map(values).filter((text) => text !== ''))];
      return markHandle({
        kind: first.kind,
        what: isChange ? first.where : all.length > 1 ? `${all.length} parts` : `<${first.element?.localName ?? 'page'}>`,
        reads: isChange ? first.reads : '',
        component: first.component,
        place: first.place,
        times: all.length,
        examples: examples.slice(0, MOST_EXAMPLES),
      });
    });
}
