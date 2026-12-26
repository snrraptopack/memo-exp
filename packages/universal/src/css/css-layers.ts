/**
 * What lies over what. Lynx hangs an element with a `z-index` in the nearest layer around it, and moves it as that layer
 * comes and goes.
 */
import { List, type CssNode, type Rule } from 'css-tree';
import { ATTRIBUTE_CLASS_PREFIX, ID_CLASS_PREFIX, TAG_CLASSES } from './css-classes.ts';
import type { CssNotes } from './css-notes.ts';
import { isAlso, rulesIn, takeDeclaration, type ReadRule } from './css-read.ts';
import { declarationOf } from './css-values.ts';
import { tagClass } from '../shared/html-tags.ts';

/** `position: sticky`, as it is written for Lynx: its own on a phone, and none on the desktop (`lynx/layout/sticky.ts`). */
export const STICKY = 'var(--aw-sticky, relative)';

/**
 * A sticky element without a `z-index` gets one. In a browser it lies over what scrolls by under it anyway. On the
 * desktop it is an ordinary element here (`lynx/layout/sticky.ts`), which would lie under what comes after it.
 */
export function raiseSticky(ast: CssNode): void {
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

/** Whether a rule makes its element a layer of its own to Lynx, as a `transform` and an `opacity` do. */
function makesLayer({ said }: ReadRule): boolean {
  return isLayerBy('transform', said.get('transform') ?? '') || isLayerBy('opacity', said.get('opacity') ?? '');
}

/** Whether an element is a layer of its own with this `transform` or `opacity`. */
export function isLayerBy(property: string, value: string): boolean {
  return property === 'transform' ? !/^(?:none)?$/.test(value) : !/^(?:1(?:\.0*)?|100%)?$/.test(value);
}

/** Note the classes that may make a layer of an element, in some state or by an animation too (`lynx/layout/piles.ts`). */
export function noteLifts(ast: CssNode, notes: CssNotes): void {
  notes.lifts = classesOf(ast, notes.lifts, (rule) => makesLayer(rule) || rule.said.has('animation') || rule.said.has('animation-name'));
}

/** Note the classes that may give an element something which a level below 0 lies behind: a background, an edge or a shadow. */
export function notePaints(ast: CssNode, notes: CssNotes): void {
  notes.paints = classesOf(ast, notes.paints, ({ said }) => [...said].some(([property, value]) => (
    /^(?:background(?:-color|-image)?|border(?:-(?:top|right|bottom|left))?(?:-style|-width)?|box-shadow)$/.test(property) && !/^(?:none|transparent|0(?:px)?)$/.test(value)
  )));
}

/** Those of `before`, and one class for each selector of the rules that `test` is true for. */
function classesOf(ast: CssNode, before: readonly string[] | undefined, test: (rule: ReadRule) => boolean): string[] {
  const found = new Set(before);
  for (const rule of rulesIn(ast).filter(test)) {
    for (const classes of rule.subjects) {
      const name = classes.findLast((one) => !one.startsWith('aw-s-'));
      if (name !== undefined) {
        found.add(name);
      }
    }
  }
  return [...found];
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
export function steadyLayers(ast: CssNode): void {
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
  return { said: new Map(), subjects: [names], arounds: [[]], block, media: state.media, rule, item: state.item, list: state.list, file: state.file };
}
