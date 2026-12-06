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

/** What is there now, read from the page (never by running app code): `"coun 10"`, `false`. */
export function current(note: SiteNote): string {
  const element = elementOf(note);
  if (note.kind === 'text') return note.node.nodeType === 8 ? '' : quoted((note.node.textContent ?? '').replace(/\s+/g, ' ').trim());
  if (element === null || (note.kind !== 'attribute' && note.kind !== 'property')) return '';
  const property = note.name in element ? (element as unknown as Record<string, unknown>)[note.name] : undefined;
  if (typeof property === 'string') return quoted(property);
  if (typeof property === 'boolean' || typeof property === 'number') return String(property);
  const attribute = element.getAttribute(note.name);
  return attribute === null ? 'not set' : quoted(attribute);
}

/** Where a site writes, in words: `text of <p>`, `disabled of <button>`, `what shows in <ul>`. */
export function where(note: SiteNote): string {
  const tag = `<${elementOf(note)?.localName ?? 'page'}>`;
  if (note.kind === 'conditional') return `which part shows in ${tag}`;
  // A comment marks a place that shows markup or a list; a text node or an element shows text.
  if (note.kind === 'text') return note.node.nodeType === 8 ? `what shows in ${tag}` : `text of ${tag}`;
  return `${note.name} of ${tag}`;
}

