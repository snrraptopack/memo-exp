/**
 * What the page knows of the app's CSS. Lynx applies the CSS itself, and does not say which rules an
 * element has got. A few things have to be known here, though, to make the right element at all: whether it
 * blurs what is behind it, whether a `<span>` is a box, which way a `<ul>` scrolls. The build notes the rules
 * that say so (`src/css/css-notes.ts`), and this finds the ones for an element's classes.
 *
 * For how an element is built, the app's classes around it are compared too: `.system span { text-align: center }`
 * says nothing of a `<span>` elsewhere. For the rest, only its own classes are.
 */
import type { ColorNote, CssNotes, DrawnNote, DrawnStep, GeneratedBox, HasNote, ScopedVars, StyleHint } from '../../src/css/css-notes';
import { PASSED_ON } from '../../src/shared/drawings';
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
  /** Whether any `byPlace` rule checks `@media`. */
  readonly hasMedia: boolean;
  /** Cached hints for a disconnected node (`parentNode === null`) when `!hasMedia`. */
  detachedHints: Hints | undefined;
  detachedPageVersion: number;
  /** Cached combined hints for `byPlace`, keyed by the bitmask (or index list) of matching rules. */
  readonly byMask: Map<number | string, Hints> | undefined;
  /** Whether one of them says which way a finger may scroll: `touch-action`. */
  readonly touches: boolean;
  /** Whether any rule for these classes declares `moves` or `plays`. */
  readonly hasMoves: boolean;
  /** Whether any rule for these classes declares `zIndex`. */
  readonly hasZIndex: boolean;
  /** Whether any rule for these classes declares `clip`. */
  readonly hasClip: boolean;
  /** Whether any rule for these classes declares `corners`. */
  readonly hasCorners: boolean;
  /** Whether any rule for these classes declares `zIndex`, `fixed`, or `sticky`. */
  readonly mayHang: boolean;
  /** The rules for its `::before` and its `::after`, those that weigh more behind the others. */
  readonly generated: readonly GeneratedBox[];
}

const NO_NOTES: StyleNotes = { hints: [], colors: [], vars: [], attributes: [], places: [], generated: [], breakpoints: [], schemes: [] };

let notes = NO_NOTES;
/** The page's active `:root` classes (e.g. `aw-at-0` for `[data-theme="dark"]`), for theme variables. */
let pageClasses: ReadonlySet<string> = new Set();
let pageClassesVersion = 0;

/** The variables that code sets on the page, `document.documentElement.style.setProperty('--x', …)`. */
let pageVariables: ReadonlyMap<string, string> = new Map();

export function setPageVariables(variables: ReadonlyMap<string, string>): void {
  pageVariables = variables;
}

/** Record the page element's active classes so `colorOf` resolves `:root` variables for the current theme. */
export function setPageClasses(classes: readonly string[]): void {
  pageClasses = new Set(classes);
  pageClassesVersion += 1;
}

/**
 * What was found, by the classes as they are written. A page has thousands of elements and few different sets of
 * classes, and each element asks several times as it is made, so the notes are gone through once for each set.
 */
let known = new Map<string, Said>();

/** The classes that some rule asks of an element around the one it is for. */
let telling: ReadonlySet<string> = new Set();

/** Cached telling-class tokens present in each distinct `shownClasses` string, or null when none match. */
let tellingCache = new Map<string, ReadonlySet<string> | null>();

/** The classes by which an element changes the styles of those in it, and which of them each set of classes has. */
let around: ReadonlySet<string> = new Set();
let knownAround = new Map<string, string>();

/** Each different set of hints once, so that two elements built alike have the same object (`Flow.classesChanged`). */
let differentHints = new Map<string, Hints>();

/** Whether some style has something stand in the window: `position: fixed`. */
let hasFixed = false;
/** The classes that may make a layer of an element, in an app where things lie over each other. */
let lifts: ReadonlySet<string> = new Set();
let knownLifts = new Map<string, boolean>();
/** Whether some style has a `touch-action`, which most apps have none of. */
let hasTouchAction = false;

/** Per-flush cache of resolved descendant hints for each visited node (`beginHintsPass` / `endHintsPass`). */
let hintsPassDepth = 0;
const nodeHints = new Map<PlacedNode, { readonly classes: string; readonly hints: Hints }>();
const nodeColors = new Map<PlacedNode, string | undefined>();
let inheritedWithinSet: ReadonlySet<string> | undefined;
let inheritedOwnSet: ReadonlySet<string> | undefined;

/** Start caching `hintsOf(node)` across a flush's `settle()` pass so each node walks ancestors at most once. */
export function beginHintsPass(): void {
  if (hintsPassDepth === 0) {
    nodeHints.clear();
    nodeColors.clear();
  }
  hintsPassDepth += 1;
}

/** Finish the active `hintsOf(node)` flush pass and release node references. */
export function endHintsPass(): void {
  if (hintsPassDepth > 0) {
    hintsPassDepth -= 1;
    if (hintsPassDepth === 0) {
      nodeHints.clear();
      nodeColors.clear();
    }
  }
}

/** Clear cached per-node hints when an ancestor's telling classes change mid-pass. */
export function invalidateHintsPass(): void {
  if (nodeHints.size > 0) {
    nodeHints.clear();
  }
  if (nodeColors.size > 0) {
    nodeColors.clear();
  }
}

/** Read or populate the per-flush inherited color cache (active only during a flush pass). */
export function cachedInheritedColor(node: PlacedNode, compute: () => string | undefined): string | undefined {
  if (hintsPassDepth === 0) {
    return compute();
  }
  if (nodeColors.has(node)) {
    return nodeColors.get(node);
  }
  const color = compute();
  nodeColors.set(node, color);
  return color;
}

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
  knownHovers = new Map();
  clipsBySize = notes.hints.some(({ clip }) => clip !== undefined);
  // Only the desktop draws them badly.
  fullCorners = notes.hints.some(({ corners }) => corners !== undefined) && !isPhone();
  knownStatesOfPage = new Map();
  tellingCache = new Map();
  around = new Set(notes.around);
  knownAround = new Map();
  differentHints = new Map();
  nodeHints.clear();
  nodeColors.clear();
  inheritedWithinSet = notes.inherited === undefined ? undefined : new Set(notes.inherited.within);
  inheritedOwnSet = notes.inherited === undefined ? undefined : new Set(notes.inherited.own);
  hintRules = new RulesByClass(notes.hints);
  colorRules = new RulesByClass(notes.colors ?? []);
  changesLetters = notes.hints.some(({ letters }) => letters !== undefined && letters !== 'none');
  hasFixed = notes.hints.some(({ fixed }) => fixed === true);
  hasTouchAction = notes.hints.some(({ touch }) => touch !== undefined);
  lifts = new Set(notes.lifts);
  knownLifts = new Map();
  scopeRules = new RulesByClass(notes.scopedVars ?? []);
  knownScopes = new Map();
  pageRules = pageRulesByName();
  knownColors = new Map();
  attributeNames = new Set(notes.attributes.map(({ name }) => name));
  telling = new Set([
    ...[...notes.hints, ...(notes.colors ?? []), ...(notes.drawn ?? []), ...(notes.scopedVars ?? []), ...notes.generated].flatMap(({ under = [] }) => under.flat()),
    // What sets a variable tells all that is in it.
    ...(notes.scopedVars ?? []).flatMap(({ classes }) => classes),
    // As does what gives a drawing further in its `fill`.
    ...(notes.drawn ?? []).flatMap(({ classes, said }) => (Object.keys(said).some((name) => PASSED_ON.has(name)) ? classes : [])),
    // And so does what changes the letters of a text.
    ...notes.hints.flatMap(({ classes, letters }) => (letters === undefined ? [] : classes)),
  ]);
  sumRules = new RulesByClass(notes.sums ?? []);
  knownSums = new Map();
  imageRules = new RulesByClass((notes.images ?? []).filter(({ classes }) => classes.length > 0));
  pageImages = (notes.images ?? []).filter(({ classes }) => classes.length === 0);
  knownImages = new Map();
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

/** Telling classes present in `classes`, or null when `classes` has none (avoids splitting per ancestor walk). */
function tellingOf(classes: string): ReadonlySet<string> | null {
  if (telling.size === 0 || classes === '') {
    return null;
  }
  let cached = tellingCache.get(classes);
  if (cached === undefined) {
    let found: Set<string> | null = null;
    for (const name of classes.split(' ')) {
      if (telling.has(name)) {
        found ??= new Set();
        found.add(name);
      }
    }
    cached = found;
    tellingCache.set(classes, cached);
  }
  return cached;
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
let knownSums = new Map<string, Readonly<Record<string, string>> | undefined>();
/** Whether some rule takes a move from an element's own `style`. */
let movesBeside = false;

/** The sums to work out for an element with these classes, by the variable each goes in. */
export function sumsFor(classes: string): Readonly<Record<string, string>> | undefined {
  if (sumRules.isEmpty || classes === '') {
    return undefined;
  }
  if (!knownSums.has(classes)) {
    const found = sumRules.for(new Set(classes.split(/\s+/))).map(({ sums }) => sums);
    knownSums.set(classes, found.length === 0 ? undefined : Object.assign({}, ...found) as Record<string, string>);
  }
  return knownSums.get(classes);
}

let imageRules = new RulesByClass<NonNullable<StyleNotes['images']>[number]>([]);
let pageImages: NonNullable<StyleNotes['images']> = [];
let knownImages = new Map<string, NonNullable<StyleNotes['images']> | undefined>();

/** The pictures to write for an element with these classes, or for the page itself (`gradients.ts`). */
export function imagesFor(classes: string): StyleNotes['images'] {
  if (classes === '') {
    return pageImages;
  }
  if (imageRules.isEmpty) {
    return undefined;
  }
  if (!knownImages.has(classes)) {
    const found = imageRules.for(new Set(classes.split(/\s+/)));
    knownImages.set(classes, found.length === 0 ? undefined : found);
  }
  return knownImages.get(classes);
}

export function stylesMove(): boolean {
  return movesBeside;
}

/** The variables that something the page works out depends on (`live-styles.ts`). */
export function movingVariables(): readonly string[] {
  return notes.moving ?? [];
}

/** The rules that set variables on an element, by its classes: this is asked of everything around a text or an icon. */
let knownScopes = new Map<string, ScopedVars[]>();

/** The rules that give an element a color, by its classes. */
let knownColors = new Map<string, ColorNote[]>();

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
  const rules = hintRules.for(own).sort((one, other) => weightOf(one) - weightOf(other));
  const hasCondition = rules.some(({ under, media }) => under !== undefined || media !== undefined);
  const unconditional = hasCondition ? rules.filter(({ under, media }) => under === undefined && media === undefined) : rules;
  let touches = false;
  let hasMoves = false;
  let hasZIndex = false;
  let hasClip = false;
  let hasCorners = false;
  let mayHang = false;
  let hasMedia = false;
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]!;
    if (rule.media !== undefined) hasMedia = true;
    if (rule.touch !== undefined) touches = true;
    if (rule.moves !== undefined || rule.plays !== undefined) hasMoves = true;
    if (rule.zIndex === true) {
      hasZIndex = true;
      mayHang = true;
    }
    if (rule.fixed === true || rule.sticky === true) mayHang = true;
    if (rule.clip !== undefined) hasClip = true;
    if (rule.corners !== undefined) hasCorners = true;
  }
  return {
    hints: together(unconditional),
    byPlace: hasCondition ? rules : undefined,
    hasMedia,
    detachedHints: undefined,
    detachedPageVersion: -1,
    byMask: hasCondition ? new Map() : undefined,
    touches,
    hasMoves,
    hasZIndex,
    hasClip,
    hasCorners,
    mayHang,
    generated: boxRules.for(own).sort((one, other) => weightOf(one) - weightOf(other)),
  };
}

/** Whether a rule's `@media` query currently holds on this host. */
function matchesMedia(query: string): boolean {
  const match = (globalThis as { readonly matchMedia?: (query: string) => { readonly matches: boolean } }).matchMedia;
  return match !== undefined && match(query).matches;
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

/** The frames of the `@keyframes` of a name, for a shape in a drawing. */
export function drawnSteps(name: string): readonly DrawnStep[] | undefined {
  return notes.drawnSteps?.[name];
}

/** Whether a rule that is for an element with the classes of `node` counts where that stands, and as the window is now. */
export function countsAt({ media, under }: Pick<StyleHint, 'under' | 'media'>, node: PlacedNode): boolean {
  return (media === undefined || matchesMedia(media)) && (under === undefined || standsIn(node, under));
}

/** The CSS `color` declared for `node` by the highest-priority matching rule (`!important`, specificity, order). */
export function colorOf(node: PlacedNode): string | undefined {
  if ((notes.colors?.length ?? 0) === 0 || node.allClasses === '') {
    return undefined;
  }
  let rules = knownColors.get(node.allClasses);
  if (rules === undefined) {
    rules = colorRules.for(new Set(node.allClasses.split(/\s+/)));
    knownColors.set(node.allClasses, rules);
  }
  let best: ColorNote | undefined;
  let bestScore = -1;
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]!;
    if (countsAt(rule, node)) {
      const score = weightOf(rule);
      if (score >= bestScore) {
        bestScore = score;
        best = rule;
      }
    }
  }
  return best === undefined ? undefined : valueAt(best.color, node);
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
export function valueAt(text: string, node: PlacedNode, depth = 0): string | undefined {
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
    const found = variableAt(name, node);
    const value = (found && valueAt(found.value.trim(), found.node, depth + 1)) ?? (instead && valueAt(instead.trim(), node, depth + 1));
    if (value === undefined) {
      return undefined;
    }
    written += value;
  }
  return done === 0 ? text : written + text.slice(done);
}

/** Where one begins, and not `avatar(`. */
const VARIABLE = /(?<![\w-])var\(/g;

/** So many variables may stand in each other. One that stands in itself has no value. */
const MOST_WITHIN = 20;

/** The page as the place of what `:root` sets. */
const PAGE: PlacedNode = { allClasses: '', shownClasses: '', parentNode: null };

/**
 * What a variable is set to at `node`, and where: by the `style` of the nearest element around it or by a rule for that,
 * and else what `:root` says, for the active page classes and `@media` state. As in a browser, the variables in the value
 * are those of the place it is set at.
 */
function variableAt(name: string, node: PlacedNode): { readonly value: string; readonly node: PlacedNode } | undefined {
  for (let around: PlacedNode | null = node; around !== null; around = around.parentNode) {
    const value = around.ownVariable?.(name) ?? scopedRule(name, around)?.vars[name];
    if (value !== undefined && !PASSES_ON.test(value)) {
      // With `initial` it has none, whatever is set further out.
      return value === 'initial' ? undefined : { value, node: around };
    }
  }
  const value = pageVariables.get(name) ?? pageVariable(name);
  return value === undefined || value === 'initial' || PASSES_ON.test(value) ? undefined : { value, node: PAGE };
}

/** What leaves a variable as it is around the element. */
const PASSES_ON = /^(?:inherit|unset|revert(?:-layer)?)$/;

/**
 * What the rules for the page itself say of a variable. `[data-theme="dark"]` alone may be one too, and is noted with the
 * rules for elements. The one that names more counts, and of two that name as much the later one.
 */
function pageVariable(name: string): string | undefined {
  const rule = scopedRule(name, { allClasses: '', shownClasses: [...pageClasses].join(' '), parentNode: null });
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

/** The rule that gives `node` a variable: `[data-theme="kiosk"] { --title-letters: uppercase }`. */
function scopedRule(name: string, node: PlacedNode): ScopedVars | undefined {
  if (scopeRules.isEmpty || node.shownClasses === '') {
    return undefined;
  }
  let rules = knownScopes.get(node.shownClasses);
  if (rules === undefined) {
    rules = scopeRules.for(new Set(node.shownClasses.split(/\s+/))).sort((one, other) => weightOf(one) - weightOf(other));
    knownScopes.set(node.shownClasses, rules);
  }
  return rules.findLast((rule) => name in rule.vars && countsAt(rule, node));
}

/** What the CSS says of how an element with these classes is built: the same object each time. */
export function hintsFor(classes: string): Hints {
  return saidOf(classes).hints;
}

/** Whether some rule for these classes has a `touch-action`, wherever the element stands. */
export function stylesTouch(classes: string): boolean {
  return hasTouchAction && classes !== '' && saidOf(classes).touches;
}

/** Class-only pre-filters: O(1) cached checks that skip `hintsAt` ancestor walks for unrelated elements. */
export function mayHaveMoves(classes: string): boolean {
  return movesBeside && classes !== '' && saidOf(classes).hasMoves;
}

export function mayHaveZIndex(classes: string): boolean {
  return classes !== '' && saidOf(classes).hasZIndex;
}

export function mayNeedSizeStyle(classes: string): boolean {
  if (classes === '') return false;
  const said = saidOf(classes);
  return (clipsBySize && said.hasClip) || (fullCorners && said.hasCorners);
}

export function mayHangElsewhere(classes: string): boolean {
  return classes !== '' && saidOf(classes).mayHang;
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
  if (!changesLetters) {
    return undefined;
  }
  for (let around = element; around !== null; around = around.parentNode) {
    const said = hintsAt(around).letters;
    const letters = said === undefined ? undefined : valueAt(said, around);
    if (letters !== undefined && letters !== 'inherit') {
      return letters;
    }
  }
  return undefined;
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
  /** The value of a variable its own `style` sets. */
  ownVariable?(name: string): string | undefined;
}

/** The same for any element: one with a tag that HTML does not have has its classes in `shownClasses` alone. */
export function hintsAt(node: PlacedNode): Hints {
  const { allClasses, shownClasses, parentNode } = node;
  return allClasses !== '' ? hintsOf(node) : shownClasses === '' ? NO_HINTS : hintsOf({ allClasses: shownClasses, shownClasses, parentNode });
}

const NO_HINTS: Hints = {};

/** What the CSS and its own `style` say of how this element is built, where it stands: the same object each time. */
export function hintsOf(node: PlacedNode): Hints {
  const hints = hintsByRules(node);
  const { ownHints } = node;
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
  return node.allClasses === '' ? undefined : importantIn.get(hintsByRules(node));
}

/** The same, by what all of the rules say together. */
const importantIn = new WeakMap<Hints, Hints>();

/** What rules and an element's own `style` say together, by the two. */
const withOwn = new WeakMap<Hints, Map<Hints, Hints>>();

function hintsByRules(node: PlacedNode): Hints {
  const said = saidOf(node.allClasses);
  const { hints, byPlace, byMask } = said;
  if (byPlace === undefined) {
    return hints;
  }
  // A disconnected node has no ancestors: when no rule checks `@media`, its hints depend only on `pageClasses`.
  if (node.parentNode === null && !said.hasMedia) {
    if (said.detachedPageVersion === pageClassesVersion && said.detachedHints !== undefined) {
      return said.detachedHints;
    }
    const resolved = resolveByPlace(node, byPlace, byMask!, NO_ANCESTORS);
    said.detachedHints = resolved;
    said.detachedPageVersion = pageClassesVersion;
    return resolved;
  }
  if (hintsPassDepth > 0) {
    const cached = nodeHints.get(node);
    if (cached !== undefined && cached.classes === node.allClasses) {
      return cached.hints;
    }
  }
  // Collect non-null ancestor telling-class sets once instead of walking the ancestor chain per `byPlace` rule.
  let ancestors: ReadonlySet<string>[] | null = null;
  for (let around = node.parentNode; around !== null; around = around.parentNode) {
    let own = tellingCache.get(around.shownClasses);
    if (own === undefined) {
      own = tellingOf(around.shownClasses);
    }
    if (own !== null) {
      if (ancestors === null) ancestors = [own];
      else ancestors.push(own);
    }
  }
  const resolved = resolveByPlace(node, byPlace, byMask!, ancestors ?? NO_ANCESTORS);
  if (hintsPassDepth > 0) {
    nodeHints.set(node, { classes: node.allClasses, hints: resolved });
  }
  return resolved;
}

const NO_ANCESTORS: readonly ReadonlySet<string>[] = [];

function resolveByPlace(
  _node: PlacedNode,
  byPlace: readonly StyleHint[],
  byMask: Map<number | string, Hints>,
  ancestors: readonly ReadonlySet<string>[],
): Hints {
  if (byPlace.length <= 30) {
    let mask = 0;
    for (let i = 0; i < byPlace.length; i++) {
      const { under, media } = byPlace[i]!;
      if ((media === undefined || matchesMedia(media)) && (under === undefined || standsInAncestors(ancestors, under))) {
        mask |= 1 << i;
      }
    }
    const existing = byMask.get(mask);
    if (existing !== undefined) {
      return existing;
    }
    const matched: StyleHint[] = [];
    for (let i = 0; i < byPlace.length; i++) {
      if ((mask & (1 << i)) !== 0) {
        matched.push(byPlace[i]!);
      }
    }
    const resolved = together(matched);
    byMask.set(mask, resolved);
    return resolved;
  }
  const matched: StyleHint[] = [];
  let key = '';
  for (let i = 0; i < byPlace.length; i++) {
    const rule = byPlace[i]!;
    if ((rule.media === undefined || matchesMedia(rule.media)) && (rule.under === undefined || standsInAncestors(ancestors, rule.under))) {
      matched.push(rule);
      key += `${i},`;
    }
  }
  const existing = byMask.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const resolved = together(matched);
  byMask.set(key, resolved);
  return resolved;
}

/** Match `under` against pre-collected ancestor telling-class sets (nearest first). */
function standsInAncestors(ancestors: readonly ReadonlySet<string>[], under: readonly (readonly string[])[]): boolean {
  let left = under.length;
  for (let a = 0; a < ancestors.length && left > 0; a++) {
    const own = ancestors[a]!;
    const needed = under[left - 1]!;
    let matches = true;
    for (let i = 0; i < needed.length; i++) {
      if (!own.has(needed[i]!)) {
        matches = false;
        break;
      }
    }
    if (matches) {
      left -= 1;
    }
  }
  return left === 0 || (left === 1 && under[0]!.every((name) => pageClasses.has(name)));
}

/** Whether `node` stands in elements with these classes, the last of them the nearest. */
function standsIn(node: PlacedNode, under: readonly (readonly string[])[]): boolean {
  let left = under.length;
  for (let around = node.parentNode; around !== null && left > 0; around = around.parentNode) {
    // Known already, but for the first of its kind: this goes up the whole page for every rule that asks.
    let own = tellingCache.get(around.shownClasses);
    if (own === undefined) {
      own = tellingOf(around.shownClasses);
    }
    if (own === null) {
      continue;
    }
    const needed = under[left - 1]!;
    let matches = true;
    for (let i = 0; i < needed.length; i++) {
      if (!own.has(needed[i]!)) {
        matches = false;
        break;
      }
    }
    if (matches) {
      left -= 1;
    }
  }
  // The outermost may be the page itself, as in `:root[data-theme="dark"] .logo`. Its classes are not on a node.
  return left === 0 || (left === 1 && under[0]!.every((name) => pageClasses.has(name)));
}

/** Whether an element whose classes were `before` and are `now` may change how those in it are built. */
export function tellsThoseWithin(before: string, now: string): boolean {
  if (telling.size === 0 || before === now) {
    return false;
  }
  const prev = tellingOf(before);
  const next = tellingOf(now);
  if (prev === next) {
    return false;
  }
  if (prev === null || next === null || prev.size !== next.size) {
    return true;
  }
  for (const name of prev) {
    if (!next.has(name)) {
      return true;
    }
  }
  return false;
}

/** Whether any generated-box rule (`::before`/`::after`) can match `classes`. */
export function mayGenerate(classes: string): boolean {
  return notes.generated.length > 0 && classes !== '' && saidOf(classes).generated.length > 0;
}

/** What the CSS puts in an element by itself: the content of its `::before` or its `::after`. */
export function generatedIn(node: PlacedNode, place: GeneratedPlace): NonNullable<GeneratedBox['content']> | undefined {
  return notes.generated.length === 0 ? undefined : saidOf(node.allClasses).generated.findLast((box) => (
    box.place === place && (box.media === undefined || matchesMedia(box.media)) && (box.under === undefined || standsIn(node, box.under))
  ))?.content ?? undefined;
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

/** Whether some rule may make a layer of an element with these classes. */
export function mayLift(classes: string): boolean {
  let may = knownLifts.get(classes);
  if (may === undefined) {
    may = classes.split(' ').some((name) => lifts.has(name));
    knownLifts.set(classes, may);
  }
  return may;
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

/** Whether some rule counts for an element with these classes while the mouse is over it. */
export function asksForHover(classes: string): boolean {
  if (notes.hovers === undefined) {
    return false;
  }
  let asks = knownHovers.get(classes);
  if (asks === undefined) {
    const own = new Set(classes.split(' '));
    asks = notes.hovers.some((needs) => needs.every((name) => own.has(name)));
    knownHovers.set(classes, asks);
  }
  return asks;
}

let knownHovers = new Map<string, boolean>();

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

/** Whether some rule asks for an attribute of this name. */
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

export function selectsAttribute(name: string): boolean {
  return attributeNames.has(name);
}

/**
 * Whether the page is light or dark with these classes, on a phone that is set to `system`. Undefined where no style
 * says so. A rule that asks for a class wins over one that asks for none, and otherwise the later one.
 */
export function schemeOfPage(classes: readonly string[], system: 'dark' | 'light'): 'dark' | 'light' | undefined {
  const matching = notes.schemes.filter((one) => (one.on ?? system) === system && one.classes.every((name) => classes.includes(name)));
  return (matching.findLast((one) => one.classes.length > 0) ?? matching.at(-1))?.scheme;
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

/** Whether an element whose classes were `before` and are `now` gives those after it other ones. */
export function tellsThoseAfter(before: string, now: string): boolean {
  const had = classesForThoseAfter(before);
  const has = classesForThoseAfter(now);
  return had !== has && (had.next !== has.next || had.every !== has.every);
}
