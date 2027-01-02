/**
 * The words the devtools use for a noted site (`@auwla/runtime/hot`, `SiteNote`): where it writes,
 * and what the page shows there now. Read from the page, never by running the app's code.
 */
import type { SiteNote } from '@auwla/runtime/hot';

/** The element a site writes into: itself, or the parent of its text or comment node. */
export function elementOf(note: SiteNote): Element | null {
  return note.node.nodeType === 1 ? note.node as Element : note.node.parentElement;
}

/** A short name for an element a person can find on the page: its tag, and its label or text. */
export function named(element: Element | null): string {
  if (element === null) return 'the page';
  // What a person sees first: a field's placeholder, else its text, else its accessible name.
  const visible = (element.getAttribute('placeholder') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim();
  const text = visible !== '' ? visible : (element.getAttribute('aria-label') ?? '').trim();
  return text === '' ? `<${element.localName}>` : `<${element.localName}> ${quoted(text, 24)}`;
}

export function quoted(text: string, length = 40): string {
  return `"${text.length > length ? `${text.slice(0, length - 1)}…` : text}"`;
}

/** A note's kind as the devtools say it: what a request gave is `data`. */
export function kindWord(kind: string): string {
  return kind === 'source' ? 'data' : kind;
}

/** What a site's place on the page holds: `null` for an attribute that is not there, `undefined` where nothing can be read. */
export type Held = string | number | boolean | null | undefined;

/** What is there now, read from the page (never by running app code). */
export function held(note: SiteNote): Held {
  const { node, kind, name } = note;
  if (kind === 'text') return node.nodeType === 8 ? undefined : node.textContent ?? '';
  const element = elementOf(note);
  if (element === null || (kind !== 'attribute' && kind !== 'property')) return undefined;
  const property = name in element ? (element as unknown as Record<string, unknown>)[name] : undefined;
  // A report leaves the computer: of a password only how long it is.
  if (name === 'value' && typeof property === 'string' && element.getAttribute('type') === 'password') return '•'.repeat(property.length);
  if (typeof property === 'string' || typeof property === 'boolean' || typeof property === 'number') return property;
  return element.getAttribute(name);
}

/** What a site held, in words: `"coun 10"`, `false`, `not there now`. */
export function inWords(value: Held, note: SiteNote): string {
  if (value === undefined) return '';
  // An attribute that is left off is no mistake: `aria-current` is only on the link of the page that is open.
  if (value === null) return 'not there now';
  if (typeof value !== 'string') return String(value);
  return quoted(note.kind === 'text' ? value.replace(/\s+/g, ' ').trim() : value);
}

/** What is there now, in words. */
export function current(note: SiteNote): string {
  return inWords(held(note), note);
}

/** A file, or a place in one, as a report names it, from the project's folder: `src/App.auwla:12`. */
export function fileName(file: string): string {
  return file.replace(/^\.\//, '');
}

/** `src/App.auwla:12`, or the file alone. */
export function placeIn(file: string, line: number | null): string {
  return line === null ? fileName(file) : `${fileName(file)}:${line}`;
}

/** Where a site writes, in words: `text of <p>`, `disabled of <button>`, `what shows in <ul>`. `element`: the one it is in, or was. */
export function where(note: SiteNote, element = elementOf(note)): string {
  const tag = `<${element?.localName ?? 'page'}>`;
  if (note.kind === 'conditional') return `which part shows in ${tag}`;
  // A comment marks a place that shows markup or a list; a text node or an element shows text.
  if (note.kind === 'text') return note.node.nodeType === 8 ? `what shows in ${tag}` : `text of ${tag}`;
  return `${note.name} of ${tag}`;
}

