/**
 * What the page knows of the app's CSS. Lynx applies the CSS itself, and does not say which rules an
 * element has got. A few things have to be known here, though, to make the right element at all: whether it
 * blurs what is behind it, whether a `<span>` is a box, which way a `<ul>` scrolls. The build notes the rules
 * that say so (`src/lynx-css.ts`), and this finds the ones for an element's classes.
 *
 * Only the element's own classes are compared, and not where it stands: `.card h2 { display: flex }` counts for
 * every `<h2>` of that component. A box in place of a line looks the same in most cases.
 */
import type { CssNotes, GeneratedBox, StyleHint } from '../src/lynx-css';
import type { GeneratedPlace } from '../src/lynx-names';

export type StyleNotes = CssNotes;

/** What the rules for some classes say together: the last one that says something wins. */
export type Hints = Omit<StyleHint, 'classes'>;

const NONE: Hints = {};

const NO_NOTES: StyleNotes = { blurs: [], hints: [], attributes: [], places: [], generated: [] };

let notes = NO_NOTES;
let known = new Map<string, Hints>();

/** Take the app's notes, before the app mounts. */
export function setStyleNotes(next: StyleNotes | undefined): void {
  notes = next ?? NO_NOTES;
  known = new Map();
}

/** How far an element with these classes blurs what is behind it, by the last rule that says so. */
export function backdropBlurOf(classes: string): string | undefined {
  // Most apps have none, and this runs for each view made.
  if (notes.blurs.length === 0) {
    return undefined;
  }
  const own = new Set(classes.split(/\s+/));
  return notes.blurs.findLast((blur) => blur.classes.every((name) => own.has(name)))?.radius;
}

/** What the CSS says of how an element with these classes is built. */
export function hintsFor(classes: string): Hints {
  let hints = known.get(classes);
  if (hints === undefined) {
    const own = new Set(classes.split(/\s+/));
    hints = notes.hints
      .filter((hint) => hint.classes.every((name) => own.has(name)))
      .reduce<Hints>((all, { classes: _classes, ...said }) => ({ ...all, ...said }), NONE);
    known.set(classes, hints);
  }
  return hints;
}

/** What the CSS puts in an element with these classes, by itself: the content of its `::before` or its `::after`. */
export function generatedIn(classes: string, place: GeneratedPlace): GeneratedBox['content'] | undefined {
  if (notes.generated.length === 0) {
    return undefined;
  }
  const own = new Set(classes.split(/\s+/));
  return notes.generated.findLast((box) => box.place === place && box.classes.every((name) => own.has(name)))?.content;
}

/** The attributes some style selects by, each with the class that stands for it. */
export function selectedAttributes(): StyleNotes['attributes'] {
  return notes.attributes;
}

/** The places among siblings some style selects by: `first-child`, `nth-child(2)`. */
export function selectedPlaces(): readonly string[] {
  return notes.places;
}
