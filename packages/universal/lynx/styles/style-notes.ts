/**
 * What the page knows of the app's CSS. Lynx applies the CSS itself, and does not say which rules an
 * element has got. A few things have to be known here, though, to make the right element at all: whether it
 * blurs what is behind it, whether a `<span>` is a box, which way a `<ul>` scrolls. The build notes the rules
 * that say so (`src/css/css-notes.ts`), and this finds the ones for an element's classes.
 *
 * For how an element is built, the app's classes around it are compared too: `.system span { text-align: center }`
 * says nothing of a `<span>` elsewhere. For the rest, only its own classes are.
 *
 * **Each answer is worked out once.** A row of a chat has the page ask some five hundred times, and Lynx runs this without
 * a compiler. So what goes by an element's classes alone is kept with those (`Said`), and what goes by where it stands
 * too, with that (`StyleContext`): the rows of a list are alike, and the next one finds all of it there.
 */
import type { ColorNote, CssNotes, DrawnNote, DrawnStep, GeneratedBox, HasNote, ScopedVars, StyleHint } from '../../src/css/css-notes';
import { isForWords, PASSED_ON } from '../../src/shared/drawings';
import { endOf } from '../../src/shared/sums';
import { DRAWING_TAG, HTML_TAGS } from '../../src/shared/html-tags';
import { COLOR_VARIABLE, HTML_CLASS, NO_LIMIT, SCOPE_CLASS_PREFIX, type GeneratedPlace, type LeastInset } from '../../src/shared/lynx-names';
import { isPhone } from '../platform';
import type { Reach } from './inherited';

export type StyleNotes = CssNotes;

/** What the rules for some classes say together: the last one that says something wins. */
export type Hints = Omit<StyleHint, 'classes' | 'under' | 'media' | 'important'>;

/** All that the notes say of an element with some classes. */
interface Said {
  /** All that rules for these classes say of how it is built, wherever it stands. */
  readonly hints: Hints;
  /** Those rules, if some count only within certain elements. */
  readonly byPlace: readonly StyleHint[] | undefined;
  /** What there may be to see to for an element with these classes, each a bit (`marksOf`). */
  readonly marks: number;
  /** Those of the classes that some rule asks of an element around the one it is for. Null where there are none. */
  readonly telling: Telling | null;
  /** The rules for its `::before` and its `::after`, those that weigh more behind the others. */
  readonly generated: readonly GeneratedBox[];
  /** The sums to work out for it, by the variable each goes in. */
  readonly sums: Readonly<Record<string, string>> | undefined;
  /** The pictures to write for it (`gradients.ts`). */
  readonly images: NonNullable<StyleNotes['images']> | undefined;
}

/** The classes of an element that count for what is in it. */
interface Telling {
  readonly names: ReadonlySet<string>;
  /** The same as one text. */
  readonly key: string;
}

/**
 * What a rule may ask to be seen to for an element, wherever that stands. Most elements have none of it, which is one look
 * for each new one, in place of a question for each of these.
 */
/** Some rule counts for it while the mouse is over it. */
export const HOVERS = 1;
/** Some rule may make a layer of it, in an app where things lie over each other. */
export const LIFTS = 2;
/** A `z-index`. */
export const HAS_LEVEL = 4;
/** What Lynx hangs further out than where it stands: a `z-index`, `position: fixed`, `position: sticky`. */
export const HANGS = 8;
/** A `clip-path` or corners that go by its size, or a box that some `@container` goes by. */
export const GOES_BY_SIZE = 16;
/** A `::before` or an `::after`. */
export const GENERATES = 32;
/** Something the page works out itself: a sum, a gradient, or a move that its own `style` may be beside. */
export const WORKED_OUT = 64;
/** A `touch-action`. */
export const TOUCHES = 128;
/** Of `WORKED_OUT`, a move. */
const MOVES = 256;

const NO_NOTES: StyleNotes = { hints: [], colors: [], vars: [], attributes: [], places: [], generated: [], breakpoints: [], schemes: [] };

let notes = NO_NOTES;
/** The page's active `:root` classes (e.g. `aw-at-0` for `[data-theme="dark"]`), for theme variables. */
let pageClasses: ReadonlySet<string> = new Set();

/** The variables that code sets on the page, `document.documentElement.style.setProperty('--x', …)`. */
let pageVariables: ReadonlyMap<string, string> = new Map();

export function setPageVariables(variables: ReadonlyMap<string, string>): void {
  pageVariables = variables;
  // No rule goes by them, only what a variable comes to.
  valuesVersion += 1;
}

/** Record the page element's active classes so `colorOf` resolves `:root` variables for the current theme. */
export function setPageClasses(classes: readonly string[]): void {
  if (classes.length !== pageClasses.size || !hasAll(pageClasses, classes)) {
    pageClasses = new Set(classes);
    forgetContexts();
  }
}

/**
 * What was found, by the classes as they are written. A page has thousands of elements and few different sets of
 * classes, and each element asks several times as it is made, so the notes are gone through once for each set.
 */
let known = new Map<string, Said>();

/** The classes that some rule asks of an element around the one it is for. */
let telling: ReadonlySet<string> = new Set();

/** The classes by which an element changes the styles of those in it, and which of them each set of classes has. */
let around: ReadonlySet<string> = new Set();
let knownAround = new Map<string, string>();

/** Each different set of hints once, so that two elements built alike have the same object (`Flow.classesChanged`). */
let differentHints = new Map<string, Hints>();

/** Whether some style has something stand in the window: `position: fixed`. */
let hasFixed = false;
/** The classes that may make a layer of an element, in an app where things lie over each other. */
let lifts: ReadonlySet<string> = new Set();

let inheritedWithinSet: ReadonlySet<string> | undefined;
let inheritedOwnSet: ReadonlySet<string> | undefined;

let notesVersion = 0;

/** Monotonic version incremented whenever `setStyleNotes` replaces the page's stylesheet notes. */
export function styleNotesVersion(): number {
  return notesVersion;
}

/** Take the app's notes, before the app mounts. */
export function setStyleNotes(next: StyleNotes | undefined): void {
  notesVersion += 1;
  notes = next ?? NO_NOTES;
  known = new Map();
  knownAfter = new Map();
  knownStates = new Map();
  clipsBySize = notes.hints.some(({ clip }) => clip !== undefined);
  // Only the desktop draws them badly.
  fullCorners = notes.hints.some(({ corners }) => corners !== undefined) && !isPhone();
  knownStatesOfPage = new Map();
  around = new Set(notes.around);
  knownAround = new Map();
  differentHints = new Map();
  medias.clear();
  forgetContexts();
  inheritedWithinSet = notes.inherited === undefined ? undefined : new Set(notes.inherited.within);
  inheritedOwnSet = notes.inherited === undefined ? undefined : new Set(notes.inherited.own);
  hintRules = new RulesByClass(notes.hints);
  colorRules = new RulesByClass(notes.colors ?? []);
  changesLetters = notes.hints.some(({ letters }) => letters !== undefined && letters !== 'none');
  hasFixed = notes.hints.some(({ fixed }) => fixed === true);
  lifts = new Set(notes.lifts);
  scopeRules = new RulesByClass(notes.scopedVars ?? []);
  pageRules = pageRulesByName();
  attributeNames = new Set(notes.attributes.map(({ name }) => name));
  asksForEmpty = notes.places.some((place) => place.endsWith('empty'));
  telling = new Set([
    ...[...notes.hints, ...(notes.colors ?? []), ...(notes.drawn ?? []), ...(notes.scopedVars ?? []), ...notes.generated].flatMap(({ under = [] }) => under.flat()),
    // What sets a variable tells all that is in it.
    ...(notes.scopedVars ?? []).flatMap(({ classes }) => classes),
    // As does what gives a drawing further in its `fill`, or the words there their font.
    ...(notes.drawn ?? []).flatMap(({ classes, said }) => (Object.keys(said).some((name) => PASSED_ON.has(name) || isForWords(name)) ? classes : [])),
    // And so does what changes the letters of a text.
    ...notes.hints.flatMap(({ classes, letters }) => (letters === undefined ? [] : classes)),
  ]);
  sumRules = new RulesByClass(notes.sums ?? []);
  imageRules = new RulesByClass((notes.images ?? []).filter(({ classes }) => classes.length > 0));
  pageImages = (notes.images ?? []).filter(({ classes }) => classes.length === 0);
  movesBeside = notes.hints.some(({ moves }) => moves !== undefined);
  boxRules = new RulesByClass(notes.generated);
  byPlaceGenerated = notes.generated.some(({ under, media }) => under !== undefined || media !== undefined);
}

function saidOf(classes: string): Said {
  let said = known.get(classes);
  if (said === undefined) {
    said = readNotes(new Set(classes.split(/\s+/)));
    known.set(classes, said);
  }
  return said;
}

/** What there may be to see to for an element with these classes: `HOVERS`, `LIFTS` and the others, 0 for the most. */
export function marksOf(classes: string): number {
  return classes === '' ? 0 : saidOf(classes).marks;
}

/** Whether `own` has every one of `names`. */
function hasAll(own: ReadonlySet<string>, names: readonly string[]): boolean {
  for (let i = 0; i < names.length; i++) {
    if (!own.has(names[i]!)) {
      return false;
    }
  }
  return true;
}

/** A rule of the notes, with its place among them: of two that say something else, the later one counts. */
interface Placed<Rule> {
  readonly rule: Rule;
  readonly index: number;
}

/** The rules by one of the classes each needs. An app has hundreds, and an element's few classes name a handful. */
export class RulesByClass<Rule extends { readonly classes: readonly string[] }> {
  private readonly byClass = new Map<string, Placed<Rule>[]>();

  readonly isEmpty: boolean;

  constructor(rules: readonly Rule[]) {
    this.isEmpty = rules.length === 0;
    rules.forEach((rule, index) => {
      // The last is the most telling: the first ones are the tag's and the component's.
      const key = rule.classes.findLast((name) => !name.startsWith('aw-')) ?? rule.classes.at(-1)!;
      const list = this.byClass.get(key);
      if (list === undefined) {
        this.byClass.set(key, [{ rule, index }]);
      } else {
        list.push({ rule, index });
      }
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
let colorRules = new RulesByClass<ColorNote>([]);
let boxRules = new RulesByClass(NO_NOTES.generated);
let scopeRules = new RulesByClass<ScopedVars>([]);

let sumRules = new RulesByClass<NonNullable<StyleNotes['sums']>[number]>([]);
/** Whether some rule takes a move from an element's own `style`. */
let movesBeside = false;

/** The sums to work out for an element with these classes, by the variable each goes in. */
export function sumsFor(classes: string): Readonly<Record<string, string>> | undefined {
  return sumRules.isEmpty || classes === '' ? undefined : saidOf(classes).sums;
}

let imageRules = new RulesByClass<NonNullable<StyleNotes['images']>[number]>([]);
let pageImages: NonNullable<StyleNotes['images']> = [];

/** The pictures to write for an element with these classes, or for the page itself (`gradients.ts`). */
export function imagesFor(classes: string): StyleNotes['images'] {
  return classes === '' ? pageImages : imageRules.isEmpty ? undefined : saidOf(classes).images;
}

export function stylesMove(): boolean {
  return movesBeside;
}

/** The variables that something the page works out depends on (`live-styles.ts`). */
export function movingVariables(): readonly string[] {
  return notes.moving ?? [];
}

/** The attributes some rule asks for. */
let attributeNames: ReadonlySet<string> = new Set();

/** More than any selector weighs. */
const IMPORTANT = 1_000_000;

interface Weighed extends Pick<StyleHint, 'classes' | 'weight' | 'important' | 'under'> {}

/** How much a rule weighs against others: a class more than a tag, which is a class here too. An attribute and a place, `:first-child`, count as a class. */
function weightOf(rule: Weighed): number {
  return (rule.important === true ? IMPORTANT : 0) + (rule.weight ?? weightOfNames(rule));
}

function weightOfNames({ classes, under = [] }: Weighed): number {
  const scale = notes.scale ?? { tag: 1, class: 3 };
  const sum = (names: readonly string[]) => names.reduce((total, name) => total + (isTag(name) ? scale.tag : isLight(name) ? 1 : scale.class), 0);
  return sum(classes) + under.reduce((total, part) => total + sum(part), 0);
}

function isTag(name: string): boolean {
  const tag = name.startsWith('aw-') ? name.slice('aw-'.length) : '';
  return HTML_TAGS.has(tag) || tag === DRAWING_TAG;
}

/** The scope of a component, and the class for `*`. */
function isLight(name: string): boolean {
  return name === HTML_CLASS || name.startsWith(SCOPE_CLASS_PREFIX);
}

function readNotes(own: ReadonlySet<string>): Said {
  // As CSS has it: the rule that names more wins, and of two that name as much the later one.
  const rules = byWeight(hintRules.for(own));
  const hasCondition = rules.some(({ under, media }) => under !== undefined || media !== undefined);
  const unconditional = hasCondition ? rules.filter(({ under, media }) => under === undefined && media === undefined) : rules;
  const generated = byWeight(boxRules.for(own));
  const sums = sumRules.for(own).map((rule) => rule.sums);
  const images = imageRules.for(own);
  return {
    hints: together(unconditional),
    byPlace: hasCondition ? rules : undefined,
    marks: rules.reduce((marks, rule) => marks | marksOfRule(rule), 0)
      | (generated.length > 0 ? GENERATES : 0)
      | (sums.length > 0 || images.length > 0 ? WORKED_OUT : 0)
      | ([...own].some((name) => lifts.has(name)) ? LIFTS : 0)
      | (notes.hovers?.some((needs) => hasAll(own, needs)) === true ? HOVERS : 0),
    telling: tellingIn(own),
    generated,
    sums: sums.length === 0 ? undefined : Object.assign({}, ...sums) as Record<string, string>,
    images: images.length === 0 ? undefined : images,
  };
}

function marksOfRule(rule: StyleHint): number {
  return (rule.touch === undefined ? 0 : TOUCHES)
    | (movesBeside && (rule.moves !== undefined || rule.plays !== undefined) ? MOVES | WORKED_OUT : 0)
    | (rule.zIndex === true ? HAS_LEVEL : 0)
    | (rule.zIndex === true || rule.fixed === true || rule.sticky === true ? HANGS : 0)
    | ((clipsBySize && rule.clip !== undefined) || (fullCorners && rule.corners !== undefined) || rule.container !== undefined ? GOES_BY_SIZE : 0);
}

function tellingIn(own: ReadonlySet<string>): Telling | null {
  const names = telling.size === 0 ? [] : [...own].filter((name) => telling.has(name));
  return names.length === 0 ? null : { names: new Set(names), key: names.join(' ') };
}

/** Rules that weigh more behind the others. */
function byWeight<Rule extends Weighed>(rules: readonly Rule[]): Rule[] {
  return [...rules].sort((one, other) => weightOf(one) - weightOf(other));
}

/** What each `@media` query said that some rule asked. */
const medias = new Map<string, boolean>();

/** Whether a rule's `@media` query currently holds on this host. */
function matchesMedia(query: string): boolean {
  let holds = medias.get(query);
  if (holds === undefined) {
    holds = askMedia(query);
    medias.set(query, holds);
  }
  return holds;
}

function askMedia(query: string): boolean {
  const match = (globalThis as { readonly matchMedia?: (query: string) => { readonly matches: boolean } }).matchMedia;
  return match !== undefined && match(query).matches;
}

/**
 * The window may have another size, or the phone may have turned dark. If a query says something else than it did, nothing
 * counts any more that was worked out by it.
 */
export function mediaMayDiffer(): void {
  for (const [query, held] of medias) {
    if (askMedia(query) !== held) {
      medias.clear();
      forgetContexts();
      return;
    }
  }
}

/** What some rules say together: the same object for the same answer. */
function together(rules: readonly StyleHint[]): Hints {
  const hints = joined(rules);
  const important = rules.some((rule) => rule.important === true) ? joined(rules.filter((rule) => rule.important === true)) : undefined;
  const written = important === undefined ? JSON.stringify(hints) : `${JSON.stringify(hints)} ${JSON.stringify(important)}`;
  const same = differentHints.get(written);
  if (same !== undefined) {
    return same;
  }
  differentHints.set(written, hints);
  if (important !== undefined) {
    importantIn.set(hints, important);
  }
  return hints;
}

function joined(rules: readonly StyleHint[]): Hints {
  const hints: { -readonly [Key in keyof Hints]: Hints[Key] } = {};
  for (const { classes: _classes, under: _under, media: _media, important: _important, ...said } of rules) {
    const { placed, parts, restRoom } = hints;
    Object.assign(hints, said);
    // Each rule may say one side alone, or one size.
    if (placed !== undefined && said.placed !== undefined) {
      hints.placed = { ...placed, ...said.placed };
    }
    if (parts !== undefined && said.parts !== undefined) {
      hints.parts = { ...parts, ...said.parts };
    }
    if (restRoom !== undefined && said.restRoom !== undefined) {
      hints.restRoom = { ...restRoom, ...said.restRoom };
    }
  }
  if (isPhone() && !hasFixed) {
    // Only the desktop's `sticky.ts` asks, and `fixed.ts`. Other than for that, a box need not be laid out again as it fades.
    delete (hints as { layer?: boolean }).layer;
  }
  return hints;
}

/** What the rules say of the drawings (`elements/svg/drawing-styles.ts`). */
export function drawnRules(): readonly DrawnNote[] {
  return notes.drawn ?? NO_DRAWN;
}

const NO_DRAWN: readonly DrawnNote[] = [];

/** What the page itself says of words, for those in a drawing. */
export function wordsOfPage(): Readonly<Record<string, string>> {
  return notes.pageWords ?? {};
}

/** The frames of the `@keyframes` of a name, for a shape in a drawing. */
export function drawnSteps(name: string): readonly DrawnStep[] | undefined {
  return notes.drawnSteps?.[name];
}

// ---- Where an element stands ----------------------------------------------------------------------

/**
 * What an element stands in, as far as some rule goes by that: the classes around it that a rule asks for, and the
 * variables that are set there. **All that stand alike have the same one, and with it each answer that was worked out for
 * one of them.**
 *
 * An element that says nothing to those in it has them stand in what it stands in itself. So there are few of these: one
 * for the page, and one for each kind of box with such a class or with a variable in its `style`.
 *
 * A node keeps the one for what is in it (`inside`) until something may have changed that (`insideMayDiffer`).
 */
class StyleContext {
  /** What the rules say of an element that stands here, by its classes. */
  readonly hints: Map<string, Hints>;
  /** The color they give it, as they say it. Null for none. */
  private readonly colors: Map<string, string | null>;
  /** What stands in here and says something itself, by what that is. */
  private readonly within = new Map<string, StyleContext>();
  /** What a text comes to with the variables of here in it, since `valuesSince`. */
  private readonly values = new Map<string, string | undefined>();
  private valuesSince = valuesVersion;
  /** The rules that set variables on the element this is the inside of. */
  private scope: readonly ScopedVars[] | undefined;
  /** What its rules say of the letters in it. Null until somebody asks. */
  private saidOfLetters: string | undefined | null = null;
  /** What that comes to, as it was found at `lettersSince`. */
  private foundLetters: string | undefined;
  private lettersSince = -1;

  constructor(
    /** What that element stands in itself. Null for the page. */
    private readonly around: StyleContext | null,
    /** Its classes that some rule asks for. */
    private readonly names: ReadonlySet<string> | null,
    /** The variables in its own `style`. */
    readonly variables: ReadonlyMap<string, string> | undefined,
  ) {
    // No rule goes by a variable.
    const isOther = around === null || names !== null;
    this.hints = isOther ? new Map() : around.hints;
    this.colors = isOther ? new Map() : around.colors;
  }

  /** What is in an element that stands here, and has these classes and these variables. */
  inside(said: Telling | null, variables: ReadonlyMap<string, string> | undefined): StyleContext {
    if (said === null && variables === undefined) {
      return this;
    }
    const names = said === null ? '' : said.key;
    const key = variables === undefined ? names : `${names};${[...variables].join(';')}`;
    let found = this.within.get(key);
    if (found === undefined) {
      found = new StyleContext(this, said === null ? null : said.names, variables);
      // A variable may have another value in each frame.
      if (this.within.size >= MOST_KEPT) {
        this.within.clear();
      }
      this.within.set(key, found);
    }
    return found;
  }

  /** What the rules say of how an element with these classes is built here: the same object each time. */
  hintsFor(classes: string): Hints {
    let hints = this.hints.get(classes);
    if (hints === undefined) {
      const said = saidOf(classes);
      hints = said.byPlace === undefined ? said.hints : together(said.byPlace.filter((rule) => this.counts(rule)));
      this.hints.set(classes, hints);
    }
    return hints;
  }

  /** The color of the rule that counts the most for these classes here, as it is written. */
  colorFor(classes: string): string | null {
    let color = this.colors.get(classes);
    if (color === undefined) {
      color = byWeight(colorRules.for(new Set(classes.split(/\s+/)))).findLast((rule) => this.counts(rule))?.color ?? null;
      this.colors.set(classes, color);
    }
    return color;
  }

  /** Whether a rule for some element counts for one that stands here, as the window is now. */
  counts({ media, under }: Pick<StyleHint, 'under' | 'media'>): boolean {
    return (media === undefined || matchesMedia(media)) && (under === undefined || this.isIn(under));
  }

  /** Whether this is in elements with these classes, the last of them the nearest. */
  private isIn(under: readonly (readonly string[])[]): boolean {
    let left = under.length;
    for (let at: StyleContext | null = this; at !== null && left > 0; at = at.around) {
      if (at.names !== null && hasAll(at.names, under[left - 1]!)) {
        left -= 1;
      }
    }
    // The outermost may be the page itself, as in `:root[data-theme="dark"] .logo`. Its classes are not on a node.
    return left === 0 || (left === 1 && hasAll(pageClasses, under[0]!));
  }

  /** `text` with the value of each variable in it, as they are here (`valueAt`). */
  valueOf(text: string): string | undefined {
    if (!text.includes('var(')) {
      return text;
    }
    if (this.valuesSince !== valuesVersion) {
      this.valuesSince = valuesVersion;
      this.values.clear();
    }
    let value = this.values.get(text);
    if (value === undefined && !this.values.has(text)) {
      value = this.workedOut(text, 0);
      if (this.values.size >= MOST_KEPT) {
        this.values.clear();
      }
      this.values.set(text, value);
    }
    return value;
  }

  private workedOut(text: string, depth: number): string | undefined {
    let written = '';
    let done = 0;
    for (const { index: at } of text.matchAll(VARIABLE)) {
      if (at < done) {
        // In what another says to take instead.
        continue;
      }
      written += text.slice(done, at);
      done = endOf(text, at + 3);
      const [, name, instead] = /^\s*(--[\w-]+)\s*(?:,(.*))?$/s.exec(text.slice(at + 4, done - 1)) ?? [];
      if (name === undefined || depth > MOST_WITHIN) {
        return undefined;
      }
      const found = this.variable(name);
      const value = (found && found.at.workedOut(found.value.trim(), depth + 1)) ?? (instead && this.workedOut(instead.trim(), depth + 1));
      if (value === undefined) {
        return undefined;
      }
      written += value;
    }
    return done === 0 ? text : written + text.slice(done);
  }

  /**
   * What a variable is set to here, and where that is: by the `style` of the nearest element around or by a rule for that,
   * and else what `:root` says, for the active page classes and `@media` state. As in a browser, the variables in the value
   * are those of the place it is set at.
   */
  private variable(name: string): { readonly value: string; readonly at: StyleContext } | undefined {
    for (let at: StyleContext | null = this; at !== null; at = at.around) {
      const value = at.variables?.get(name) ?? at.scopeRules().findLast((rule) => name in rule.vars)?.vars[name];
      if (value !== undefined && !PASSES_ON.test(value)) {
        // With `initial` it has none, whatever is set further out.
        return value === 'initial' ? undefined : { value, at };
      }
    }
    const value = pageVariables.get(name) ?? pageVariable(name);
    return value === undefined || value === 'initial' || PASSES_ON.test(value) ? undefined : { value, at: pageContext() };
  }

  /** The rules that give the element this is in a variable: `[data-theme="kiosk"] { --title-letters: uppercase }`. */
  private scopeRules(): readonly ScopedVars[] {
    const { around, names } = this;
    return this.scope ??= around === null || names === null || scopeRules.isEmpty
      ? NO_SCOPE
      : byWeight(scopeRules.for(names)).filter((rule) => around.counts(rule));
  }

  /** The nearest `text-transform` around what is here. */
  get letters(): string | undefined {
    if (this.lettersSince !== valuesVersion) {
      const said = this.lettersSaid();
      const own = said === undefined ? undefined : this.valueOf(said);
      this.foundLetters = own === undefined || own === 'inherit' ? this.around?.letters : own;
      this.lettersSince = valuesVersion;
    }
    return this.foundLetters;
  }

  private lettersSaid(): string | undefined {
    if (this.saidOfLetters === null) {
      const { around, names } = this;
      this.saidOfLetters = around === null || names === null
        ? undefined
        : byWeight(hintRules.for(names)).findLast((rule) => rule.letters !== undefined && around.counts(rule))?.letters;
    }
    return this.saidOfLetters;
  }
}

/** No more of what may differ from frame to frame is kept than this. */
const MOST_KEPT = 200;

const NO_SCOPE: readonly ScopedVars[] = [];

/** The place of what stands in nothing, and of what `:root` sets. */
let page: StyleContext | undefined;

function pageContext(): StyleContext {
  return page ??= new StyleContext(null, null, undefined);
}

/** Goes up when something may stand in another context than it did, so that what each node keeps counts no more. */
let contextsVersion = 0;

/** The same for the variables of the page. */
let valuesVersion = 0;

/** The page itself is another as far as the rules go: none of the answers counts any more. */
function forgetContexts(): void {
  page = undefined;
  contextsVersion += 1;
  scopeOfPage = undefined;
}

/** What those in `node` stand in. */
function insideOf(node: PlacedNode): StyleContext {
  if (node.insideSince === contextsVersion) {
    return node.inside!;
  }
  const found = findInside(node);
  node.inside = found;
  node.insideSince = contextsVersion;
  return found;
}

function findInside(node: PlacedNode): StyleContext {
  const { shownClasses, parentNode } = node;
  const around = parentNode === null ? pageContext() : insideOf(parentNode);
  return around.inside(telling.size === 0 || shownClasses === '' ? null : saidOf(shownClasses).telling, node.ownVariables?.());
}

/**
 * `node` has other classes, another `style`, or stands in something else. If those in it stand in another context by that, no node
 * may go by the one it keeps.
 *
 * One look is enough: a node that keeps one that counts was asked, and so was all that it stands in. So a node that was not
 * asked has nobody in it who was.
 */
export function insideMayDiffer(node: PlacedNode): void {
  if (node.insideSince === contextsVersion && findInside(node) !== node.inside) {
    contextsVersion += 1;
  }
}

/** What `node` itself stands in. */
function contextOf({ parentNode }: PlacedNode): StyleContext {
  return parentNode === null ? pageContext() : insideOf(parentNode);
}

/** Whether a rule that is for an element with the classes of `node` counts where that stands, and as the window is now. */
export function countsAt(rule: Pick<StyleHint, 'under' | 'media'>, node: PlacedNode): boolean {
  return contextOf(node).counts(rule);
}

/** The CSS `color` declared for `node` by the highest-priority matching rule (`!important`, specificity, order). */
export function colorOf(node: PlacedNode): string | undefined {
  if (colorRules.isEmpty || node.allClasses === '') {
    return undefined;
  }
  const color = contextOf(node).colorFor(node.allClasses);
  return color === null ? undefined : insideOf(node).valueOf(color);
}

/** An element's own `style`, with its color in the variable that `currentColor` is here (`src/css/css-companions.ts`). */
export function withColorVariable(style: string): string {
  if (notes.followsColor !== true || !style.includes('olor')) {
    return style;
  }
  const followed = style.replace(/\bcurrentcolor\b/gi, `var(${COLOR_VARIABLE}, black)`);
  const color = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(followed)?.[1]?.trim();
  return color === undefined || /^(?:inherit|initial|unset|var\(--aw-color, black\))$/.test(color)
    ? followed
    : `${COLOR_VARIABLE}: ${color.replace(/\s*!important$/, '')}; ${followed}`;
}

/** An element's own `style`, with `max-height: none` in the words Lynx has for it, as the build writes it in the CSS. */
export function withLimitsLifted(style: string): string {
  return style.includes('max-') ? style.replace(/\b(max-(?:width|height)\s*:\s*)none\b/gi, `$1${NO_LIMIT}`) : style;
}

/** An element's own `style`, with `field-sizing: content` as the build writes it in the CSS (`growWithText`, `src/css/css-declarations.ts`). */
export function withGrowingField(style: string): string {
  return /\bfield-sizing\s*:\s*content\b/i.test(style) ? `height: auto; ${style.replace(/\bfield-sizing\s*:[^;]*;?/gi, '')}` : style;
}

/** The page's own `color` (`body` / `:root`), as a fallback when no closer ancestor sets one. */
export function pageColor(): string | undefined {
  const classes = ['aw-page', ...pageClasses].join(' ');
  return colorOf({ allClasses: classes, shownClasses: classes, parentNode: null });
}

/**
 * `text` with the value of each variable in it at `node`: `var(--ink)`, or `calc(var(--i) * 80ms)`. Undefined where one has
 * none, nor says what to take instead.
 *
 * As in a browser, the value stands there as it is written: with `--a: 1px + 2px`, `calc(2 * var(--a))` is 4px.
 */
export function valueAt(text: string, node: PlacedNode): string | undefined {
  return insideOf(node).valueOf(text);
}

/** Where one begins, and not `avatar(`. */
const VARIABLE = /(?<![\w-])var\(/g;

/** So many variables may stand in each other. One that stands in itself has no value. */
const MOST_WITHIN = 20;

/** What leaves a variable as it is around the element. */
const PASSES_ON = /^(?:inherit|unset|revert(?:-layer)?)$/;

/** The rules for elements that set variables and fit the page too, as its classes are now. */
let scopeOfPage: readonly ScopedVars[] | undefined;

/**
 * What the rules for the page itself say of a variable. `[data-theme="dark"]` alone may be one too, and is noted with the
 * rules for elements. The one that names more counts, and of two that name as much the later one.
 */
function pageVariable(name: string): string | undefined {
  scopeOfPage ??= byWeight(scopeRules.for(pageClasses)).filter((rule) => pageContext().counts(rule));
  const rule = scopeOfPage.findLast((one) => name in one.vars);
  // Each has `:root` before its classes, which weighs as much as one.
  let found = rule === undefined ? undefined : { value: rule.vars[name], weight: weightOf(rule), order: (rule.after ?? 0) - 0.5 };
  for (const { entry, weight, order } of pageRules.get(name) ?? NO_PAGE_RULES) {
    if ((found === undefined || weight > found.weight || (weight === found.weight && order > found.order))
      && entry.classes.every((one) => pageClasses.has(one)) && (entry.media === undefined || matchesMedia(entry.media))) {
      found = { value: entry.value, weight, order };
    }
  }
  return found?.value;
}

/** A rule for the page itself that sets a variable, with what it weighs and its place among all of them. */
interface PageRule {
  readonly entry: NonNullable<StyleNotes['vars']>[number];
  readonly weight: number;
  readonly order: number;
}

const NO_PAGE_RULES: readonly PageRule[] = [];

/** Those rules by the variable they set. A theme has a hundred, and each color of each text asks for one variable. */
let pageRules: ReadonlyMap<string, readonly PageRule[]> = new Map();

function pageRulesByName(): ReadonlyMap<string, readonly PageRule[]> {
  const byName = new Map<string, PageRule[]>();
  notes.vars?.forEach((entry, order) => {
    const rule = { entry, weight: weightOf({ ...entry, classes: ['root', ...entry.classes] }), order };
    const others = byName.get(entry.name);
    if (others === undefined) {
      byName.set(entry.name, [rule]);
    } else {
      others.push(rule);
    }
  });
  return byName;
}

/** What the CSS says of how an element with these classes is built: the same object each time. */
export function hintsFor(classes: string): Hints {
  return saidOf(classes).hints;
}

/** Whether some rule may move an element with these classes in a way that its own `style` may be beside. */
export function mayHaveMoves(classes: string): boolean {
  return movesBeside && (marksOf(classes) & MOVES) !== 0;
}

/** Whether some style changes the letters of a text, which most apps have none of. */
let changesLetters = false;

export function stylesChangeLetters(): boolean {
  return changesLetters;
}

/** `text` as the nearest `text-transform` around it shows it. `element` is what the text is in. */
export function lettersAsShown(text: string, element: PlacedNode | null): string {
  const letters = text === '' ? undefined : lettersOf(element);
  return letters === undefined ? text : changeLetters(text, letters);
}

/** The nearest `text-transform` around what is in `element`. */
export function lettersOf(element: PlacedNode | null): string | undefined {
  return changesLetters && element !== null ? insideOf(element).letters : undefined;
}

function changeLetters(text: string, letters: string): string {
  switch (letters) {
    case 'uppercase':
      return text.toUpperCase();
    case 'lowercase':
      return text.toLowerCase();
    case 'capitalize':
      // Whatever is no letter has no capital.
      return text.replace(/(^|[\s([{"'“‘-])([^\s([{"'“‘-])/gu, (_whole, before: string, letter: string) => before + letter.toUpperCase());
    default:
      return text;
  }
}

/** An element of the page, as far as its place among the others goes. */
export interface PlacedNode {
  readonly allClasses: string;
  /** The classes its Lynx element has: `allClasses` is only for HTML. */
  readonly shownClasses: string;
  readonly parentNode: PlacedNode | null;
  /** What its own `style` says of how it is built (`own-hints.ts`). */
  readonly ownHints?: Hints | undefined;
  /** The variables that its own `style` sets, if it sets any. */
  ownVariables?(): ReadonlyMap<string, string> | undefined;
  /** What those in it stand in, as it was found at `insideSince` (`insideOf`). */
  inside?: StyleContext | undefined;
  insideSince?: number;
}

export type { StyleContext };

/** The same for any element: one with a tag that HTML does not have has its classes in `shownClasses` alone. */
export function hintsAt(node: PlacedNode): Hints {
  const { allClasses, shownClasses } = node;
  return allClasses !== '' ? hintsOf(node) : shownClasses === '' ? NO_HINTS : contextOf(node).hintsFor(shownClasses);
}

const NO_HINTS: Hints = {};

/** What the CSS and its own `style` say of how this element is built, where it stands: the same object each time. */
export function hintsOf(node: PlacedNode): Hints {
  const { allClasses, ownHints, parentNode } = node;
  // Asked more than anything else, so it looks here itself before it calls.
  const context = parentNode === null ? pageContext() : parentNode.insideSince === contextsVersion ? parentNode.inside! : insideOf(parentNode);
  const hints = context.hints.get(allClasses) ?? context.hintsFor(allClasses);
  if (ownHints === undefined) {
    return hints;
  }
  const both = withOwn.get(hints) ?? new Map<Hints, Hints>();
  withOwn.set(hints, both);
  let together = both.get(ownHints);
  if (together === undefined) {
    both.set(ownHints, together = { ...hints, ...ownHints, ...importantIn.get(hints) });
  }
  return together;
}

/** What rules say with `!important`, which counts over the element's own `style` too. Undefined for the most, where none does. */
export function importantHintsOf(node: PlacedNode): Hints | undefined {
  return node.allClasses === '' ? undefined : importantIn.get(contextOf(node).hintsFor(node.allClasses));
}

/** The same, by what all of the rules say together. */
const importantIn = new WeakMap<Hints, Hints>();

/** What rules and an element's own `style` say together, by the two. */
const withOwn = new WeakMap<Hints, Map<Hints, Hints>>();

/** Whether an element whose classes were `before` and are `now` may change how those in it are built. */
export function tellsThoseWithin(before: string, now: string): boolean {
  if (telling.size === 0 || before === now) {
    return false;
  }
  const had = before === '' ? null : saidOf(before).telling;
  const has = now === '' ? null : saidOf(now).telling;
  // The same ones may come in another order.
  return had === null || has === null
    ? had !== has
    : had.key !== has.key && (had.names.size !== has.names.size || ![...had.names].every((name) => has.names.has(name)));
}

/** What the CSS puts in an element by itself: the content of its `::before` or its `::after`. */
export function generatedIn(node: PlacedNode, place: GeneratedPlace): NonNullable<GeneratedBox['content']> | undefined {
  if (notes.generated.length === 0) {
    return undefined;
  }
  const { generated } = saidOf(node.allClasses);
  return generated.length === 0 ? undefined : generated.findLast((box) => box.place === place && countsAt(box, node))?.content ?? undefined;
}

/** Whether what is around an element, or the page's size, has a say in that. */
export function generatesByPlace(): boolean {
  return byPlaceGenerated;
}

let byPlaceGenerated = false;

/** Those of `classes` by which an element changes the styles of those in it, in their order. */
export function classesForThoseWithin(classes: string): string {
  if (around.size === 0 || classes === '') {
    return '';
  }
  let found = knownAround.get(classes);
  if (found === undefined) {
    found = classes.split(/\s+/).filter((name) => around.has(name)).join(' ');
    knownAround.set(classes, found);
  }
  return found;
}

/**
 * How far it reaches that an element's classes were `before` and are `now`: whether a rule may have given the element a
 * color or a font of its own by that, or one to what is in it (`inherited.ts`). Undefined where neither may be.
 */
export function reachOfInherited(before: string, now: string): Reach | undefined {
  if (inheritedWithinSet === undefined || before === now) {
    return undefined;
  }
  if (before === '') {
    let own = false;
    const next = now.split(' ');
    for (let i = 0; i < next.length; i++) {
      const name = next[i]!;
      if (inheritedWithinSet.has(name)) return 'all in it';
      if (inheritedOwnSet!.has(name)) own = true;
    }
    return own ? 'itself' : undefined;
  }
  const old = before.split(' ');
  const next = now.split(' ');
  const oldSet = new Set(old);
  const nextSet = new Set(next);
  let own = false;
  for (let i = 0; i < next.length; i++) {
    const name = next[i]!;
    if (!oldSet.has(name)) {
      if (inheritedWithinSet.has(name)) return 'all in it';
      if (inheritedOwnSet!.has(name)) own = true;
    }
  }
  for (let i = 0; i < old.length; i++) {
    const name = old[i]!;
    if (!nextSet.has(name)) {
      if (inheritedWithinSet.has(name)) return 'all in it';
      if (inheritedOwnSet!.has(name)) own = true;
    }
  }
  return own ? 'itself' : undefined;
}

/** The classes of the page itself that count for those in it (`classesForThoseWithin`): `dark` on `<html>`. */
export function pageClassesForThoseWithin(): string {
  return classesForThoseWithin([...pageClasses].join(' '));
}

/** Whether things in the app may lie over each other by different levels (`lynx/layout/piles.ts`). */
export function hasPiles(): boolean {
  return notes.lifts !== undefined;
}

/** Whether some rule may give an element with these classes a background or an edge. Known in an app with levels below 0. */
export function mayPaint(classes: string): boolean {
  return notes.paints !== undefined && classes.split(' ').some((name) => notes.paints!.includes(name));
}

/** Whether the old page lies over the new one, by its classes (`pages/view-transition.ts`). */
export function oldLiesOver(classes: string): boolean {
  const own = classes.split(' ');
  return notes.oldOver?.some((wanted) => wanted.every((name) => own.includes(name))) === true;
}

/** Whether an element with these classes may have a background (`pages/view-transition.ts`). */
export function mayHaveBackground(classes: string): boolean {
  return notes.backs !== undefined && classes.split(' ').some((name) => notes.backs!.includes(name));
}

/** Whether the hints say what boxes have beside their width. */
export function notesSides(): boolean {
  return notes.sides === true;
}

/** Whether the app has boxes in which a size of so many percent is a part of what is seen of them (`layout/rooms.ts`). */
export function hasRooms(): boolean {
  return notes.rooms === true;
}

/** Each edge of the safe area that a style wants to be some pixels at least. */
export function leastInsets(): readonly LeastInset[] {
  return notes.insets ?? [];
}

/** What some `@container` asks (`layout/containers.ts`). */
export function askedContainers(): NonNullable<StyleNotes['containers']> {
  return notes.containers ?? NO_CONTAINERS;
}

const NO_CONTAINERS: NonNullable<StyleNotes['containers']> = [];

/** Whether some rule may ask for rounder corners than its box has room for (`round-corners.ts`). */
export function hasFullCorners(): boolean {
  return fullCorners;
}

let fullCorners = false;

/** Whether some rule clips a box by its size. */
export function hasClips(): boolean {
  return clipsBySize;
}

let clipsBySize = false;

/** The queries that the page has a class for while they hold. */
export function askedMedias(): NonNullable<StyleNotes['medias']> {
  return notes.medias ?? NO_MEDIAS;
}

const NO_MEDIAS: NonNullable<StyleNotes['medias']> = [];

/** The attributes some style selects by, each with the class that stands for it. */
export function selectedAttributes(): StyleNotes['attributes'] {
  return notes.attributes;
}

/** Whether an attribute with this value, or none, is what a note asks for. */
export function attributeFits({ value, by }: StyleNotes['attributes'][number], is: string | null): boolean {
  if (is === null || value === null) {
    return is !== null;
  }
  switch (by) {
    case undefined:
      return is === value;
    case '~=':
      return is.split(/\s+/).includes(value);
    case '|=':
      return is === value || is.startsWith(`${value}-`);
    default:
      // An empty text begins every other one, and still is none to look for.
      return value !== '' && (by === '^=' ? is.startsWith(value) : by === '$=' ? is.endsWith(value) : is.includes(value));
  }
}

export function hasSelectedAttributes(): boolean {
  return attributeNames.size > 0;
}

/** Whether some rule asks for an attribute of this name. */
export function selectsAttribute(name: string): boolean {
  return attributeNames.has(name);
}

/**
 * Whether the page is light or dark with these classes, on a phone that is set to `system`. Undefined where no style
 * says so. A rule that asks for a class wins over one that asks for none, and otherwise the later one. The class of a `@media`
 * is none: it weighs nothing (`src/css/css-media.ts`).
 */
export function schemeOfPage(classes: readonly string[], system: 'dark' | 'light'): 'dark' | 'light' | undefined {
  const matching = notes.schemes.filter((one) => (one.on ?? system) === system && one.classes.every((name) => classes.includes(name)));
  return (matching.findLast((one) => one.classes.some((name) => !name.startsWith('aw-media-'))) ?? matching.at(-1))?.scheme;
}

/** Whether the page's styles may be others once it has another size: it went past a size that a `@media` names, or turned. */
export function stylesDiffer(before: PageSize, now: PageSize): boolean {
  const isPassed = notes.breakpoints.some(({ of, at }) => {
    const [least, most] = [before[of], now[of]].sort((one, other) => one - other) as [number, number];
    return least !== most && at >= least && at <= most;
  });
  return isPassed || (before.width > before.height) !== (now.width > now.height);
}

interface PageSize {
  readonly width: number;
  readonly height: number;
}

/** The places among siblings some style selects by: `first-child`, `nth-child(2)`. */
export function selectedPlaces(): readonly string[] {
  return notes.places;
}

/** Whether one of those is `:empty`, which goes by what is in an element. */
export function selectsEmpty(): boolean {
  return asksForEmpty;
}

let asksForEmpty = false;

/** Whether some rule asks for a field that shows its `placeholder`. */
export function selectsPlaceholder(): boolean {
  return notes.showsPlaceholder === true;
}

/** What some rule asks of what is in an element (`has.ts`). */
export function hasRules(): readonly HasNote[] {
  return notes.has ?? NO_HAS;
}

const NO_HAS: readonly HasNote[] = [];

/** `classes` with those for what an element with them is not: `.tab:not(.active)`. */
export function withStates(classes: string, isPage = false): string {
  if (notes.states === undefined) {
    return classes;
  }
  const known = isPage ? knownStatesOfPage : knownStates;
  let all = known.get(classes);
  if (all === undefined) {
    const own = new Set(classes.split(/\s+/).filter((name) => name !== ''));
    // In their order: one in another, `:not(.a:not(.b))`, is noted before it.
    for (const { className, needs, lacks, isPage: isForPage = false } of notes.states) {
      if (isPage === isForPage && needs.every((name) => own.has(name)) && !lacks.some((names) => names.every((name) => own.has(name)))) {
        own.add(className);
      }
    }
    all = [...own].join(' ');
    known.set(classes, all);
  }
  return all;
}

/** Found once for each different set of classes. */
let knownStates = new Map<string, string>();
let knownStatesOfPage = new Map<string, string>();

/** What an element gives those after it. */
interface ForThoseAfter {
  /** The classes for the next one: `+`. */
  readonly next: string;
  /** The classes for every one: `~`. */
  readonly every: string;
}

const NOTHING_AFTER: ForThoseAfter = { next: '', every: '' };

/** Found once for each different set of classes. */
let knownAfter = new Map<string, ForThoseAfter>();

/** Whether some style selects an element by what stands before it: `input:checked + .chip`. */
export function selectsSiblings(): boolean {
  return notes.siblings !== undefined && notes.siblings.length > 0;
}

/** The classes that an element with these ones gives to those after it (`siblingsAsClasses`, `src/css/css-siblings.ts`). */
export function classesForThoseAfter(classes: string): ForThoseAfter {
  if (!selectsSiblings()) {
    return NOTHING_AFTER;
  }
  let found = knownAfter.get(classes);
  if (found === undefined) {
    const own = new Set(classes.split(' '));
    const fitting = notes.siblings!.filter(({ needs }) => needs.every((name) => own.has(name)));
    const given = (anywhere: boolean) => fitting.filter((one) => one.anywhere === anywhere).map(({ className }) => className).join(' ');
    found = fitting.length === 0 ? NOTHING_AFTER : { next: given(false), every: given(true) };
    knownAfter.set(classes, found);
  }
  return found;
}

/** Whether an element with these classes gives those after it any. */
export function countsForThoseAfter(classes: string): boolean {
  return classesForThoseAfter(classes) !== NOTHING_AFTER;
}

/** Whether an element whose classes were `before` and are `now` gives those after it other ones. */
export function tellsThoseAfter(before: string, now: string): boolean {
  const had = classesForThoseAfter(before);
  const has = classesForThoseAfter(now);
  return had !== has && (had.next !== has.next || had.every !== has.every);
}
