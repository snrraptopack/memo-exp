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
 * The class is written once, where `:where` counts for none (`css-weights.ts`). A scoped rule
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
 *   tags, every class is written more often, which Lynx counts (`css-weights.ts`).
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
 *
 * This file is the way through: `cssContext` reads all of an app's styles, and `toLynxCss` rewrites one file by that, step
 * by step. Each step is in the file of its topic, `css-….ts`: selectors, a rule's declarations, grids, layers. What the page
 * is told goes into the notes (`css-notes.ts`).
 */
import { generate, parse, walk, type CssNode, type List, type ListItem, type Rule } from 'css-tree';
import { Features, transform } from 'lightningcss';
import { dropNames, gridByPart, numberPlaces, rowPlaces } from './css-areas.ts';
import { withFirstValues } from './css-cascade.ts';
import { dropLostSelectors, idsAsClasses, nativeSelector, starsForTags, weighClasses, writeOutChoices } from './css-classes.ts';
import { cssContext, type CssContext } from './css-context.ts';
import { rewriteDeclarations } from './css-declarations.ts';
import { takeDrawn, takeDrawnStep } from './css-drawings.ts';
import { collectPaddedInsetRingClasses, takeBackdropBlur } from './css-effects.ts';
import { generatedAsClasses, takeMarkers } from './css-generated.ts';
import { noteImages, tileOfRule } from './css-gradients.ts';
import { joinLooseTracks, stackPlainGrids, stackSingleColumns, type NoteStack } from './css-grids.ts';
import { noteHints, pushHint } from './css-hints.ts';
import { insetsAsVariables } from './css-insets.ts';
import { saysKeyword, writeOutKeywords } from './css-keywords.ts';
import { noteLifts, notePaints, raiseSticky, steadyLayers } from './css-layers.ts';
import { movesAsTransform } from './css-moves.ts';
import { containersAsClasses } from './css-containers.ts';
import { mediaAsClasses } from './css-media.ts';
import { usePlainNames } from './css-names.ts';
import { mediaOf } from './css-read.ts';
import { heightRules } from './css-rows.ts';
import { gatherRules } from './css-rules.ts';
import { siblingsAsClasses } from './css-siblings.ts';
import { sidesOf } from './css-sides.ts';
import { growWithWindow } from './css-sizes.ts';
import { noteHovers, statesAsClasses } from './css-states.ts';
import { holdSteps } from './css-steps.ts';
import { nameSums } from './css-sums.ts';
import { answerSupports } from './css-supports.ts';
import { noteBreakpoints, noteInherited, notePageVars, noteScheme, noteScopedVars, noteSurroundings } from './css-themes.ts';
import { valueOf } from './css-values.ts';
import { isLight, lightened, noteWeights } from './css-weights.ts';

import { plainWideColors } from '../shared/wide-colors.ts';

export { cssContext };

/** Whether some file has what `plainCss` looks for after the first step. Most have none, and need not be read for it. */
const OTHERWISE_SAID = /@supports\b|-webkit-|\bisolation\s*:/i;

/**
 * An app's style files, with what a browser takes in several ways said in the one that the steps after this read: no rules
 * inside rules, no `@supports`, no `inherit`. All of them, as one may inherit what another says.
 */
export function plainCss(files: readonly string[]): string[] {
  const flat = files.map((css) => withFirstValues(flatCss(css)));
  const hasKeywords = flat.some(saysKeyword);
  if (!hasKeywords && !flat.some((css) => OTHERWISE_SAID.test(css))) {
    return flat;
  }
  const isPiled = flat.some((css) => /\bz-index\s*:\s*-/.test(css));
  const asts = flat.map((css) => (hasKeywords || OTHERWISE_SAID.test(css) ? parse(css, { parseCustomProperty: false }) : undefined));
  const read = asts.filter((ast) => ast !== undefined);
  for (const ast of read) {
    answerSupports(ast);
    usePlainNames(ast, isPiled);
  }
  if (hasKeywords) {
    writeOutKeywords(read);
  }
  return asts.map((ast, index) => (ast === undefined ? flat[index]! : generate(ast)));
}

/** `css` without rules inside rules, which Lynx knows nothing of: `.card { h2 { … } }` as `.card h2 { … }`. */
export function flatCss(css: string): string {
  // Lightning CSS makes one `transform` of a rule's `rotate` and `transform`, and leaves out the first of the two or turns
  // their order around. It keeps what it does not know, so those have another name while it works (`css-moves.ts` does this).
  const hidden = css.replace(/(?<![\w-])(translate|rotate|scale)(?=\s*:)/g, '-aw-$1');
  const { code } = transform({ filename: 'style.css', code: Buffer.from(hidden), include: Features.Nesting, errorRecovery: true });
  return plainWideColors(code.toString().replace(/(?<![\w-])-aw-(translate|rotate|scale)(?=\s*:)/g, '$1'));
}

/** `css` as Lynx takes it. What it can't take, but the native tree can do, is noted in the context. */
export function toLynxCss(css: string, context: CssContext = cssContext([css])): string {
  const { notes } = context;
  const ast = parse(css);
  stripViewTransitions(ast);
  const insets = notes.insets ?? [];
  insetsAsVariables(ast, context.variables, insets);
  if (insets.length > 0) {
    notes.insets = insets;
  }
  writeOutChoices(ast);
  mediaAsClasses(ast, notes);
  containersAsClasses(ast, notes);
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
        list.replace(item, list.createItem(isLight(node) ? lightened(replacement) : replacement));
      }
    },
  });

  idsAsClasses(ast, notes, context.scale);
  walk(ast, { visit: 'Rule', enter: (rule) => noteHovers(rule, notes) });
  walk(ast, { visit: 'Rule', enter: (rule) => statesAsClasses(rule, notes, context.scale) });
  walk(ast, { visit: 'Rule', enter: (rule) => siblingsAsClasses(rule, notes, context.scale) });

  movesAsTransform([ast]);

  noteBreakpoints(ast, notes);

  const paddedInsetRings = collectPaddedInsetRingClasses(ast);
  const cursorRules: { readonly list: List<CssNode>; readonly item: ListItem<CssNode>; readonly rule: Rule }[] = [];
  // Once the scopes are classes.
  walk(ast, {
    visit: 'Rule',
    enter(rule, item, list) {
      const media = mediaOf(this.atrule);
      noteScheme(rule, media, notes);
      noteWeights(rule, context.scale);
      generatedAsClasses(rule, media, notes);
      starsForTags(rule);
      noteWeights(rule, context.scale);
      takeBackdropBlur(rule, notes);
      if (takeMarkers(rule, media, notes) && item !== null && list !== null) {
        list.remove(item);
        return;
      }
      noteSurroundings(rule, notes);
      notePageVars(rule, media, notes);
      noteScopedVars(rule, media, context);
      const inSteps = this.atrule?.name.endsWith('keyframes') === true;
      if ((inSteps ? takeDrawnStep(rule, this.atrule!, context) : takeDrawn(rule, media, context)) && item !== null && list !== null) {
        list.remove(item);
        return;
      }
      nameSums(rule, context, inSteps);
      // Note layout hints before rewriting declarations (e.g. `inline-flex` → `flex`) so Flow
      // still knows whether an element stands inline among words.
      noteHints(rule, media, context);
      const sides = notes.sides === true ? sidesOf(rule, context.variables) : {};
      if (Object.keys(sides).length > 0) {
        pushHint(rule, media, sides, notes);
      }
      const tile = tileOfRule(rule, context);
      noteImages(rule, media, tile, rewriteDeclarations(rule, context, paddedInsetRings, inSteps), context);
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
  holdSteps(ast);
  for (const { list, item, rule } of cursorRules) {
    list.insert(list.createItem(rule), item.next);
  }
  dropLostSelectors(ast);
  weighClasses(ast, context.scale);
  // Of the rules as Lynx gets them.
  noteInherited(ast, notes);
  if (context.piles) {
    noteLifts(ast, notes);
    if (context.below) {
      notePaints(ast, notes);
    }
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
