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

/** All that the notes say of an element with some classes. */
interface Said {
  readonly hints: Hints;
  /** How far it blurs what is behind it. */
  readonly blur: string | undefined;
  /** What its `::before` and its `::after` hold. */
  readonly generated: Readonly<Partial<Record<GeneratedPlace, GeneratedBox['content']>>>;
}

const NO_NOTES: StyleNotes = { blurs: [], hints: [], attributes: [], places: [], generated: [] };

let notes = NO_NOTES;

/**
 * What was found, by the classes as they are written. A page has thousands of elements and few different sets of
 * classes, and each element asks several times as it is made, so the notes are gone through once for each set.
 */
let known = new Map<string, Said>();

/** Each different set of hints once, so that two elements built alike have the same object (`Flow.classesChanged`). */
let differentHints = new Map<string, Hints>();

/** Take the app's notes, before the app mounts. */
export function setStyleNotes(next: StyleNotes | undefined): void {
  notes = next ?? NO_NOTES;
  known = new Map();
  differentHints = new Map();
  hintRules = new RulesByClass(notes.hints);
  boxRules = new RulesByClass(notes.generated);
  blurRules = new RulesByClass(notes.blurs);
}

function saidOf(classes: string): Said {
  let said = known.get(classes);
  if (said === undefined) {
    said = readNotes(new Set(classes.split(/\s+/)));
    known.set(classes, said);
  }
  return said;
}

/** A rule of the notes, with its place among them: of two that say something else, the later one counts. */
interface Placed<Rule> {
  readonly rule: Rule;
  readonly index: number;
}

/** The rules by one of the classes each needs. An app has hundreds, and an element's few classes name a handful. */
class RulesByClass<Rule extends { readonly classes: readonly string[] }> {
  private readonly byClass = new Map<string, Placed<Rule>[]>();

  constructor(rules: readonly Rule[]) {
    rules.forEach((rule, index) => {
      // The last is the most telling: the first ones are the tag's and the component's.
      const key = rule.classes.findLast((name) => !name.startsWith('aw-')) ?? rule.classes.at(-1)!;
      this.byClass.set(key, [...(this.byClass.get(key) ?? []), { rule, index }]);
    });
  }

  /** The rules for an element with these classes, in their order. */
  for(own: ReadonlySet<string>): Rule[] {
    const found: Placed<Rule>[] = [];
    for (const name of own) {
      for (const placed of this.byClass.get(name) ?? []) {
        if (placed.rule.classes.every((needed) => own.has(needed))) {
          found.push(placed);
        }
      }
    }
    return found.sort((one, other) => one.index - other.index).map(({ rule }) => rule);
  }
}

let hintRules = new RulesByClass(NO_NOTES.hints);
let boxRules = new RulesByClass(NO_NOTES.generated);
let blurRules = new RulesByClass(NO_NOTES.blurs);

function readNotes(own: ReadonlySet<string>): Said {
  const hints: Hints = {};
  for (const { classes: _classes, ...said } of hintRules.for(own)) {
    Object.assign(hints, said);
  }
  const generated: { [Place in GeneratedPlace]?: GeneratedBox['content'] } = {};
  for (const { place, content } of boxRules.for(own)) {
    generated[place] = content;
  }
  const written = JSON.stringify(hints);
  differentHints.set(written, differentHints.get(written) ?? hints);
  return { hints: differentHints.get(written)!, blur: blurRules.for(own).at(-1)?.radius, generated };
}

/** How far an element with these classes blurs what is behind it, by the last rule that says so. */
export function backdropBlurOf(classes: string): string | undefined {
  // Most apps have none, and this runs for each view made.
  return notes.blurs.length === 0 ? undefined : saidOf(classes).blur;
}

/** What the CSS says of how an element with these classes is built: the same object each time. */
export function hintsFor(classes: string): Hints {
  return saidOf(classes).hints;
}

/** What the CSS puts in an element with these classes, by itself: the content of its `::before` or its `::after`. */
export function generatedIn(classes: string, place: GeneratedPlace): GeneratedBox['content'] | undefined {
  return notes.generated.length === 0 ? undefined : saidOf(classes).generated[place];
}

/** The attributes some style selects by, each with the class that stands for it. */
export function selectedAttributes(): StyleNotes['attributes'] {
  return notes.attributes;
}

/** The places among siblings some style selects by: `first-child`, `nth-child(2)`. */
export function selectedPlaces(): readonly string[] {
  return notes.places;
}
