/**
 * Auwla's scoped CSS, rewritten for Lynx.
 *
 * A component's `<style>` compiles to ordinary CSS whose local selectors end in
 * `:where([data-aw-s-…])`, the scope attribute JSX+ puts on the component's elements
 * (`wiki2/spec/style-scopes.md`). Lynx CSS has class, id, type and combinator selectors, but no
 * attribute selectors and no `:where` (https://lynxjs.org/api/css/selectors). The native tree
 * turns each scope attribute into a class instead (`lynx/tree/native-tree.ts`), so this rewrite turns
 * each scope selector into that class:
 *
 *     .row.done .title:where([data-aw-s-ab-cd])   →   .row.done .title.aw-s-ab-cd
 *
 * The class counts for one class of specificity, where `:where` counts for none. A scoped rule
 * therefore weighs a little more on a native host than in a browser; between two scoped rules
 * the order and weight stay as written.
 *
 * Two more selectors have a native counterpart:
 *
 * - `[aria-disabled="true"]`, which selects a disabled `View` or `Text` on the web, and
 *   `:disabled`, which selects a disabled `TextInput` there, become `.aw-disabled`: the class any
 *   disabled element gets on a native host.
 * - `[aria-current="page"]`, which selects a link to the page shown on the web, becomes
 *   `.aw-current`, the class such a link gets on a native host.
 * - `body` and `html` become `page`, Lynx's root element, so a global page background applies.
 *
 * And those of HTML, which Lynx has none of. The native tree gives each element the class instead:
 *
 * - A tag: `h1` becomes `.aw-h1` (`html-tags.ts`). A tag weighs less than a class, so where an app styles
 *   tags, every class is written three times, which Lynx counts as three.
 * - `:checked`, and an element's place among its siblings: `:first-child`, `:last-child`, `:nth-child(2)`.
 * - Any other attribute, `[data-kind="note"]`. Only the ones some style selects are looked for
 *   (`CssNotes.attributes`).
 *
 * What a declaration says that Lynx has no words for is said in others (`css-values.ts`), and what the
 * native tree must know to build an element right is noted for it (`StyleHint`).
 *
 * And one value: `env(safe-area-inset-top)` and the other three edges, which Lynx on Android gives
 * no size, become variables the page sets (`css-insets.ts`).
 *
 * `backdrop-filter: blur(…)` is taken out, and noted for the native tree, which has Lynx's own element do it.
 *
 * Everything else is passed on as written.
 */
import { Features, transform } from 'lightningcss';
import { generate, List, parse, walk, type CssNode, type ListItem, type Rule } from 'css-tree';
import { dropNames, gridByPart, namedGrids, numberPlaces, rowPlaces, type NamedGrid, type RowPlaces } from './css-areas.ts';
import { followColor, takesColorHere, variablesWithin, weightByAxis } from './css-companions.ts';
import { insetsAsVariables } from './css-insets.ts';
import { heightRules, mayOverlap, rowShares, sharesOf, type RowShares } from './css-rows.ts';
import { gatherRules } from './css-rules.ts';
import { needsSides, sidesOf, type SideHints } from './css-sides.ts';
import { growWithWindow } from './css-sizes.ts';
import {
  COLOR_MIX, colorOfMix, declarationOf, nativeDeclarations, nativeVariable, paintsOf, sameMix, stopsInPercent, valueOf, type Paint, type Pair,
} from './css-values.ts';
import { HTML_TAGS, placeClass, tagClass } from '../shared/html-tags.ts';
import { FOCUS_CLASS, FOCUS_WITHIN_CLASS, generatedClass, HTML_CLASS, SCOPE_CLASS_PREFIX, type GeneratedPlace, type LeastInset } from '../shared/lynx-names.ts';

const SCOPE_ATTRIBUTE_PREFIX = 'data-aw-s-';
const DISABLED_CLASS = 'aw-disabled';
const CURRENT_CLASS = 'aw-current';
const CHECKED_CLASS = 'aw-checked';
const DOCUMENT_ELEMENTS = new Set(['body', 'html']);

/** A rule's `backdrop-filter: blur(…)`: the classes of the element it selects, and how far (`lynx/backdrop.ts`). */
export interface BackdropBlur {
  readonly classes: readonly string[];
  readonly radius: string;
}

/** A rule's `color`, used to resolve `currentColor` in Lynx `<svg>` elements (`lynx/styles/style-notes.ts`). */
export interface ColorNote {
  readonly classes: readonly string[];
  readonly under?: readonly (readonly string[])[];
  readonly media?: string;
  readonly color: string;
  readonly important?: true;
}

/** A `:root`/`page` custom property declaration, used to resolve `var(--x)` colors per active theme. */
export interface CssVarNote {
  readonly classes: readonly string[];
  readonly media?: string;
  readonly name: string;
  readonly value: string;
}

/**
 * The variables that a rule sets on an element other than the page, `[data-theme="kiosk"] { --title-letters: uppercase }`:
 * only those that a `color` or a `text-transform` takes its value from, as the page has to know these itself.
 */
export interface ScopedVars extends Pick<StyleHint, 'classes' | 'under' | 'media'> {
  readonly vars: Readonly<Record<string, string>>;
}

/**
 * What a rule says that decides how an HTML element is built, and not only how it looks: a `<span>` is
 * words in a line, unless its class makes it a box (`lynx/layout/flow.ts`).
 */
export interface StyleHint extends SideHints {
  /** The classes of the element the rule selects. */
  readonly classes: readonly string[];
  /** The classes on what the element has to stand in, from the outside in: `.system span` has `[['system']]`. */
  readonly under?: readonly (readonly string[])[];
  /** `flex` is grid too: every child of either is a box of its own. */
  readonly display?: 'flex' | 'inline-flex' | 'block' | 'inline' | 'none';
  /** Whether what is in it stands in a column, where it is a flexbox. */
  readonly column?: boolean;
  /** The `@media` condition this rule applies under, when it is inside one. */
  readonly media?: string;
  /** Which way it scrolls, for `overflow: auto`. */
  readonly scroll?: 'x' | 'y';
  /** Whether it has a size or an edge of its own, which words in a line do not. */
  readonly boxed?: true;
  /** Whether it is taken out of the line: `position: absolute`. */
  readonly apart?: true;
  /** Whether it has a `position`, and so is drawn over those that have none. */
  readonly layered?: boolean;
  readonly align?: string;
  /** A grid with as many columns as fit, each at least so many pixels wide. `stretch`: no more than it has children. */
  readonly columns?: { readonly least: number; readonly stretch?: true } | null;
  /** The space between its columns, in pixels. */
  readonly gap?: number;
  /** `text-transform`, which Lynx does not know: the page changes the words themselves. */
  readonly letters?: string;
  /** Where its `auto` margins put it across: `margin: 0 auto`, or `margin-left: auto`. */
  readonly across?: 'center' | 'end' | 'start';
  /** Whether it has a width of its own. */
  readonly wide?: true;
  /** Whether it has a height of its own. */
  readonly tall?: true;
  /** Whether that is `100%`. */
  readonly full?: boolean;
  /** Whether it is as wide and as tall as what it is in. */
  readonly fills?: true;
  /** Whether it has a least height of its own. */
  readonly heightAtLeast?: boolean;
  /** Its `aspect-ratio`, as its width divided by its height. False for `auto`. */
  readonly ratio?: number | false;
  /** Whether what is in it stands in a grid. */
  readonly grid?: true;
  /** Whether that grid is a column of flexbox here (`stackPlainGrids`). */
  readonly stack?: boolean;
  /** What each row of such a grid takes of its height, for one that has one. False where it is a grid again. */
  readonly rows?: RowShares | false;
  /** Its rows by a class of their own, which no rule says is the grid's (`joinLooseTracks`). They count over those. */
  readonly tracks?: RowShares['tracks'];
  /** The row that this one stands in, by its `grid-row`. */
  readonly row?: number;
  /** Where the things in a grid stand across it: its `justify-items`. Empty where the rule that makes it a grid says so. */
  readonly items?: string;
  /** Where this one does: its `justify-self`. */
  readonly self?: string;
  /** Its `align-self`, which is across in a column of flexbox, and down in a grid. */
  readonly selfDown?: string;
  readonly fit?: string;
  /** Its padding above and below: a text field with some is that much taller. */
  readonly padTop?: string;
  readonly padBottom?: string;
  /** `appearance: none`: a checkbox that the app draws itself. */
  readonly plain?: true;
  /** Whether a `<summary>` has its triangle, where the rule says so: not with `list-style: none`. */
  readonly marker?: boolean;
  /** Whether this rule sets a `z-index`, so Lynxtron can hide it cleanly when its ancestor leaves. */
  readonly zIndex?: true;
  /** That `z-index`. */
  readonly level?: number;
  /** Whether it keeps to the top of what scrolls it: `position: sticky`. */
  readonly sticky?: boolean;
  /** Its `top`, in pixels, when that is not 0. */
  readonly top?: number;
  /** Whether it stands in the window: `position: fixed`. */
  readonly fixed?: true;
  /** Whether it is a layer of its own, by its `opacity` or `transform`. Only for an app that has something sticky or fixed. */
  readonly layer?: boolean;
}

/** A rule that gives an element one of them, by its `content`. */
export interface GeneratedBox {
  readonly place: GeneratedPlace;
  /** The classes of the element it is in. */
  readonly classes: readonly string[];
  /** Its words: each a text, or the name of the element's attribute that has it (`attr(data-count)`). */
  readonly content: readonly (string | { readonly attribute: string })[];
}

/** An element that gives those after it a class. */
export interface SiblingNote {
  /** The classes it has, and those it has not. */
  readonly needs: readonly string[];
  readonly lacks: readonly string[];
  /** Whether all that come after it get the class (`~`), or only the next one (`+`). */
  readonly anywhere: boolean;
  readonly className: string;
}

/** What the page has to know of the app's CSS, beside the CSS itself. */
export interface CssNotes {
  readonly blurs: BackdropBlur[];
  readonly hints: StyleHint[];
  readonly colors?: ColorNote[];
  readonly vars?: CssVarNote[];
  readonly scopedVars?: ScopedVars[];
  /** Whether the app draws something in the color of the words, which is a variable then (`css-companions.ts`). */
  followsColor?: true;
  /** The attributes some style selects by, and the class that stands for each. */
  readonly attributes: { readonly name: string; readonly value: string | null; readonly className: string }[];
  /** The places among siblings some style selects by: `first-child`, `nth-child(2)`. */
  readonly places: string[];
  /** What some style wants to stand before an element, `input:checked` in `input:checked + .chip` (`siblingsAsClasses`). */
  readonly siblings?: SiblingNote[];
  /** The rules for `::before` and `::after`. */
  readonly generated: GeneratedBox[];
  /** The widths, and apart from them the heights, in pixels, at which some `@media` begins or ends. */
  readonly breakpoints: { readonly of: 'width' | 'height'; readonly at: number }[];
  /** Each `color-scheme` that a style gives the page: with which of its classes, and whether only on a phone set to dark or light. */
  readonly schemes: { readonly classes: readonly string[]; readonly on?: 'dark' | 'light'; readonly scheme: 'dark' | 'light' }[];
  /** The classes by which an element changes the styles of those in it (`noteSurroundings`). */
  readonly around?: string[];
  /** Whether the hints say what boxes have beside their width (`css-sides.ts`). */
  sides?: true;
  /** Each edge of the safe area that a style wants to be some pixels at least (`css-insets.ts`). */
  insets?: LeastInset[];
}

export function cssNotes(): CssNotes {
  return { blurs: [], hints: [], colors: [], vars: [], scopedVars: [], attributes: [], places: [], siblings: [], generated: [], breakpoints: [], schemes: [], around: [] };
}

/** What all of an app's CSS says together, which each file is rewritten by. */
export interface CssContext {
  readonly notes: CssNotes;
  /** What each variable is first set to, for the colors Lynx cannot mix. */
  readonly variables: ReadonlyMap<string, string>;
  /** Each `color-mix()` of variables, and the variable that has the color it gives (`setMixes`). */
  readonly mixes: ReadonlyMap<string, string>;
  /** Whether each variable holds a color or an image, where that is sure. */
  readonly paints: ReadonlyMap<string, Paint>;
  /** Whether a style selects a tag, so classes have to be made to weigh more. */
  readonly stylesTags: boolean;
  /** Whether a style draws an outline at a distance, which is a shadow here (`outlineWithOffsetAsShadow`). */
  readonly rings: boolean;
  /** The font families that the app brings with it (`google-fonts.ts`). */
  readonly fonts: ReadonlySet<string>;
  /** The variables that some `font-weight` takes its number from. */
  readonly weights: ReadonlySet<string>;
  /** The variables that some `color` or `text-transform` takes its value from. */
  readonly asked: ReadonlySet<string>;
  /** The grids that name their places, for an element whose grid is in another file (`css-areas.ts`). */
  readonly grids: readonly NamedGrid[];
  /**
   * Whether a style says where one element of a grid stands, `justify-self: end`, or where all do in a rule that does not
   * say it is for a grid, `.mine { justify-items: end }`.
   */
  readonly placesOwn: boolean;
  /** Whether a style has something stay as the page scrolls: `position: sticky` or `fixed`. */
  readonly stays: boolean;
}

/** Notes whether a rule's grid is a column of flexbox here (`StyleHint.stack`), and what its rows take of its height. */
type NoteStack = (rule: Rule, media: string, isStack: boolean | undefined, rows?: RowShares | false) => void;

/** What `files` have to know of each other. `fonts` are the families the app brings with it. */
export function cssContext(files: readonly string[], fonts: readonly string[] = []): CssContext {
  const definitions = new Map<string, string[]>();
  const mixes = new Map<string, string>();
  const grids: NamedGrid[] = [];
  const weights: string[] = [];
  const asked: string[] = [];
  const notes = cssNotes();
  const rules: Rule[] = [];
  let stylesTags = false;
  let placesOwn = files.some((css) => /\b(?:align|justify|place)-self\b/.test(css));
  for (const css of files) {
    for (const [mix] of css.matchAll(COLOR_MIX)) {
      const written = sameMix(mix);
      if (written.includes('var(') && !mixes.has(written)) {
        mixes.set(written, `--aw-mix-${mixes.size}`);
      }
    }
    const ast = parse(css, { parseCustomProperty: false });
    if (/\bgrid-template/.test(css)) {
      gridByPart(ast);
      grids.push(...namedGrids(ast));
    }
    walk(ast, (node) => {
      if (node.type === 'Declaration' && node.property.startsWith('--')) {
        const values = definitions.get(node.property);
        if (values === undefined) {
          definitions.set(node.property, [valueOf(node).trim()]);
        } else {
          values.push(valueOf(node).trim());
        }
      }
      if (node.type === 'Declaration') {
        if (node.property === 'font-weight') {
          weights.push(valueOf(node));
        } else if (/^(?:color|text-transform)$/.test(node.property)) {
          asked.push(valueOf(node));
        } else if (notes.followsColor === undefined && takesColorHere(node.property, valueOf(node).trim())) {
          notes.followsColor = true;
        }
      }
      if (!placesOwn && node.type === 'Block') {
        const said = node.children.toArray().flatMap((one) => (one.type === 'Declaration' ? [one.property] : []));
        placesOwn = said.some((name) => /^(?:justify|place)-items$/.test(name)) && !said.includes('display');
      }
      stylesTags ||= node.type === 'TypeSelector' && HTML_TAGS.has(node.name);
      if (node.type === 'Rule') {
        rules.push(node);
      }
    });
  }
  if (needsSides(files, rules)) {
    notes.sides = true;
  }
  return {
    notes,
    variables: new Map([...definitions].map(([name, [first]]) => [name, first!])),
    mixes,
    paints: paintsOf(definitions),
    stylesTags,
    rings: files.some((css) => css.includes('outline-offset')),
    fonts: new Set(fonts),
    weights: variablesWithin(weights, definitions),
    asked: variablesWithin(asked, definitions),
    grids,
    placesOwn,
    stays: files.some((css) => /\bposition\s*:\s*(?:fixed|(?:-webkit-)?sticky)\b/.test(css)),
  };
}

/** `css` without rules inside rules, which Lynx knows nothing of: `.card { h2 { … } }` as `.card h2 { … }`. */
export function flatCss(css: string): string {
  const { code } = transform({ filename: 'style.css', code: Buffer.from(css), include: Features.Nesting, errorRecovery: true });
  return code.toString();
}

/** `css` as Lynx takes it. What it can't take, but the native tree can do, is noted in the context. */
export function toLynxCss(css: string, context: CssContext = cssContext([css])): string {
  const { notes: { blurs }, notes } = context;
  const ast = parse(css);
  stripViewTransitions(ast);
  const insets = notes.insets ?? [];
  insetsAsVariables(ast, context.variables, insets);
  if (insets.length > 0) {
    notes.insets = insets;
  }
  writeOutChoices(ast);
  gatherRules(ast);
  gridByPart(ast);
  const overlays = rowPlaces(ast);
  numberPlaces(ast, context.grids);
  growWithWindow(ast);

  walk(ast, {
    enter(node: CssNode, item: ListItem<CssNode> | null, list: List<CssNode> | null) {
      if (item === null || list === null) {
        return;
      }

      const replacement = nativeSelector(node, notes);
      if (replacement !== null) {
        list.replace(item, list.createItem(replacement));
      }
    },
  });

  idsAsClasses(ast, notes);
  walk(ast, { visit: 'Rule', enter: (rule) => siblingsAsClasses(rule, notes, context.stylesTags) });

  walk(ast, {
    visit: 'Atrule',
    enter({ name, prelude }) {
      if (name === 'media' && prelude !== null) {
        for (const [condition] of generate(prelude).matchAll(/\([^()]*\)/g)) {
          const of = /\b(width|height)\b/.exec(condition)?.[1] as 'width' | 'height' | undefined;
          for (const [, size, unit] of of === undefined ? [] : condition.matchAll(/([\d.]+)(px|r?em)/g)) {
            notes.breakpoints.push({ of: of!, at: Number(size) * (unit === 'px' ? 1 : 16) });
          }
        }
      }
    },
  });

  const paddedInsetRings = collectPaddedInsetRingClasses(ast);
  const cursorRules: { readonly list: List<CssNode>; readonly item: ListItem<CssNode>; readonly rule: Rule }[] = [];
  // Once the scopes are classes.
  walk(ast, {
    visit: 'Rule',
    enter(rule, item, list) {
      noteScheme(rule, this.atrule === null || this.atrule.prelude === null ? '' : generate(this.atrule.prelude), notes);
      generatedAsClasses(rule, notes);
      starsForTags(rule);
      const radius = takeBackdropBlur(rule.block.children);
      if (radius !== undefined && rule.prelude.type === 'SelectorList') {
        rule.prelude.children.forEach((selector) => {
          if (!isForPart(selector)) {
            blurs.push({ classes: classesOfSubject(selector), radius });
          }
        });
      }
      const media = this.atrule !== null && this.atrule.name === 'media' && this.atrule.prelude !== null
        ? generate(this.atrule.prelude)
        : '';
      if (takeMarkers(rule, media, notes) && item !== null && list !== null) {
        list.remove(item);
        return;
      }
      noteSurroundings(rule, notes);
      notePageVars(rule, media, notes);
      noteScopedVars(rule, media, context);
      // Note layout hints before rewriting declarations (e.g. `inline-flex` → `flex`) so Flow
      // still knows whether an element stands inline among words.
      noteHints(rule, media, context);
      const sides = notes.sides === true ? sidesOf(rule, context.variables) : {};
      if (Object.keys(sides).length > 0) {
        pushHint(rule, media, sides, notes);
      }
      rewriteDeclarations(rule, context, paddedInsetRings);
      const textCursor = cursorTextRule(rule);
      if (textCursor !== null && list !== null && item !== null) {
        cursorRules.push({ list, item, rule: textCursor });
      }
    },
  });
  const noteStack: NoteStack = (rule, media, stack, rows) => {
    const hint = { ...(context.placesOwn && stack !== undefined ? { stack } : {}), ...(rows === undefined ? {} : { rows }) };
    if (Object.keys(hint).length > 0) {
      pushHint(rule, media, hint, notes);
    }
  };
  const heights = new Map<string, string>();
  joinLooseTracks(ast, heights, (rule, media, tracks) => pushHint(rule, media, { tracks }, notes));
  stackPlainGrids(ast, overlays, noteStack);
  stackSingleColumns(ast, heights, noteStack);
  dropNames(ast);
  raiseSticky(ast);
  steadyLayers(ast);
  for (const { list, item, rule } of cursorRules) {
    list.insert(list.createItem(rule), item.next);
  }
  if (context.stylesTags) {
    weighClasses(ast);
  }

  return restorePercentSpaces(generate(ast) + heightRules(heights));
}

/**
 * Strip web-only View Transitions rules (`::view-transition*`) and properties (`view-transition-name`,
 * `view-transition-class`), which Lynx does not support.
 */
function stripViewTransitions(ast: CssNode): void {
  walk(ast, {
    visit: 'Rule',
    enter(rule, item, list) {
      if (item === null || list === null) {
        return;
      }
      if (rule.prelude.type === 'SelectorList') {
        rule.prelude.children.forEach((selector, selectorItem) => {
          if (selector.type === 'Selector' && selector.children.toArray().some((part) => (
            part.type === 'PseudoElementSelector' && part.name.startsWith('view-transition')
          ))) {
            rule.prelude.type === 'SelectorList' && rule.prelude.children.remove(selectorItem);
          }
        });
        if (rule.prelude.children.isEmpty) {
          list.remove(item);
          return;
        }
      }
      let removed = false;
      rule.block.children.forEach((declaration, declItem) => {
        if (declaration.type === 'Declaration' && (declaration.property === 'view-transition-name' || declaration.property === 'view-transition-class')) {
          rule.block.children.remove(declItem);
          removed = true;
        }
      });
      if (removed && rule.block.children.isEmpty) {
        list.remove(item);
      }
    },
  });
}

/**
 * `css-tree`'s `generate()` omits spaces between a percentage and a following number/length (e.g.
 * `background-position: 200% 0` → `200%0`), which Lynx's stricter CSS parser can fail to split.
 * Restore that space outside strings and `url(...)` values.
 */
function restorePercentSpaces(css: string): string {
  return css.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|url\([^)]*\)|(\d%)(?=[+-]?(?:\d|\.\d))/gi,
    (match, percent?: string) => (percent === undefined ? match : `${percent} `),
  );
}

/**
 * Take the selectors of a `<summary>`'s triangle out of a rule, and note where it says there is none:
 * `summary::-webkit-details-marker { display: none }`. True when the rule was for nothing else.
 */
function takeMarkers(rule: Rule, media: string, notes: CssNotes): boolean {
  if (rule.prelude.type !== 'SelectorList') {
    return false;
  }
  const { children } = rule.prelude;
  const isNone = rule.block.children.toArray().some((node) => (
    node.type === 'Declaration' && /^(?:display:none|content:(?:none|normal|""|''))$/.test(`${node.property}:${valueOf(node)}`)
  ));
  children.forEach((selector, item) => {
    const isMarker = selector.type === 'Selector' && selector.children.toArray().some((part) => (
      part.type === 'PseudoElementSelector' && /^(?:marker|-webkit-details-marker)$/.test(part.name)
    ));
    if (!isMarker) {
      return;
    }
    children.remove(item);
    const classes = classesOfSubject(selector);
    if (isNone && classes.length > 0) {
      const under = classesAround(selector);
      notes.hints.push({ classes, ...(under.length === 0 ? {} : { under }), ...(media === '' ? {} : { media }), marker: false });
    }
  });
  return children.isEmpty;
}

/** Take `backdrop-filter` out of a rule's declarations, and give how far it blurs. */
function takeBackdropBlur(declarations: List<CssNode>): string | undefined {
  let radius: string | undefined;
  declarations.forEach((declaration, item) => {
    if (declaration.type === 'Declaration' && /^(?:-webkit-)?backdrop-filter$/.test(declaration.property)) {
      radius = /\bblur\(\s*([^)]+?)\s*\)/.exec(generate(declaration.value))?.[1] ?? radius;
      declarations.remove(item);
    }
  });
  return radius;
}

/**
 * `*` weighs nothing, and the first styles of HTML's tags are a class here (`lynx/styles/html.css`), which would win
 * over it. So a rule for `*` is one for that class too.
 */
function starsForTags(rule: Rule): void {
  if (rule.prelude.type !== 'SelectorList') {
    return;
  }
  const { children } = rule.prelude;
  children.forEach((selector, item) => {
    if (selector.type !== 'Selector' || selector.children.last?.type !== 'TypeSelector' || selector.children.last.name !== '*') {
      return;
    }
    const parts = selector.children.toArray();
    children.insert(children.createItem({
      type: 'Selector',
      children: new List<CssNode>().fromArray([...parts.slice(0, -1), { type: 'ClassSelector', name: HTML_CLASS }]),
    }), item);
  });
}

/**
 * Lynx has no `::before`, `::after` and `::backdrop`. The page makes each a box of its own (`lynx/tree/native-tree.ts`),
 * whose classes are the element's with the place after them: `.card::before` is `.card--before`. What stands before the
 * last space of a selector stays, as the box is where the element is.
 */
function generatedAsClasses(rule: Rule, notes: CssNotes): void {
  if (rule.prelude.type !== 'SelectorList') {
    return;
  }

  let content: GeneratedBox['content'] | undefined;
  rule.block.children.forEach((node) => {
    if (node.type === 'Declaration' && node.property === 'content') {
      content = contentOf(node);
    }
  });

  let isGenerated = false;
  rule.prelude.children.forEach((selector) => {
    if (selector.type !== 'Selector') {
      return;
    }
    const parts = selector.children.toArray();
    const marker = parts.find((part) => (
      (part.type === 'PseudoElementSelector' || part.type === 'PseudoClassSelector') && /^(?:before|after|backdrop)$/.test(part.name)
    ));
    if (marker?.type !== 'PseudoElementSelector' && marker?.type !== 'PseudoClassSelector') {
      return;
    }

    isGenerated = true;
    const place = marker.name as GeneratedPlace | 'backdrop';
    const classes = classesOfSubject(selector);
    if (place !== 'backdrop' && content !== undefined) {
      notes.generated.push({ place, classes, content });
    }
    const subject = parts.findLastIndex((part) => part.type === 'Combinator') + 1;
    const own = parts.slice(subject).flatMap((part): CssNode[] => {
      if (part.type === 'ClassSelector') {
        return [{ type: 'ClassSelector', name: generatedClass(part.name, place) }];
      }
      return part === marker || part.type === 'TypeSelector' ? [] : [part];
    });
    if (classes.length === 0) {
      own.push({ type: 'ClassSelector', name: `aw-${place}` });
    }
    selector.children = new List<CssNode>().fromArray([...parts.slice(0, subject), ...own]);
  });

  if (isGenerated) {
    rule.block.children.forEach((node, item) => {
      if (node.type === 'Declaration' && node.property === 'content') {
        rule.block.children.remove(item);
      }
    });
  }
}

/** What a `content` says, in parts. Undefined for `none`, which makes no box. */
function contentOf(declaration: CssNode & { type: 'Declaration' }): GeneratedBox['content'] | undefined {
  if (declaration.value.type !== 'Value' || /^(?:none|normal)$/.test(valueOf(declaration))) {
    return undefined;
  }
  return declaration.value.children.toArray().flatMap((part): (string | { readonly attribute: string })[] => {
    if (part.type === 'String') {
      return [part.value];
    }
    const name = part.type === 'Function' && part.name === 'attr' ? part.children.first : null;
    return name?.type === 'Identifier' ? [{ attribute: name.name }] : [];
  });
}

/**
 * Where a rule sets a variable that some `color-mix()` mixes, set the color the mix gives there too. So a theme that
 * changes the variable changes the mix, which Lynx cannot work out itself.
 */
function setMixes(declarations: List<CssNode>, variables: ReadonlyMap<string, string>, mixes: ReadonlyMap<string, string>): void {
  const own = new Map<string, string>();
  declarations.forEach((node) => {
    if (node.type === 'Declaration' && node.property.startsWith('--')) {
      own.set(node.property, valueOf(node).trim());
    }
  });
  if (own.size === 0) {
    return;
  }

  const here = new Map([...variables, ...own]);
  for (const [mix, name] of mixes) {
    const mixed = [...mix.matchAll(/var\((--[\w-]+)/g)].some(([, variable]) => own.has(variable!));
    const color = mixed ? colorOfMix(mix, here) : null;
    if (color !== null) {
      declarations.appendData(declarationOf([name, color]));
    }
  }
}

/** Say what the rule's declarations say in Lynx's words. */
function rewriteDeclarations(rule: Rule, { notes, variables, mixes, paints, rings, fonts, weights }: CssContext, paddedInsetRings: ReadonlySet<string>): void {
  const { children } = rule.block;
  fontByPart(children);
  sayFamilies(children, fonts);
  if (fonts.size > 0) {
    weightByAxis(children, weights);
  }
  if (notes.followsColor === true) {
    followColor(children);
  }
  setMixes(children, variables, mixes);
  children.forEach((node, item) => {
    if (node.type !== 'Declaration') {
      return;
    }
    const value = valueOf(node);
    const native: Pair[] = node.property.startsWith('--')
      ? [[node.property, nativeVariable(value, variables, mixes)]]
      : nativeDeclarations(node.property, value, variables, mixes, paints);
    if (native.length !== 1 || native[0]![0] !== node.property || native[0]![1] !== value) {
      native.forEach((pair) => {
        const written = declarationOf(pair);
        if (written.type === 'Declaration') {
          written.important = node.important;
        }
        children.insert(children.createItem(written), item);
      });
      children.remove(item);
    }
  });
  outlineWithOffsetAsShadow(children, rings);
  insetRingAsBorder(rule, paddedInsetRings);
  children.forEach((node, item) => {
    if (node.type === 'Declaration' && node.property === 'grid-template-columns' && AS_MANY_AS_FIT.test(valueOf(node))) {
      // The page counts them, once it knows how wide the grid is (`NativeNode.fillColumns`).
      children.replace(item, children.createItem(declarationOf(['grid-template-columns', 'repeat(1, 1fr)'])));
    }
  });
  children.forEach((node, item) => {
    if (node.type === 'Declaration' && node.property === 'position' && /^(?:-webkit-)?sticky$/.test(valueOf(node))) {
      children.replace(item, children.createItem(declarationOf(['position', STICKY])));
    }
  });
  widthForRatio(children);
  marginsBySide(children);
  patternInPercent(children);
}

/** One word of a value: a text in quotes, a function with what is in it, a plain word, or a `,` or `/`. */
const VALUE_WORD = /"[^"]*"|'[^']*'|[\w-]*\((?:[^()]|\([^()]*\))*\)|[^\s"',/()]+|[,/]/g;

/** What says how large letters are. All before it in a `font` is their style and weight. */
const LETTER_SIZE = /^(?:[\d.]+(?:[a-z]+|%)|(?:var|calc|min|max|clamp)\(.*\)|(?:xx?-)?(?:small|large)|medium|smaller|larger)$/i;

/** Lynx has no `font`, and passes over it. So each of its parts is said by itself: `font: 700 2rem/1.1 Syne, serif`. */
function fontByPart(declarations: List<CssNode>): void {
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration' || node.property !== 'font') {
      return;
    }
    const words = valueOf(node).match(VALUE_WORD) ?? [];
    const size = words.findIndex((word) => LETTER_SIZE.test(word));
    if (words.length > 1 && size !== -1) {
      const before = words.slice(0, size);
      const hasHeight = words[size + 1] === '/';
      const family = words.slice(size + (hasHeight ? 3 : 1));
      const parts: [string, string][] = [
        // What a `font` does not say, it sets back.
        ['font-style', before.find((word) => /^(?:italic|oblique)$/i.test(word)) ?? 'normal'],
        ['font-weight', before.find((word) => /^(?:bold|bolder|lighter|\d+)$/i.test(word)) ?? 'normal'],
        ['font-size', words[size]!],
        ...(hasHeight ? [['line-height', words[size + 2]!] as [string, string]] : []),
        ['font-family', family.join(' ').replaceAll(' ,', ',')],
      ];
      parts.forEach((part) => declarations.insert(declarations.createItem(declarationOf(part)), item));
      declarations.remove(item);
    } else if (/^(?:inherit|unset)$/.test(valueOf(node))) {
      // Letters are as those around them anyway.
      declarations.remove(item);
    }
  });
}

/**
 * Name font families as Lynx reads them.
 *
 * - `font-family: inherit` goes: Lynx looks for a font of that name. Without it the element has the font around it.
 * - Of a list that begins with a font the app brings, only that one stays. The rest is for a browser that could not load
 *   it, and a text field on the desktop takes a whole list for the name of one font.
 */
function sayFamilies(declarations: List<CssNode>, fonts: ReadonlySet<string>): void {
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration' || (node.property !== 'font-family' && !node.property.startsWith('--'))) {
      return;
    }
    const value = valueOf(node).trim();
    if (node.property === 'font-family' && /^(?:inherit|unset)$/.test(value)) {
      declarations.remove(item);
      return;
    }
    const first = /^(["']?)([^"',()]+)\1\s*,/.exec(value)?.[2]?.trim();
    if (first !== undefined && fonts.has(first)) {
      declarations.replace(item, declarations.createItem(declarationOf([node.property, `"${first}"`])));
    }
  });
}

/** A pattern, which is a gradient in a small tile, with its stops as Lynx takes them (`stopsInPercent`). */
function patternInPercent(declarations: List<CssNode>): void {
  const sizeOf = (node: CssNode) => (node.type === 'Declaration' && node.property === 'background-size' ? valueOf(node) : undefined);
  const size = declarations.toArray().map(sizeOf).findLast((value) => value !== undefined);
  const [, width, height = width] = /^([\d.]+)px(?: ([\d.]+)px)?$/.exec(size ?? '') ?? [];
  if (width === undefined) {
    return;
  }
  declarations.forEach((node, item) => {
    if (node.type === 'Declaration' && /^background(?:-image)?$/.test(node.property)) {
      declarations.insert(declarations.createItem(declarationOf([node.property, stopsInPercent(valueOf(node), [Number(width), Number(height)])])), item);
      declarations.remove(item);
    }
  });
}

/**
 * Lynx works a height out of an `aspect-ratio` only where a width is given, and not where the box fills its place, as one
 * in a grid does. So such a rule gives the width that filling it means.
 */
function widthForRatio(declarations: List<CssNode>): void {
  const said = new Map(declarations.toArray().flatMap((node) => (node.type === 'Declaration' ? [[node.property, valueOf(node)] as const] : [])));
  const isApart = /absolute|fixed/.test(said.get('position') ?? '');
  if (said.has('aspect-ratio') && !isApart && !['width', 'height', 'min-width', 'min-height', 'flex'].some((name) => said.has(name))) {
    declarations.prependData(declarationOf(['width', '100%']));
  }
}

/**
 * Lynx ignores `outline-offset` and always draws `outline` as a sharp rectangle even on
 * `border-radius: 50%` circles. When a rule sets both `outline` and `outline-offset` (without a
 * `box-shadow` of its own), rewrite them as a rounded `box-shadow` ring that follows `border-radius`.
 *
 * The ring is in a variable, so that `outline: none` in another rule for the same element takes it away again, and leaves
 * a shadow of the app's own alone.
 */
function outlineWithOffsetAsShadow(declarations: List<CssNode>, hasRings: boolean): void {
  let outlineItem: ListItem<CssNode> | undefined;
  let offsetItem: ListItem<CssNode> | undefined;
  let hasShadow = false;
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration') {
      return;
    }
    if (node.property === 'outline') outlineItem = item;
    else if (node.property === 'outline-offset') offsetItem = item;
    else if (node.property === 'box-shadow') hasShadow = true;
  });
  const outlineValue = outlineItem?.data.type === 'Declaration' ? valueOf(outlineItem.data) : '';
  // `none`, as `nativeDeclarations` has written it.
  if (hasRings && /^0px solid transparent$/.test(outlineValue)) {
    declarations.appendData(declarationOf([RING, '0 0 0 0px transparent']));
    return;
  }
  if (outlineItem === undefined || offsetItem === undefined || hasShadow) {
    return;
  }
  const offsetValue = offsetItem.data.type === 'Declaration' ? valueOf(offsetItem.data) : '';
  const widthMatch = /^([\d.]+)px\s+solid\s+(.+)$/i.exec(outlineValue.trim());
  const offsetMatch = /^([\d.]+)px$/i.exec(offsetValue.trim());
  if (widthMatch === null || offsetMatch === null) {
    return;
  }
  const width = Number(widthMatch[1]);
  const offset = Number(offsetMatch[1]);
  const color = widthMatch[2]!.trim();
  declarations.remove(outlineItem);
  declarations.remove(offsetItem);
  const total = Math.round((offset + width) * 100) / 100;
  declarations.appendData(declarationOf([RING, `0 0 0 ${offset}px rgba(255, 255, 255, 0.85), 0 0 0 ${total}px ${color}`]));
  declarations.appendData(declarationOf(['box-shadow', `var(${RING})`]));
}

/** The variable with the ring of `outlineWithOffsetAsShadow`. */
const RING = '--aw-ring';

/** Parse a single zero-offset, zero-blur inset ring `inset 0 0 0 <w>px <color>`. */
function parseInsetRing(value: string): { readonly width: number; readonly color: string } | null {
  const match = /^inset\s+0(?:px)?\s+0(?:px)?\s+0(?:px)?\s+([\d.]+)px\s+([^,]+)$/i.exec(value.trim());
  if (match === null) {
    return null;
  }
  const width = Number(match[1]);
  return Number.isFinite(width) && width > 0 ? { width, color: match[2]!.trim() } : null;
}

/**
 * Find classes styled with a padded solid inset ring (`padding: <p>px` + `box-shadow: inset 0 0 0 <w>px <color>`
 * with `<p> >= <w>`). Desktop Lynx (Clay) draws `inset` box-shadows slightly shifted on circles; turning these
 * padded rings into crisp `border` (with `padding` reduced by `<w>`) keeps the exact layout box and centers cleanly.
 */
function collectPaddedInsetRingClasses(ast: CssNode): Set<string> {
  const classes = new Set<string>();
  walk(ast, {
    visit: 'Rule',
    enter(rule) {
      if (rule.prelude.type !== 'SelectorList') {
        return;
      }
      let ring: { readonly width: number; readonly color: string } | null = null;
      let paddingPx: number | undefined;
      let hasBorder = false;
      for (const node of rule.block.children.toArray()) {
        if (node.type !== 'Declaration') {
          continue;
        }
        if (node.property === 'box-shadow') {
          ring = parseInsetRing(valueOf(node));
        } else if (node.property === 'padding') {
          const match = /^([\d.]+)px$/i.exec(valueOf(node).trim());
          paddingPx = match === null ? undefined : Number(match[1]);
        } else if (node.property === 'border' || node.property === 'border-width') {
          hasBorder = true;
        }
      }
      if (ring === null || paddingPx === undefined || hasBorder || paddingPx < ring.width) {
        return;
      }
      rule.prelude.children.forEach((selector) => {
        for (const name of classesOfSubject(selector)) {
          if (!name.startsWith('aw-')) {
            classes.add(name);
          }
        }
      });
    },
  });
  return classes;
}

/** Rewrite padded solid inset `box-shadow` rings (and sibling overrides on the same classes) to `border`. */
function insetRingAsBorder(rule: Rule, paddedInsetRings: ReadonlySet<string>): void {
  if (paddedInsetRings.size === 0 || rule.prelude.type !== 'SelectorList') {
    return;
  }
  const declarations = rule.block.children;
  let shadowItem: ListItem<CssNode> | undefined;
  let paddingItem: ListItem<CssNode> | undefined;
  let hasBorder = false;
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration') {
      return;
    }
    if (node.property === 'box-shadow') shadowItem = item;
    else if (node.property === 'padding') paddingItem = item;
    else if (node.property === 'border' || node.property === 'border-width') hasBorder = true;
  });
  if (shadowItem === undefined || hasBorder || shadowItem.data.type !== 'Declaration') {
    return;
  }
  const ring = parseInsetRing(valueOf(shadowItem.data));
  if (ring === null) {
    return;
  }
  let matchesRingClass = false;
  rule.prelude.children.forEach((selector) => {
    if (classesOfSubject(selector).some((name) => paddedInsetRings.has(name))) {
      matchesRingClass = true;
    }
  });
  if (!matchesRingClass) {
    return;
  }
  if (paddingItem !== undefined && paddingItem.data.type === 'Declaration') {
    const match = /^([\d.]+)px$/i.exec(valueOf(paddingItem.data).trim());
    if (match === null || Number(match[1]) < ring.width) {
      return;
    }
    const remaining = Math.round((Number(match[1]) - ring.width) * 100) / 100;
    declarations.insert(declarations.createItem(declarationOf(['padding', `${remaining}px`])), paddingItem);
    declarations.remove(paddingItem);
  }
  declarations.insert(declarations.createItem(declarationOf(['border', `${ring.width}px solid ${ring.color}`])), shadowItem);
  declarations.remove(shadowItem);
}

/**
 * The columns and rows that a class of their own gives, which may stand beside the one that makes the grid:
 *
 *     .grid { display: grid }  .two { grid-template-columns: 1fr 1fr }  .bars { grid-template-rows: auto 1fr }
 *
 * No rule says that one element has both, and `.grid` alone is a column of flexbox. So what needs a grid says that it is
 * one, and of the rows of a column the page is told.
 */
function joinLooseTracks(ast: CssNode, heights: Map<string, string>, noteTracks: (rule: Rule, media: string, tracks: RowShares['tracks']) => void): void {
  const rules = rulesIn(ast);
  const grids = rules.filter(({ said }) => said.get('display') === 'grid');
  const loose = grids.length === 0 ? [] : rules.filter((rule) => (
    !rule.said.has('display') && [...rule.said.keys()].some((name) => /^grid-(?:template|auto)/.test(name)) && !grids.some((grid) => isRelated(rule, grid))
  ));
  for (const rule of loose) {
    const rows = rule.said.get('grid-template-rows');
    const tracks = rows === undefined ? undefined : sharesOf(rows, true, heights);
    if (tracks === null || needsGrid(rule) || (rule.said.has('grid-template-columns') && !isOneColumn(rule))) {
      rule.block.appendData(declarationOf(['display', 'grid']));
    } else if (tracks !== undefined) {
      noteTracks(rule.rule, rule.media, tracks);
    }
  }
}

/** Whether an element of one may be one of the other. */
function isRelated(one: ReadRule, other: ReadRule): boolean {
  return isAlso(one.subjects, other.subjects) || isAlso(other.subjects, one.subjects);
}

/** What says where the things in a grid stand. */
const PLACES = ['align-items', 'justify-items', 'align-content', 'justify-content'] as const;

/**
 * A grid that no rule gives columns or rows, said as a column of flexbox, which looks the same:
 *
 *     .card { display: grid; gap: 8px }   →   .card { gap: 8px; display: flex; flex-direction: column }
 *
 * Lynx's grid works out how tall a row is before it knows how wide its column is. A text that takes two lines then has
 * the room of one, and the next thing is written over it. Nor does it place a text, as `place-items: center` asks: it
 * makes it as big as its cell.
 *
 * One that may have things over one another stays a grid (`rowPlaces`). One with a height, which its rows share, is for
 * `stackSingleColumns`, unless it says where they stand. And so is one that gets columns in some window.
 */
function stackPlainGrids(ast: CssNode, overlays: RowPlaces, noteStack: NoteStack): void {
  const rules = rulesIn(ast);

  for (const grid of rules.filter(({ said }) => said.get('display') === 'grid')) {
    const same = rules.filter((rule) => rule === grid || isRelated(rule, grid));
    const hasTracks = same.some(({ said }) => [...said.keys()].some((name) => /^grid-(?:template|auto)/.test(name)));
    const isOverlay = overlays.within.some((classes) => grid.subjects.some((subject) => classes.every((name) => subject.includes(name))));
    const isPlaced = PLACES.some((name) => grid.said.has(name));
    if (hasTracks || isOverlay || (!isPlaced && (overlays.anywhere || same.some(isMoreThanAStack)))) {
      continue;
    }

    stackPlainGrid(grid);
    noteStack(grid.rule, grid.media, true);
    if (!same.some(({ said }) => said.has('flex-direction'))) {
      // Where another rule makes it a flexbox, that is a row still.
      for (const { said, block } of same.filter((rule) => rule !== grid && /flex$/.test(rule.said.get('display') ?? ''))) {
        if (!said.has('flex-direction')) {
          block.appendData(declarationOf(['flex-direction', 'row']));
          (said as Map<string, string>).set('flex-direction', 'row');
        }
      }
    }
  }
}

function stackPlainGrid({ said, block }: ReadRule): void {
  const pairs: Pair[] = [['display', 'flex'], ['flex-direction', 'column']];
  if (PLACES.some((name) => said.has(name))) {
    const across = said.get('justify-items') ?? said.get('justify-content') ?? 'stretch';
    const down = said.get('align-content') ?? said.get('align-items') ?? 'flex-start';
    pairs.push(['align-items', across], ['justify-content', down === 'stretch' ? 'flex-start' : down]);
  }
  for (const name of ['display', ...PLACES]) {
    takeDeclaration(block, name);
  }
  pairs.forEach((pair) => block.appendData(declarationOf(pair)));
}

/** One column that takes all the room there is. */
const ONE_COLUMN = /^(?:1fr|100%|minmax\(0(?:px)?,\s*1fr\))$/;

/** What has a grid of one column share its height among its children, and not only stand them one below the other. */
const MORE_THAN_A_STACK = /^(?:height|min-height|max-height|flex|grid-template-(?:rows|areas)|grid-auto-.+|align-content)$/;

function isMoreThanAStack({ said }: ReadRule): boolean {
  return [...said].some(([name, value]) => MORE_THAN_A_STACK.test(name) && !/^(?:0(?:px)?|auto|none|0 0 auto)$/.test(value));
}

/** Whether a rule asks for what no column of flexbox does: named places, or rows and columns as they come. */
function needsGrid({ said }: ReadRule): boolean {
  return [...said].some(([name, value]) => /^grid-(?:template-areas|auto-.+)$/.test(name) && !/^(?:auto|none|row)$/.test(value));
}

/** `position: sticky`, as it is written for Lynx: its own on a phone, and none on the desktop (`lynx/layout/sticky.ts`). */
const STICKY = 'var(--aw-sticky, relative)';

/** Whether a rule makes its element a layer of its own to Lynx, as a `transform` and an `opacity` do. */
function makesLayer({ said }: ReadRule): boolean {
  return isLayerBy('transform', said.get('transform') ?? '') || isLayerBy('opacity', said.get('opacity') ?? '');
}

/** Whether an element is a layer of its own with this `transform` or `opacity`. */
function isLayerBy(property: string, value: string): boolean {
  return property === 'transform' ? !/^(?:none)?$/.test(value) : !/^(?:1(?:\.0*)?|100%)?$/.test(value);
}

/** What has Lynx on Android make a view of its own of a box that it otherwise draws into the one around it. */
const MAKES_VIEW = ['box-shadow', 'outline', 'filter', 'visibility', 'clip-path', 'transform-origin'];

function makesView({ said }: ReadRule): boolean {
  return MAKES_VIEW.some((property) => said.has(property));
}

/**
 * Have a box that is a layer in some state, as `.search.focused { transform: translateY(-2px) }` makes it, be one always.
 *
 * Lynx hangs an element with a `z-index` in the nearest layer around it. As a box becomes one, all such elements in it
 * are moved there, and moved out again after. On Android a moved text field loses the keyboard: a search field whose box
 * was lifted a little by the focus took no letter. So on a phone the box has a `transform` from the start, which moves
 * nothing (`--aw-steady`, `lynx/layout/sticky.ts`).
 *
 * A box that gets a shadow or an outline in some state becomes a view of its own the first time, and what is in it is
 * moved there too. Naming the middle it has anyway, with `transform-origin`, makes it one from the start.
 *
 * The state may also be of something around the box, as for a page in `html[data-navigating] #main { opacity: .7 }`. Lynx
 * draws a `transition` of the `opacity` without looking at what else that changes, and in a box with nothing to draw it
 * leaves the elements with a `z-index` where they were. So a page faded while the next one loaded, and its filter bar did
 * not, until the page was a layer from the start. What is `position: fixed` in it stays in the window (`lynx/layout/fixed.ts`).
 */
function steadyLayers(ast: CssNode): void {
  const rules = rulesIn(ast);
  for (const state of rules.filter((rule) => makesLayer(rule) || makesView(rule))) {
    const toLayer = makesLayer(state);
    state.subjects.forEach((_names, at) => {
      const own = rules.filter((rule) => (
        (rule.media === '' || rule.media === state.media) && rule.subjects.some((_classes, index) => isWithoutState(state, at, rule, index))
      ));
      // A `transform` does for both.
      const isSteady = own.some((rule) => rule.said.has('transform') || (!toLayer && makesView(rule)));
      if (isSteady) {
        return;
      }

      const box = own[0] ?? (toLayer ? ruleWithoutState(state, at) : undefined);
      if (box === undefined) {
        return;
      }
      const [property, value] = toLayer ? ['transform', 'var(--aw-steady, none)'] : ['transform-origin', '50% 50%'];
      box.block.prependData(declarationOf([property!, value!]));
      // The next state of the same box finds it done.
      (box.said as Map<string, string>).set(property!, '');
      if (own.length === 0) {
        rules.push(box);
      }
    });
  }
}

/**
 * Whether `rule`, by its selector `index`, is for the element that selector `at` of `state` is for, and also when that is
 * not in its state: `.search` for `.search.focused`, and `.menu .panel` for `.menu.open .panel`.
 */
function isWithoutState(state: ReadRule, at: number, rule: ReadRule, index: number): boolean {
  const [classes, names] = [state.subjects[at]!, rule.subjects[index]!];
  if (!names.some(isForFew) || !names.every((name) => classes.includes(name))) {
    return false;
  }
  if (names.length < classes.length) {
    return true;
  }
  const [around, needed] = [state.arounds[at]!, rule.arounds[index]!.flat()];
  return isStateAround(around)
    && needed.length < around.flat().length
    && needed.every((name) => around.some((part) => part.includes(name)));
}

/**
 * Whether a class is for some elements the app chose, by a class, an id or an attribute. That of a tag or a component is
 * for all of them, but of `<main>` a page has one.
 */
function isForFew(name: string): boolean {
  return !name.startsWith('aw-') || name.startsWith(ATTRIBUTE_CLASS_PREFIX) || name.startsWith(ID_CLASS_PREFIX) || name === tagClass('main');
}

/**
 * Whether what stands around an element says that something is in a state, as in `[data-navigating] #main` and
 * `.menu.open .panel`. A class alone, as in `.hero .photo`, says where the element is, which does not change.
 */
function isStateAround(around: readonly (readonly string[])[]): boolean {
  return around.some((part) => (
    part.some((name) => name.startsWith('aw-') && !TAG_CLASSES.has(name) && !name.startsWith(ID_CLASS_PREFIX))
    || new Set(part.filter((name) => !name.startsWith('aw-'))).size > 1
  ));
}

/**
 * A new rule for the box that selector `at` of `state` is for, without the state it is in. It stands before that one.
 * Undefined where that would be for many elements, as all of a tag are.
 */
function ruleWithoutState(state: ReadRule, at: number): ReadRule | undefined {
  const names = state.subjects[at]!;
  const selector = state.rule.prelude.type === 'SelectorList' ? state.rule.prelude.children.toArray()[at] : undefined;
  if (selector?.type !== 'Selector' || !isStateAround(state.arounds[at]!) || !names.some(isForFew)) {
    return undefined;
  }
  const parts = selector.children.toArray();
  const subject = parts.slice(parts.findLastIndex((part) => part.type === 'Combinator') + 1);
  if (subject.some((part) => part.type !== 'ClassSelector')) {
    return undefined;
  }

  const block = new List<CssNode>();
  const own: CssNode = { type: 'Selector', children: new List<CssNode>().fromArray(subject.map((part) => ({ ...part }))) };
  const rule: Rule = {
    type: 'Rule',
    prelude: { type: 'SelectorList', children: new List<CssNode>().fromArray([own]) },
    block: { type: 'Block', children: block },
  };
  state.list.insertData(rule, state.item);
  return { said: new Map(), subjects: [names], arounds: [[]], block, media: state.media, rule, item: state.item, list: state.list };
}

/** A rule as it is read to compare it with others: what it says, and the classes of the elements it is for. */
interface ReadRule {
  readonly said: ReadonlyMap<string, string>;
  readonly subjects: readonly (readonly string[])[];
  /** For each of those, the classes on the elements it has to stand in (`classesAround`). */
  readonly arounds: readonly (readonly (readonly string[])[])[];
  readonly item: ListItem<CssNode>;
  readonly list: List<CssNode>;
  readonly block: List<CssNode>;
  /** The condition of the `@media` it is in, or ''. */
  readonly media: string;
  readonly rule: Rule;
}

function rulesIn(ast: CssNode): ReadRule[] {
  const rules: ReadRule[] = [];
  walk(ast, {
    visit: 'Rule',
    enter(rule, item, list) {
      const media = this.atrule?.name === 'media' && this.atrule.prelude !== null ? generate(this.atrule.prelude) : '';
      if (rule.prelude.type === 'SelectorList' && item !== null && list !== null) {
        const said = new Map(rule.block.children.toArray().flatMap((node) => (
          node.type === 'Declaration' ? [[node.property, valueOf(node)] as const] : []
        )));
        const selectors = rule.prelude.children.toArray();
        rules.push({
          said,
          subjects: selectors.map(classesOfSubject),
          arounds: selectors.map(classesAround),
          item,
          list,
          block: rule.block.children,
          media,
          rule,
        });
      }
    },
  });
  return rules;
}

/** Whether an element of `one` may be one of `other` too: `.cards.wide` is a `.cards`. */
function isAlso(one: ReadRule['subjects'], other: ReadRule['subjects']): boolean {
  return one.some((classes) => other.some((needed) => needed.length > 0 && needed.every((name) => classes.includes(name))));
}

/**
 * A sticky element without a `z-index` gets one. In a browser it lies over what scrolls by under it anyway. On the
 * desktop it is an ordinary element here (`lynx/layout/sticky.ts`), which would lie under what comes after it.
 */
function raiseSticky(ast: CssNode): void {
  const rules = rulesIn(ast);
  for (const sticky of rules.filter(({ said }) => said.get('position') === STICKY)) {
    const levels = rules.filter(({ said, subjects }) => said.has('z-index') && (isAlso(sticky.subjects, subjects) || isAlso(subjects, sticky.subjects)));
    // `auto` and 0 are none to Lynx.
    if (!levels.some(({ said }) => !/^(?:auto|0)$/.test(said.get('z-index')!))) {
      takeDeclaration(sticky.block, 'z-index');
      sticky.block.appendData(declarationOf(['z-index', '1']));
    }
  }
}

/**
 * A grid of one column, said as a column of flexbox. Phones have most of an app's grids like that:
 *
 *     .cards { display: grid; grid-template-columns: 1fr; @700 { grid-template-columns: 1fr 1fr; } }
 *
 * Lynx's grid works out how tall such a row is before it knows how wide its column is. A picture then counts with its
 * own width, not the one it is shown with, and leaves hundreds of empty pixels below it. In flexbox it does not.
 *
 * A rule for the same elements that asks for several columns, as the one for wide windows does, makes it a grid again. A
 * grid that says nothing of its columns until the window is wide has one column until then.
 *
 * `align-items` is down a grid's row, and across a column of flexbox. So what any of the rules says of it goes to the
 * ones that make a grid, and out of the others, where it would push each child to the start and leave it narrow.
 *
 * One with a height, as the box around a whole page has, shares it among its rows (`css-rows.ts`). It must not stay a
 * grid either. Lynx measures what is in a grid once without a width, and of a box in it with a `max-width` in percent it
 * keeps what that came to: a chat's message then was as wide as its words, had a gap above it, and grew as it was drawn
 * again.
 *
 * The heights of the rows that have one of their own go to `heights`, each by its class.
 */
function stackSingleColumns(ast: CssNode, heights: Map<string, string>, noteStack: NoteStack): void {
  const rules = rulesIn(ast);
  const grids = new Map<string, OneColumnGrid | null>();
  const gridOf = (subject: readonly string[]) => {
    const name = subject.join(' ');
    if (!grids.has(name)) {
      grids.set(name, oneColumnGrid(subject, rules, heights));
    }
    return grids.get(name)!;
  };

  for (const grid of rules.filter(({ said }) => said.get('display') === 'grid')) {
    for (const subject of grid.subjects) {
      const found = gridOf(subject);
      if (found === null) {
        continue;
      }
      const { same, columns, shares } = found;
      // Without columns of its own at first, the rule that makes it a grid is the one to make it a stack.
      const isUnsaid = found.isUnsaid && grid.media === '' && grid.subjects.every((one) => gridOf(one)?.isUnsaid === true);
      const makers = isUnsaid ? [grid, ...columns] : columns;
      const placesRows = shares !== undefined && same.some(({ said }) => said.has('align-content'));
      for (const rule of makers) {
        const isStack = isOneColumn(rule) || (isUnsaid && rule === grid);
        noteStack(rule.rule, rule.media, isStack, isStack ? shares?.get(rule) : shares && false);
        const pairs: Pair[] = isStack
          ? [['display', 'flex'], ['flex-direction', 'column'], ['align-items', placeThere(rule, 'justify-items', same)]]
          : [['display', 'grid'], ['align-items', placeThere(rule, 'align-items', same)]];
        if (placesRows) {
          pairs.push(['justify-content', placeThere(rule, isStack ? 'align-content' : 'justify-content', same)]);
        }
        for (const [property] of pairs) {
          takeDeclaration(rule.block, property);
        }
        pairs.forEach((pair) => rule.block.appendData(declarationOf(pair)));
      }
      if (isUnsaid || columns.some(isOneColumn)) {
        // The rules that only name its rows, as one for a high window does.
        for (const [rule, rows] of shares ?? []) {
          if (!makers.includes(rule) && rule.said.get('display') !== 'grid') {
            noteStack(rule.rule, rule.media, undefined, rows);
          }
        }
      }

      // The other rules that count whenever the element is there, if they are for no other grid.
      const others = same.filter((rule) => !columns.includes(rule) && !(isUnsaid && rule === grid) && isAlso([subject], rule.subjects));
      for (const rule of others.filter(({ subjects }) => subjects.every((one) => gridOf(one) !== null))) {
        const isGridThere = rule.media !== ''
          && columns.some((one) => !isOneColumn(one) && (one.media === rule.media || startsBefore(one.media, rule.media)));
        if (!isGridThere) {
          takeDeclaration(rule.block, 'align-items');
        }
      }
    }
  }
}

/** The rules of a grid that has one column in some window. */
interface OneColumnGrid {
  /** All rules for its elements. */
  readonly same: readonly ReadRule[];
  /** Those that say its columns. */
  readonly columns: readonly ReadRule[];
  /** Whether it has one column at first only because no rule says how many. */
  readonly isUnsaid: boolean;
  /** What its rows take of its height, by the rules that are to say so, where it has one to share. */
  readonly shares: ReadonlyMap<ReadRule, RowShares> | undefined;
}

/** The elements with these classes as such a grid, or null when they are none, or more than a stack. */
function oneColumnGrid(subject: readonly string[], rules: readonly ReadRule[], heights: Map<string, string>): OneColumnGrid | null {
  const same = rules.filter(({ subjects }) => isAlso(subjects, [subject]));
  const columns = same.filter(({ said }) => said.has('grid-template-columns'));
  const isUnsaid = !columns.some((rule) => rule.media === '' && isAlso([subject], rule.subjects));
  if (!isUnsaid && !columns.some(isOneColumn)) {
    return null;
  }

  // What a rule says for a window where it has several columns, or beside a class that gives it those, is said of a grid.
  // Not what one says that always counts: another then only gives it one column in narrow windows.
  const countsInStack = (rule: ReadRule) => !columns.some((one) => (
    !isOneColumn(one) && (rule.media === ''
      ? one === rule && !isAlso([subject], rule.subjects)
      : one.media === rule.media || startsBefore(one.media, rule.media))
  ));
  const there = same.filter(countsInStack);
  if (there.some(needsGrid)) {
    return null;
  }
  if (!there.some(isMoreThanAStack)) {
    // `stackPlainGrids` has been over those that no rule gives columns.
    return columns.length === 0 ? null : { same, columns, isUnsaid, shares: undefined };
  }
  if (mayOverlap(subject, rules.filter(countsInStack))) {
    return null;
  }
  const makers = same.filter((rule) => isOneColumn(rule) || (isUnsaid && rule.media === '' && rule.said.get('display') === 'grid'));
  const shares = rowShares(makers, there, heights);
  return shares === null ? null : { same, columns, isUnsaid, shares };
}

function isOneColumn({ said }: ReadRule): boolean {
  return ONE_COLUMN.test(said.get('grid-template-columns') ?? '');
}

/** What `property` is where `rule` counts: what the last of the rules that count there too says of it. */
function placeThere(rule: ReadRule, property: (typeof PLACES)[number], same: readonly ReadRule[]): string {
  const there = same.filter((one) => (
    one.said.has(property) && (one === rule || ((one.media === '' || one.media === rule.media) && isAlso(rule.subjects, one.subjects)))
  ));
  return there.at(-1)?.said.get(property) ?? 'stretch';
}

/** Whether one `@media` counts from a narrower window on than another. */
function startsBefore(one: string, other: string): boolean {
  const [from, otherFrom] = [one, other].map((media) => {
    const [, size, unit] = /(?:min-width\s*:|\bwidth\s*>=)\s*([\d.]+)(px|r?em)/.exec(media) ?? [];
    return size === undefined ? undefined : Number(size) * (unit === 'px' ? 1 : 16);
  });
  return from !== undefined && otherFrom !== undefined && from <= otherFrom;
}

/** Take what a rule says of `property` out of it. */
function takeDeclaration(declarations: List<CssNode>, property: string): void {
  declarations.forEach((node, item) => {
    if (node.type === 'Declaration' && node.property === property) {
      declarations.remove(item);
    }
  });
}

/** As many columns as fit, each at least so wide: `repeat(auto-fill, minmax(84px, 1fr))`. */
const AS_MANY_AS_FIT = /^repeat\(\s*auto-(fill|fit)\s*,\s*minmax\(\s*(?:min\(\s*100%\s*,\s*)?([\d.]+)(px|rem)\s*\)?\s*,\s*1fr\s*\)\s*\)$/;

/**
 * Lynx has no `:is()`, which nested rules become when several stand around several:
 *
 *     .field { :is(input, textarea) { … } }   →   .field input, .field textarea
 *
 * So each choice is written out as a selector of its own.
 */
function writeOutChoices(ast: CssNode): void {
  walk(ast, {
    visit: 'SelectorList',
    leave(list: CssNode) {
      if (list.type !== 'SelectorList') {
        return;
      }
      list.children.forEach((selector, item) => {
        const written = choicesOf(selector);
        if (written.length > 1 || written[0] !== selector) {
          written.forEach((one) => list.children.insert(list.children.createItem(one), item));
          list.children.remove(item);
        }
      });
    },
  });
}

/** The selectors that one with an `:is()` in it stands for. The compiler's own `:where()`, for its scopes, is no such choice. */
function choicesOf(selector: CssNode): CssNode[] {
  const parts = selector.type === 'Selector' ? selector.children.toArray() : [];
  const at = parts.findIndex((part) => part.type === 'PseudoClassSelector' && part.name === 'is');
  const choice = parts[at];
  if (choice?.type !== 'PseudoClassSelector') {
    return [selector];
  }
  const list = choice.children?.first;
  if (list?.type !== 'SelectorList') {
    return [selector];
  }
  return list.children.toArray().flatMap((one) => {
    const chosen = one.type === 'Selector' ? one.children.toArray() : [];
    // What is written beside the choice belongs to the last element of it: `:is(.a .b).c` is `.a .b.c`.
    // A tag has to stand first in its element: `.c:is(button)` is `button.c`.
    const begins = parts.slice(0, at).findLastIndex((part) => part.type === 'Combinator') + 1;
    const beside = parts.slice(begins, at);
    const [first, ...others] = chosen;
    const joined = first?.type === 'TypeSelector' ? [first, ...beside, ...others] : [...beside, ...chosen];
    const written: CssNode = { type: 'Selector', children: new List<CssNode>().fromArray([...parts.slice(0, begins), ...joined, ...parts.slice(at + 1)]) };
    return choicesOf(written);
  });
}

/** The sides of a box, in the order that `margin` names them. */
const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/**
 * `margin: 0 -20px 56px`, side by side. Lynx's packager saves the space before the minus, which leaves `0-20px`, and
 * Lynx itself then reads something else.
 */
function marginsBySide(declarations: List<CssNode>): void {
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration' || node.property !== 'margin') {
      return;
    }
    const values = valueOf(node).replace(/(?<=[\da-z%])(?=-\.?\d)/gi, ' ').trim().split(/\s+/);
    if (!values.some((value, index) => index > 0 && value.startsWith('-')) || values.some((value) => value.includes('('))) {
      return;
    }
    const [top, right = top, bottom = top, left = right] = values;
    [top, right, bottom, left].forEach((value, index) => {
      declarations.insert(declarations.createItem(declarationOf([`margin-${SIDES[index]!}`, value!])), item);
    });
    declarations.remove(item);
  });
}

/** What gives an element a size or an edge of its own. */
const BOX_PROPERTY = /^(?:padding|border|width|height|min-width|min-height|background-image|box-shadow|margin|transform|aspect-ratio)(?!-(?:color|collapse))/;

/** Note a rule that says whether the page itself is light or dark: `:root[data-theme='dark'] { color-scheme: dark }`. */
function noteScheme(rule: Rule, media: string, notes: CssNotes): void {
  const said = rule.block.children.toArray().findLast((node) => node.type === 'Declaration' && node.property === 'color-scheme');
  const scheme = said?.type === 'Declaration' ? /^(?:only )?(dark|light)$/.exec(valueOf(said))?.[1] : undefined;
  if (scheme === undefined || rule.prelude.type !== 'SelectorList') {
    return;
  }
  const on = /prefers-color-scheme:\s*(dark|light)/.exec(media)?.[1];
  rule.prelude.children.forEach((selector) => {
    const parts = selector.type === 'Selector' ? selector.children.toArray() : [];
    const isPage = parts.some((part) => (part.type === 'PseudoClassSelector' && part.name === 'root') || (part.type === 'TypeSelector' && part.name === 'page'));
    if (isPage && !parts.some((part) => part.type === 'Combinator')) {
      notes.schemes.push({ classes: classesIn(parts), ...(on === undefined ? {} : { on: on as 'dark' | 'light' }), scheme: scheme as 'dark' | 'light' });
    }
  });
}

/** Where the margins a declaration gives put a box across. Undefined where they say nothing of it. */
function acrossBy(property: string, value: string): StyleHint['across'] {
  if (property === 'margin') {
    const [top, right = top, , left = right] = value.split(/\s+/);
    return left !== 'auto' ? 'start' : right === 'auto' ? 'center' : 'end';
  }
  if (property === 'margin-inline') {
    return value === 'auto' ? 'center' : 'start';
  }
  return property === 'margin-left' && value === 'auto' ? 'end' : undefined;
}

/** Note custom properties and `color` set on `:root` or `page` so `var(--x)` SVG colors follow the active theme. */
function notePageVars(rule: Rule, media: string, notes: CssNotes): void {
  if (rule.prelude.type !== 'SelectorList') {
    return;
  }
  const declarations: { readonly name: string; readonly value: string }[] = [];
  let pageColor: { readonly value: string; readonly important: boolean } | undefined;
  rule.block.children.forEach((node) => {
    if (node.type !== 'Declaration') {
      return;
    }
    if (node.property.startsWith('--')) {
      declarations.push({ name: node.property, value: valueOf(node).trim() });
    } else if (node.property === 'color') {
      const value = valueOf(node).trim();
      if (value !== 'inherit' && !/^currentcolor$/i.test(value)) {
        pageColor = { value, important: node.important !== false && node.important !== undefined };
      }
    }
  });
  if (declarations.length === 0 && pageColor === undefined) {
    return;
  }
  rule.prelude.children.forEach((selector) => {
    if (isForPage(selector)) {
      const classes = classesOfSubject(selector);
      for (const { name, value } of declarations) {
        notes.vars?.push({ classes, ...(media === '' ? {} : { media }), name, value });
      }
      if (pageColor !== undefined) {
        notes.colors?.push({
          classes: ['aw-page', ...classes],
          ...(media === '' ? {} : { media }),
          color: pageColor.value,
          ...(pageColor.important ? { important: true } : {}),
        });
      }
    }
  });
}

/** Whether a selector is about the page itself: `:root`, `html`, `body.wide`. */
function isForPage(selector: CssNode): boolean {
  const parts = selector.type === 'Selector' ? selector.children.toArray() : [];
  const subject = parts.slice(parts.findLastIndex((part) => part.type === 'Combinator') + 1);
  return subject.some((part) => (part.type === 'PseudoClassSelector' && part.name === 'root') || (part.type === 'TypeSelector' && part.name === 'page'));
}

/**
 * Whether a selector is about something that a browser has in an element, and not about the element:
 * `input::-webkit-search-cancel-button { display: none }` hides the cross in a search field, and not the field.
 */
function isForPart(selector: CssNode): boolean {
  return selector.type === 'Selector' && selector.children.toArray().some(({ type }) => type === 'PseudoElementSelector');
}

/** Note the variables a rule sets on elements in the page, as far as the page has to know them (`ScopedVars`). */
function noteScopedVars(rule: Rule, media: string, { asked, notes }: CssContext): void {
  if (asked.size === 0) {
    return;
  }
  const vars: Record<string, string> = {};
  rule.block.children.forEach((node) => {
    if (node.type === 'Declaration' && asked.has(node.property)) {
      vars[node.property] = valueOf(node).trim();
    }
  });
  if (Object.keys(vars).length > 0) {
    notes.scopedVars?.push(...placementsOf(rule, media).map((placement) => ({ ...placement, vars })));
  }
}

/** Transient pointer/focus pseudo-classes that never apply to an element's resting layout or icon color. */
const TRANSIENT_PSEUDOS = new Set(['hover', 'active', 'focus', 'focus-visible', 'focus-within']);

function isTransientSelector(selector: CssNode): boolean {
  if (selector.type !== 'Selector') {
    return false;
  }
  return selector.children.toArray().some((part) => part.type === 'PseudoClassSelector' && TRANSIENT_PSEUDOS.has(part.name));
}

/** Note what a rule says of how its elements are built. */
function noteHints(rule: Rule, media: string, { notes, placesOwn, stays }: CssContext): void {
  const hint: { -readonly [Key in keyof StyleHint]?: StyleHint[Key] } = {};
  let color: { readonly value: string; readonly important: boolean } | undefined;
  rule.block.children.forEach((node) => {
    if (node.type !== 'Declaration') {
      return;
    }
    const value = valueOf(node);
    if (stays && /^(?:opacity|transform)$/.test(node.property)) {
      hint.layer = hint.layer === true || isLayerBy(node.property, value);
      if (!hint.layer && !notes.hints.some(({ layer }) => layer === true)) {
        // Said only where it takes back what another rule may have said.
        delete hint.layer;
      }
    }
    const across = acrossBy(node.property, value);
    if (across !== undefined && (across !== 'start' || node.property !== 'margin' || value !== '0')) {
      hint.across = across;
    }
    if (node.property === 'width' && value !== 'auto') {
      hint.wide = true;
    }
    if (node.property === 'height' && value !== 'auto') {
      hint.tall = true;
      hint.full = value === '100%';
      if (!hint.full && !notes.hints.some(({ full }) => full === true)) {
        // Said only where it takes back what another rule may have said.
        delete hint.full;
      }
    }
    if (node.property === 'min-height') {
      hint.heightAtLeast = parseFloat(value) > 0;
    }
    if (node.property === 'aspect-ratio') {
      const [, across, down = '1'] = /^([\d.]+)(?:\s*\/\s*([\d.]+))?$/.exec(value) ?? [];
      hint.ratio = across === undefined ? false : Number(across) / Number(down);
    }
    if (node.property === 'display') {
      if (value === 'none') {
        hint.display = 'none';
      } else {
        const inline = value.startsWith('inline');
        if (/grid$/.test(value)) {
          hint.grid = true;
        }
        hint.display = /flex|grid/.test(value) ? (inline ? 'inline-flex' : 'flex') : inline ? 'inline' : 'block';
        if (value === 'inline-block') {
          hint.boxed = true;
        }
        if (value === 'list-item') {
          hint.marker = true;
        }
      }
    } else if (placesOwn && /^(?:align|justify|place)-(?:self|items)$/.test(node.property)) {
      const [down, across = down] = value.split(/\s+/);
      const isSelf = node.property.endsWith('self');
      if (!node.property.startsWith('align')) {
        hint[isSelf ? 'self' : 'items'] = across;
      }
      if (isSelf && !node.property.startsWith('justify') && down !== 'auto') {
        hint.selfDown = down!;
      }
    } else if (node.property === 'grid-row' && /^[1-9]/.test(value)) {
      hint.row = parseInt(value, 10);
    } else if (/^list-style(?:-type)?$/.test(node.property) && /\bnone\b/.test(value)) {
      hint.marker = false;
    } else if (node.property === 'position' && value !== 'static') {
      hint.layered = true;
      if (/absolute|fixed/.test(value)) {
        hint.apart = true;
      }
      if (value === 'fixed') {
        hint.fixed = true;
      }
      hint.sticky = /^(?:-webkit-)?sticky$/.test(value);
      if (!hint.sticky && !notes.hints.some(({ sticky }) => sticky === true)) {
        // Said only where it takes back what another rule may have said.
        delete hint.sticky;
      }
    } else if (node.property === 'flex-direction' || node.property === 'flex-flow') {
      hint.column = value.includes('column');
      if (!hint.column && !notes.hints.some(({ column }) => column === true)) {
        // A row is what it is without.
        delete hint.column;
      }
    } else if (node.property === 'top') {
      const [, size, unit] = /^(-?[\d.]+)(px|rem)?$/.exec(value) ?? [];
      if (size !== undefined && Number(size) !== 0) {
        hint.top = Number(size) * (unit === 'rem' ? 16 : 1);
      }
    } else if (node.property === 'z-index' && value !== 'auto') {
      hint.zIndex = true;
      if (/^-?\d+$/.test(value)) {
        hint.level = Number(value);
      }
    } else if (node.property === 'color' && value !== 'inherit' && value !== 'currentColor' && value !== 'currentcolor') {
      color = { value: value.trim(), important: node.important !== false && node.important !== undefined };
    } else if (/^overflow(?:-[xy])?$/.test(node.property) && /auto|scroll/.test(value)) {
      hint.scroll = node.property === 'overflow-x' ? 'x' : 'y';
    } else if (node.property === 'text-align') {
      hint.align = value;
    } else if (node.property === 'grid-template-columns') {
      const [, sort, least, unit] = AS_MANY_AS_FIT.exec(value) ?? [];
      // None for a rule that asks for other columns, as in wide windows: it takes back what the first said.
      hint.columns = least === undefined ? null : { least: Number(least) * (unit === 'px' ? 1 : 16), ...(sort === 'fit' ? { stretch: true } : {}) };
      if (least === undefined && !notes.hints.some(({ columns }) => columns !== undefined)) {
        delete hint.columns;
      }
    } else if (/^(?:gap|column-gap)$/.test(node.property)) {
      const [first, across = first] = value.split(/\s+/);
      const [, size, unit] = /^([\d.]+)(px|rem)?$/.exec(across!) ?? [];
      if (size !== undefined) {
        hint.gap = Number(size) * (unit === 'rem' ? 16 : 1);
      }
    } else if (node.property === 'text-transform') {
      hint.letters = value;
    } else if (/^(?:-webkit-)?appearance$/.test(node.property) && value === 'none') {
      hint.plain = true;
    } else if (node.property === 'object-fit') {
      hint.fit = value;
    } else if (/^padding(?:-top|-bottom|-block)?$/.test(node.property) && !value.includes('(')) {
      const [above = '0px', , below = above] = value.split(/\s+/);
      if (node.property !== 'padding-bottom') {
        hint.padTop = above;
      }
      if (node.property !== 'padding-top') {
        hint.padBottom = node.property === 'padding-bottom' ? above : below;
      }
      if (!/^(?:0(?:px)?\s*)+$/.test(value)) {
        hint.boxed = true;
      }
    } else if (BOX_PROPERTY.test(node.property) && !/^(?:0(?:px)?|none|static|relative|auto)$/.test(value)) {
      hint.boxed = true;
    }
  });
  const full = rule.block.children.toArray().filter((node) => (
    node.type === 'Declaration' && /^(?:width|height)$/.test(node.property) && valueOf(node) === '100%'
  ));
  if (full.length === 2) {
    hint.fills = true;
  }
  if (hint.items !== undefined && hint.grid === true) {
    // The rule itself comes to say it, as `align-items`.
    hint.items = '';
  }
  if (rule.prelude.type !== 'SelectorList') {
    return;
  }
  const hasHint = Object.keys(hint).length > 0;
  if (!hasHint && color === undefined) {
    return;
  }
  if (hasHint) {
    pushHint(rule, media, hint, notes);
  }
  for (const placement of color === undefined ? [] : placementsOf(rule, media)) {
    notes.colors?.push({ ...placement, color: color!.value, ...(color!.important ? { important: true } : {}) });
  }
}

/** The elements a rule is for, by each of its selectors, as the notes tell them. */
function placementsOf(rule: Rule, media: string): Pick<StyleHint, 'classes' | 'under' | 'media'>[] {
  const selectors = rule.prelude.type === 'SelectorList' ? rule.prelude.children.toArray() : [];
  return selectors.flatMap((selector) => {
    // What is for the page, `:root[data-theme="dark"]`, is not for an element in it that has the attribute too.
    const classes = isTransientSelector(selector) || isForPage(selector) || isForPart(selector) ? [] : classesOfSubject(selector);
    if (classes.length === 0) {
      return [];
    }
    const under = classesAround(selector);
    return [{ classes, ...(under.length === 0 ? {} : { under }), ...(media === '' ? {} : { media }) }];
  });
}

/** The hints noted for each rule, so that what is found out later goes with them. */
const hintsOfRule = new WeakMap<Rule, StyleHint[]>();

/** Note a hint for a rule's elements. */
function pushHint(rule: Rule, media: string, hint: Omit<StyleHint, 'classes' | 'under' | 'media'>, notes: CssNotes): void {
  const noted = hintsOfRule.get(rule);
  if (noted !== undefined) {
    noted.forEach((one) => Object.assign(one, hint));
    return;
  }
  const hints = placementsOf(rule, media).map((placement) => ({ ...placement, ...hint }));
  hintsOfRule.set(rule, hints);
  notes.hints.push(...hints);
}

/**
 * Lynxtron's `<text>` elements do not inherit `cursor` from their parent `<view>`, so hovering
 * the words inside a clickable element loses the pointer cursor. Emit a sibling cursor-only rule
 * for descendant `<text>` elements whenever a rule declares `cursor`.
 */
function cursorTextRule(rule: Rule): Rule | null {
  if (rule.prelude.type !== 'SelectorList') {
    return null;
  }
  const cursor = rule.block.children.toArray().findLast((node) => node.type === 'Declaration' && node.property === 'cursor');
  if (cursor?.type !== 'Declaration') {
    return null;
  }
  const selectors: string[] = [];
  rule.prelude.children.forEach((selector) => {
    if (selector.type !== 'Selector') {
      return;
    }
    const last = selector.children.last;
    if (last?.type === 'TypeSelector' && last.name === 'text') {
      return;
    }
    selectors.push(`${generate(selector)} text`);
  });
  if (selectors.length === 0) {
    return null;
  }
  return parse(`${selectors.join(', ')} { cursor: ${valueOf(cursor)}; }`, { context: 'rule' }) as Rule;
}

/**
 * Select by a class what stands after another element: `input:checked + .chip` as `.aw-next-0.chip`, and `.a ~ .b` the
 * same way. The page gives the class to each element that has such a one before it (`Flow.markPlaces`).
 *
 * Lynx knows both, but not as an app needs them. It goes by its own elements, where words and boxes in one line have a
 * box around them that the app never wrote, so the two may not stand side by side there. And as an element's classes
 * change it looks again at that element and at what is in it, never at the one after it: a chosen size was not marked.
 */
function siblingsAsClasses(rule: Rule, notes: CssNotes, stylesTags: boolean): void {
  if (rule.prelude.type !== 'SelectorList' || notes.siblings === undefined) {
    return;
  }
  const { siblings } = notes;
  rule.prelude.children.forEach((selector) => {
    if (selector.type !== 'Selector' || !selector.children.some(isSiblingCombinator)) {
      return;
    }
    // From the left, so that in `.a + .b + .c` the second has its class as the third asks for it.
    let done: CssNode[] = [];
    let rest = selector.children.toArray();
    while (rest.length > 0) {
      const at = rest.findIndex(isSiblingCombinator);
      if (at === -1) {
        done.push(...rest);
        break;
      }
      const before = [...done, ...rest.slice(0, at)];
      const begins = before.findLastIndex((part) => part.type === 'Combinator') + 1;
      const asked = classesAsked(before.slice(begins));
      const isAfterAnother = begins > 0 && isSiblingCombinator(before[begins - 1]!);
      if (asked === null || isAfterAnother) {
        // It asks for more than classes, as `:hover` does. Lynx has a try at it.
        done = [...before, rest[at]!];
        rest = rest.slice(at + 1);
        continue;
      }

      const anywhere = (rest[at] as { name: string }).name === '~';
      // Each once: one may stand there more often for its weight.
      const needs = [...new Set(asked.needs)];
      let known = siblings.find((one) => (
        one.anywhere === anywhere && one.needs.join(' ') === needs.join(' ') && one.lacks.join(' ') === asked.lacks.join(' ')
      ));
      if (known === undefined) {
        known = { needs, lacks: asked.lacks, anywhere, className: `aw-next-${siblings.length}` };
        siblings.push(known);
      }
      // As many times as the classes it stands for weigh (`weighClasses`), so the rule wins over the same ones as before.
      const weight = asked.needs.reduce((sum, name) => sum + (stylesTags && !name.startsWith('aw-') ? 3 : 1), 0);
      const marks = Array.from({ length: Math.max(1, weight) }, (): CssNode => ({ type: 'ClassSelector', name: known.className }));
      const after = rest.slice(at + 1);
      const isStar = after[0]?.type === 'TypeSelector' && after[0].name === '*';
      done = before.slice(0, begins);
      rest = [...marks, ...(isStar ? after.slice(1) : after)];
    }
    selector.children = new List<CssNode>().fromArray(done);
  });
}

function isSiblingCombinator(node: CssNode): boolean {
  return node.type === 'Combinator' && /^[+~]$/.test(node.name);
}

/** The classes that `parts` ask of one element, and those it must not have. Null if they ask for anything else. */
function classesAsked(parts: readonly CssNode[]): { readonly needs: string[]; readonly lacks: string[] } | null {
  const needs: string[] = [];
  const lacks: string[] = [];
  for (const part of parts) {
    if (part.type === 'ClassSelector') {
      needs.push(part.name);
    } else if (part.type === 'PseudoClassSelector' && part.name === 'not' && part.children?.first?.type === 'SelectorList') {
      for (const selector of part.children.first.children.toArray()) {
        const [only, ...more] = selector.type === 'Selector' ? selector.children.toArray() : [];
        if (only?.type !== 'ClassSelector' || more.length > 0) {
          return null;
        }
        lacks.push(only.name);
      }
    } else if (part.type !== 'TypeSelector' || part.name !== '*') {
      return null;
    }
  }
  return { needs, lacks };
}

/** Write each of the app's own classes three times, so that it wins over the class of a tag. */
function weighClasses(ast: CssNode): void {
  walk(ast, {
    visit: 'ClassSelector',
    enter(node, item, list) {
      if (item !== null && list !== null && !node.name.startsWith(SCOPE_CLASS_PREFIX) && !node.name.startsWith('aw-')) {
        // Before it, where the walk has been already.
        list.insert(list.createItem({ type: 'ClassSelector', name: node.name }), item);
        list.insert(list.createItem({ type: 'ClassSelector', name: node.name }), item);
      }
    },
  });
}

/**
 * The classes of the element a selector is about: those after its last space, `>` and the like. The class of its
 * component is one of them (`:where([data-aw-s-…])`): two components may each have a `.text` of their own.
 */
function classesOfSubject(selector: CssNode): string[] {
  if (selector.type !== 'Selector') {
    return [];
  }
  const parts = selector.children.toArray();
  const last = parts.findLastIndex((part) => part.type === 'Combinator');
  return classesIn(parts.slice(last + 1));
}

/**
 * The classes on each element a selector's subject has to stand in, from the outside in: the app's own, and those that
 * stand for a tag, an attribute or a state. Without one of them a rule would count everywhere, as the color of
 * `[data-theme] .btn` did for every button. Only a component's scope is left out, as the subject has it too.
 */
function classesAround(selector: CssNode): string[][] {
  const around: string[][] = [];
  let parts: CssNode[] = [];
  for (const part of selector.type === 'Selector' ? selector.children.toArray() : []) {
    if (part.type !== 'Combinator') {
      parts.push(part);
      continue;
    }
    // In `.a + .b`, the first stands beside the second and not around it.
    const classes = /^[+~]$/.test(part.name) ? [] : classesIn(parts).filter((name) => !name.startsWith(SCOPE_CLASS_PREFIX));
    if (classes.length > 0) {
      around.push(classes);
    }
    parts = [];
  }
  return around;
}

/** The class of each tag. An element never changes its tag, so these say nothing of what may change around another. */
const TAG_CLASSES: ReadonlySet<string> = new Set([...HTML_TAGS].map(tagClass));

/**
 * Note the classes by which an element changes the styles of those in it: `dark` in `.dark .card`, and `brand` in
 * `.brand { --accent: teal }`, as a variable counts for all within. A page that rests is out of Lynx's tree, and by these
 * the page knows whether its styles are still right as it returns (`lynx/styles/surroundings.ts`).
 */
function noteSurroundings(rule: Rule, notes: CssNotes): void {
  if (rule.prelude.type !== 'SelectorList' || notes.around === undefined) {
    return;
  }
  const { around } = notes;
  const setsVariable = rule.block.children.some((node) => node.type === 'Declaration' && node.property.startsWith('--'));
  rule.prelude.children.forEach((selector) => {
    const parts = selector.type === 'Selector' ? selector.children.toArray() : [];
    const subject = parts.findLastIndex((part) => part.type === 'Combinator') + 1;
    for (const part of setsVariable ? parts : parts.slice(0, subject)) {
      // One within `:not()` too: `:root:not(.light) .card` changes as `light` comes and goes.
      walk(part, (node) => {
        if (
          node.type === 'ClassSelector' && !node.name.startsWith(SCOPE_CLASS_PREFIX) && !TAG_CLASSES.has(node.name)
          && !around.includes(node.name)
        ) {
          around.push(node.name);
        }
      });
    }
  });
}

/** The classes that a part of a selector asks of one element. Each once, though one may stand there more often for its weight. */
function classesIn(parts: readonly CssNode[]): string[] {
  return [...new Set(parts.flatMap((part) => {
    if (part.type === 'ClassSelector') {
      return [part.name];
    }
    const scope = part.type === 'PseudoClassSelector' && part.name === 'where' ? scopeAttribute(part) : null;
    return scope === null ? [] : [SCOPE_CLASS_PREFIX + scope];
  }))];
}

/** The native counterpart of one simple selector, or null to keep it as written. */
function nativeSelector(node: CssNode, notes: CssNotes): CssNode | null {
  if (node.type === 'PseudoClassSelector' && node.name === 'where') {
    const scope = scopeAttribute(node);
    return scope === null ? null : { type: 'ClassSelector', name: SCOPE_CLASS_PREFIX + scope };
  }

  if (node.type === 'PseudoClassSelector' && node.name === 'disabled') {
    return { type: 'ClassSelector', name: DISABLED_CLASS };
  }

  if (node.type === 'PseudoClassSelector' && /^focus(?:-visible|-within)?$/.test(node.name)) {
    return { type: 'ClassSelector', name: node.name === 'focus-within' ? FOCUS_WITHIN_CLASS : FOCUS_CLASS };
  }

  if (isAriaDisabled(node)) {
    return { type: 'ClassSelector', name: DISABLED_CLASS };
  }

  if (isAttributeEqualTo(node, 'aria-current', 'page')) {
    return { type: 'ClassSelector', name: CURRENT_CLASS };
  }

  if (node.type === 'TypeSelector' && DOCUMENT_ELEMENTS.has(node.name)) {
    return { type: 'TypeSelector', name: 'page' };
  }

  if (node.type === 'TypeSelector' && HTML_TAGS.has(node.name)) {
    return { type: 'ClassSelector', name: tagClass(node.name) };
  }

  if (node.type === 'PseudoClassSelector' && node.name === 'checked') {
    return { type: 'ClassSelector', name: CHECKED_CLASS };
  }

  if (node.type === 'PseudoClassSelector' && /^(?:first|last|nth)-child$/.test(node.name)) {
    const place = generate(node).slice(1);
    if (!notes.places.includes(place)) {
      notes.places.push(place);
    }
    return { type: 'ClassSelector', name: placeClass(place) };
  }

  if (node.type === 'AttributeSelector' && (node.matcher === null || node.matcher === '=') && !node.name.name.startsWith(SCOPE_ATTRIBUTE_PREFIX)) {
    const { name } = node.name;
    const value = node.value === null ? null : node.value.type === 'String' ? node.value.value : node.value.name;
    return { type: 'ClassSelector', name: attributeClass(notes, ATTRIBUTE_CLASS_PREFIX, name, value) };
  }

  return null;
}

/** What the class begins with that stands for an attribute some style selects by, and that for an `id`. */
const ATTRIBUTE_CLASS_PREFIX = 'aw-at-';
const ID_CLASS_PREFIX = 'aw-id-';

/** The class that stands for an attribute, noted for the page, which gives it to the elements that have that. */
function attributeClass({ attributes }: CssNotes, prefix: string, name: string, value: string | null): string {
  let known = attributes.find((attribute) => attribute.name === name && attribute.value === value && attribute.className.startsWith(prefix));
  if (known === undefined) {
    known = { name, value, className: `${prefix}${attributes.length}` };
    attributes.push(known);
  }
  return known.className;
}

/** How many times the class for an `id` is written: more than the classes of any other rule weigh (`weighClasses`). */
const ID_WEIGHT = 12;

/**
 * `#main` is `[id="main"]` in CSS, and wins over any classes. So it becomes a class as an attribute does. Lynx does know
 * ids, but then the page would have to know them too: `#menu.open { display: flex }` was noted for every `.open`.
 */
function idsAsClasses(ast: CssNode, notes: CssNotes): void {
  walk(ast, {
    visit: 'IdSelector',
    enter({ name }, item, list) {
      if (item !== null && list !== null) {
        const className = attributeClass(notes, ID_CLASS_PREFIX, 'id', name);
        for (let count = 1; count < ID_WEIGHT; count += 1) {
          list.insertData({ type: 'ClassSelector', name: className }, item);
        }
        list.replace(item, list.createItem({ type: 'ClassSelector', name: className }));
      }
    },
  });
}

/**
 * The hash of a `:where([data-aw-s-…])` scope selector: the part after `data-aw-s-`. Null for
 * any other `:where`, which is left as written.
 */
function scopeAttribute(where: CssNode & { type: 'PseudoClassSelector' }): string | null {
  const selectorList = where.children?.first;
  if (selectorList?.type !== 'SelectorList' || selectorList.children.size !== 1) {
    return null;
  }

  const selector = selectorList.children.first;
  if (selector?.type !== 'Selector' || selector.children.size !== 1) {
    return null;
  }

  const attribute = selector.children.first;
  if (attribute?.type !== 'AttributeSelector' || attribute.matcher !== null) {
    return null;
  }

  const name = attribute.name.name;
  return name.startsWith(SCOPE_ATTRIBUTE_PREFIX) ? name.slice(SCOPE_ATTRIBUTE_PREFIX.length) : null;
}

/**
 * Whether `node` is `[aria-disabled="true"]` (or `[aria-disabled=true]`): how a style selects a
 * disabled `View` or `Text`, which a browser shows as a `<div>` or `<span>` with that attribute.
 */
function isAriaDisabled(node: CssNode): boolean {
  return isAttributeEqualTo(node, 'aria-disabled', 'true');
}

/** Whether `node` is the attribute selector `[name="value"]`, the value quoted or not. */
function isAttributeEqualTo(node: CssNode, name: string, expected: string): boolean {
  if (node.type !== 'AttributeSelector' || node.name.name !== name || node.matcher !== '=') {
    return false;
  }

  const value = node.value;
  if (value?.type === 'String') {
    return value.value === expected;
  }
  return value?.type === 'Identifier' && value.name === expected;
}
