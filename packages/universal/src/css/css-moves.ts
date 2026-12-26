/**
 * `translate`, `rotate` and `scale` in an app's rules, as the one `transform` that Lynx knows (`shared/moves.ts`).
 *
 * A browser keeps the three apart, so rules may each say one of them:
 *
 *     .card { rotate: 3deg }   .card:active { scale: 0.95 }   →   .card:active { transform: rotate(3deg) scale(0.95) }
 *
 * A `transform` takes the place of the whole one before. So each rule says all that its element has:
 *
 * - **From the rules that count for its element as well**, as `.card` does for `.card:active`.
 * - **Of two that may meet on one element**, `.tilted { rotate: 3deg }` and `.big { scale: 1.2 }`, there is a rule for
 *   both, `.tilted.big`.
 * - **An animation** names what the element has beside it. `@keyframes spin { to { rotate: 360deg } }` on a box with a
 *   `translate` gets steps of its own with that in them, or the box would leave its place while it turns.
 *
 * All of an app's files are looked at together: an animation often stands in another one than the element that has it. An app
 * that uses none of the three is left as it is.
 */
import { generate, List, parse, walk, type Atrule, type CssNode, type Rule, type Selector } from 'css-tree';
import { asTransform, isOwnMove, MOVES, transformsOf, type Move, type Moves } from '../shared/moves.ts';
import { rulesIn, takeDeclaration, type ReadRule } from './css-read.ts';
import { TAG_CLASSES } from './css-classes.ts';
import { classesIn } from './css-selectors.ts';
import { commaParts } from './css-sizes.ts';
import { declarationOf, valueOf, words } from './css-values.ts';

/** How many rules there may be for elements that two others meet on. More than this is a list of utilities, and not used so. */
const MOST_MEETINGS = 200;

export function movesTogether(files: readonly string[]): string[] {
  if (!files.some((css) => /(?<![\w-])(?:translate|rotate|scale)\s*:/.test(css))) {
    return [...files];
  }
  const asts = files.map((css) => parse(css));
  movesAsTransform(asts);
  return asts.map((ast) => generate(ast));
}

/** The same for files that are read already. */
export function movesAsTransform(asts: readonly CssNode[]): void {
  const rules = asts.flatMap(rulesIn);
  if (!rules.some(({ said }) => [...said.keys()].some(isOwnMove))) {
    return;
  }

  const animations = asts.flatMap(animationsOf);
  const steps = new Set(animations.flatMap(({ atrule }) => stepsOf(atrule)));
  const own = rules.filter(({ rule }) => !steps.has(rule));
  const moving = [...own, ...meetings(own)].map((rule) => ({ rule, moves: movesOf(rule.said), all: {} as Moves }));
  for (const one of moving) {
    one.all = { ...inherited(one.rule, moving), ...one.moves };
  }

  animateBesides(animations, moving.map(({ rule, all }) => ({ rule, all })));
  for (const { rule, moves, all } of moving) {
    if (Object.keys(moves).length > 0 && Object.keys(all).some(isOwnMove)) {
      sayTransform(rule.block, all);
    }
  }
}

/** What a rule says of the four. */
function movesOf(said: ReadonlyMap<string, string>): Moves {
  // `css-tree` leaves the space out of `0 -50%`.
  return Object.fromEntries(MOVES.flatMap((name) => (said.has(name) ? [[name, words(said.get(name)!).join(' ')]] : [])));
}

/** Put one `transform` where a rule says any of the four. */
function sayTransform(block: List<CssNode>, moves: Moves): void {
  const isImportant = block.toArray().some((node) => node.type === 'Declaration' && MOVES.includes(node.property as Move) && node.important !== false);
  MOVES.forEach((name) => takeDeclaration(block, name));
  const written = declarationOf(['transform', asTransform(moves)]);
  if (written.type === 'Declaration') {
    written.important = isImportant;
  }
  block.appendData(written);
}

// ---- Which rules count together ------------------------------------------------------------------

interface Moving {
  readonly rule: ReadRule;
  readonly moves: Moves;
}

/** What the other rules for the element of `rule` say of the four: the weightier one counts, and of two alike the later. */
function inherited(rule: ReadRule, all: readonly Moving[]): Moves {
  const found: Record<string, { readonly value: string; readonly weight: number }> = {};
  for (const { rule: other, moves } of all) {
    const weight = other === rule ? undefined : weightFor(rule, other);
    if (weight === undefined) {
      continue;
    }
    for (const [name, value] of Object.entries(moves)) {
      if (found[name] === undefined || weight >= found[name].weight) {
        found[name] = { value, weight };
      }
    }
  }
  return Object.fromEntries(Object.entries(found).map(([name, { value }]) => [name, value]));
}

/** How much `other` weighs, where it counts for each element that `rule` is for. Undefined where it may not. */
function weightFor(rule: ReadRule, other: ReadRule): number | undefined {
  if (other.media !== '' && other.media !== rule.media) {
    return undefined;
  }
  const weights = selectorsOf(rule).map((selector) => {
    const asked = asks(selector);
    const matching = selectorsOf(other).map(asks).filter((needs) => needs.size > 0 && [...needs].every((one) => asked.has(one)));
    return matching.length === 0 ? undefined : Math.max(...matching.map(weightOf));
  });
  return weights.length === 0 || weights.includes(undefined) ? undefined : Math.max(...weights as number[]);
}

/** A tag weighs less than any number of classes there are likely to be. */
function weightOf(asked: ReadonlySet<string>): number {
  return [...asked].reduce((sum, name) => sum + (/^[\w*]/.test(name) || TAG_CLASSES.has(name.replace(/^\.| around$/g, '')) ? 1 : 100), 0);
}

function selectorsOf({ rule }: ReadRule): Selector[] {
  return rule.prelude.type === 'SelectorList' ? rule.prelude.children.toArray().filter((one): one is Selector => one.type === 'Selector') : [];
}

/** All that a selector asks for: of the element (`.card`, `:active`), and of what is around it (`.open .card` has `.open` around). */
function asks(selector: Selector): Set<string> {
  const compounds = compoundsOf(selector);
  return new Set(compounds.flatMap((parts, index) => {
    const names = parts.map((part) => generate(part));
    return index === compounds.length - 1 ? names : names.map((name) => `${name} around`);
  }));
}

/** The parts of a selector for each element it names, from the outside in. */
function compoundsOf(selector: Selector): CssNode[][] {
  const compounds: CssNode[][] = [[]];
  selector.children.forEach((part) => {
    if (part.type === 'Combinator') {
      compounds.push([]);
    } else {
      compounds.at(-1)!.push(part);
    }
  });
  return compounds;
}

/**
 * New rules for the elements that two of `rules` may meet on, where each says one of the three that the other does not.
 * They stand behind the later one.
 */
function meetings(rules: readonly ReadRule[]): ReadRule[] {
  const single = rules.filter((rule) => selectorsOf(rule).length === 1 && Object.keys(movesOf(rule.said)).length > 0);
  const made: ReadRule[] = [];
  const orders = new Map(rules.map((rule, index) => [rule, index]));
  // Two rules with one key are for the same elements.
  const keyOf = (rule: ReadRule) => [rule.media, ...[...asks(selectorsOf(rule)[0]!)].sort()].join();
  const known = new Set(single.map(keyOf));
  // What was made may meet a third.
  const waiting = [...single];
  for (let first = waiting.shift(); first !== undefined && made.length < MOST_MEETINGS; first = waiting.shift()) {
    for (const second of single) {
      const meeting = meet(first, second);
      const key = meeting === undefined ? '' : keyOf(meeting);
      if (meeting === undefined || known.has(key)) {
        continue;
      }
      known.add(key);
      const later = orders.get(first)! > orders.get(second)! ? first : second;
      const placed = placeBehind(later, meeting);
      orders.set(placed, orders.get(later)!);
      made.push(placed);
      waiting.push(placed);
    }
  }
  return made;
}

/** The rule for an element that both are for, which is in no style sheet yet. Undefined where none is needed. */
function meet(first: ReadRule, second: ReadRule): ReadRule | undefined {
  const [one, other] = [movesOf(first.said), movesOf(second.said)];
  const says = Object.keys(other).some((name) => !(name in one)) && Object.keys(one).some((name) => !(name in other));
  const counts = weightFor(first, second) !== undefined || weightFor(second, first) !== undefined;
  // One of them for a window of some size is for that window with the other one. Two of those may never be together.
  // Two that only say a `transform` are as in a browser already.
  const isOurs = [...Object.keys(one), ...Object.keys(other)].some(isOwnMove);
  if (!says || !isOurs || counts || (first.media !== second.media && first.media !== '' && second.media !== '')) {
    return undefined;
  }
  const [outer, inner] = second.media === '' && first.media !== '' ? [second, first] : [first, second];
  const [around, within] = [selectorsOf(outer)[0]!, selectorsOf(inner)[0]!];
  const [outside, inside] = [compoundsOf(around), compoundsOf(within)];
  // Two parts of a page are two elements, and so are those of two components.
  const scopes = [outside.at(-1)!, inside.at(-1)!].map((parts) => classesIn(parts).filter((name) => name.startsWith('aw-s-')).join());
  if (outside.length > 1 || scopes[0] !== scopes[1] || !outside[0]!.every(({ type }) => /^(?:Class|PseudoClass)Selector$/.test(type))) {
    return undefined;
  }

  const had = new Set(inside.at(-1)!.map((part) => generate(part)));
  const added = outside[0]!.map((part) => generate(part)).filter((name) => !had.has(name));
  const classes = added.filter((name) => name.startsWith('.'));
  const states = added.filter((name) => !name.startsWith('.'));
  const selector = inside.map((parts, index) => {
    const names = parts.map((part) => generate(part));
    const isLast = index === inside.length - 1;
    const at = names.findIndex((name) => name.startsWith(':'));
    return isLast ? [...names.slice(0, at === -1 ? undefined : at), ...classes, ...(at === -1 ? [] : names.slice(at)), ...states].join('') : names.join('');
  });
  const joined = compoundsJoined(within, selector);
  const rule = parse(`${joined}{}`, { context: 'rule' }) as Rule;
  const said = new Map([...first.said, ...second.said].filter(([name]) => (MOVES as readonly string[]).includes(name)));
  for (const [name, value] of said) {
    rule.block.children.appendData(declarationOf([name, value]));
  }
  return { ...inner, said, rule, block: rule.block.children };
}

/** Put a new rule behind `later`, in an `@media` of its own where that one is not in the same. */
function placeBehind(later: ReadRule, made: ReadRule): ReadRule {
  const { list } = later;
  let node: CssNode = made.rule;
  if (made.media !== later.media) {
    const around = parse(`@media ${made.media}{}`, { context: 'atrule' }) as Atrule;
    around.block!.children.appendData(node);
    node = around as CssNode;
  }
  const item = list.createItem(node);
  list.insert(item, later.item.next);
  return { ...made, list, item };
}

/** `compounds` with the combinators of `selector` between them. */
function compoundsJoined(selector: Selector, compounds: readonly string[]): string {
  const between = selector.children.toArray().filter(({ type }) => type === 'Combinator').map((one) => generate(one));
  return compounds.map((text, index) => (index === 0 ? text : `${between[index - 1]}${text}`)).join('');
}

// ---- Animations ----------------------------------------------------------------------------------

interface Animation {
  readonly name: string;
  readonly atrule: Atrule;
  readonly list: List<CssNode>;
}

function animationsOf(ast: CssNode): Animation[] {
  const found: Animation[] = [];
  walk(ast, {
    visit: 'Atrule',
    enter(atrule, _item, list) {
      if (/keyframes$/.test(atrule.name) && atrule.prelude !== null && atrule.block !== null && list !== null) {
        found.push({ name: generate(atrule.prelude), atrule, list });
      }
    },
  });
  return found;
}

function stepsOf({ block }: Atrule): Rule[] {
  return block!.children.toArray().filter((node): node is Rule => node.type === 'Rule');
}

function saidIn(step: Rule): Map<string, string> {
  return new Map(step.block.children.toArray().flatMap((node) => (node.type === 'Declaration' ? [[node.property, valueOf(node)] as const] : [])));
}

/** Say the moves of each animation as Lynx takes them, once for each different `transform` of the elements that have it. */
function animateBesides(animations: readonly Animation[], rules: readonly { readonly rule: ReadRule; readonly all: Moves }[]): void {
  let made = 0;
  for (const { name, atrule, list } of animations) {
    const moved = stepsOf(atrule).map(saidIn).map(movesOf);
    if (moved.every((moves) => Object.keys(moves).length === 0)) {
      continue;
    }
    const copies = new Map<string, string>();
    for (const { rule, all } of rules) {
      const names = Object.keys(all) as Move[];
      const isOurs = [...names, ...moved.flatMap((moves) => Object.keys(moves))].some(isOwnMove);
      // What the animation says from its start to its end is not seen while it runs.
      const isSeen = names.some((move) => moved[0]![move] === undefined || moved.at(-1)![move] === undefined || moved.length < 2);
      if (!isOurs || !isSeen || !namesAnimation(rule, name)) {
        continue;
      }
      const key = JSON.stringify(all);
      let copy = copies.get(key);
      if (copy === undefined) {
        copy = `${name}-aw${++made}`;
        copies.set(key, copy);
        const written = parse(generate(atrule), { context: 'atrule' }) as Atrule;
        written.prelude = parse(copy, { context: 'atrulePrelude', atrule: atrule.name }) as Atrule['prelude'];
        list.appendData(written as CssNode);
        sayMoments(written, all);
      }
      renameAnimation(rule, name, copy);
    }
    if (moved.some((moves) => Object.keys(moves).some(isOwnMove))) {
      sayMoments(atrule, {});
    }
  }
}

function namesAnimation({ said }: ReadRule, name: string): boolean {
  return ['animation', 'animation-name'].some((property) => commaParts(said.get(property) ?? '').some((one) => words(one).includes(name)));
}

function renameAnimation({ block }: ReadRule, name: string, copy: string): void {
  block.forEach((node, item) => {
    if (node.type !== 'Declaration' || !/^animation(?:-name)?$/.test(node.property)) {
      return;
    }
    const value = commaParts(valueOf(node)).map((one) => words(one).map((word) => (word === name ? copy : word)).join(' ')).join(', ');
    block.replace(item, block.createItem(declarationOf([node.property, value])));
  });
}

/** Where a step stands, from 0 to 1: `from`, `40%`, or several. */
function placesOf(step: Rule): number[] {
  return generate(step.prelude).split(',').map((text) => (text.trim() === 'from' ? 0 : text.trim() === 'to' ? 1 : parseFloat(text) / 100));
}

/** Say the moves of an animation as one `transform` at each moment that names any. */
function sayMoments(atrule: Atrule, resting: Moves): void {
  const { children } = atrule.block!;
  apartByPlace(children);
  const moments = stepsOf(atrule)
    .map((step) => ({ at: placesOf(step)[0]!, step, moves: movesOf(saidIn(step)) }))
    .sort((one, other) => one.at - other.at);
  const moving = moments.filter(({ at, moves }) => at === 0 || at === 1 || Object.keys(moves).length > 0);
  // Of one kind by itself, a side that is not named is as the element is, which Lynx knows.
  const isOneKind = Object.keys(resting).length === 0 && new Set(moving.flatMap(({ moves }) => Object.keys(moves))).size === 1;
  if (isOneKind) {
    moving.filter(({ moves }) => Object.keys(moves).length > 0).forEach(({ step, moves }) => sayTransform(step.block.children, moves));
    return;
  }

  for (const at of [0, 1]) {
    if (!moving.some((moment) => moment.at === at)) {
      const step = parse(`${at * 100}%{}`, { context: 'rule' }) as Rule;
      if (at === 0) {
        children.prependData(step as CssNode);
      } else {
        children.appendData(step as CssNode);
      }
      moving.splice(at === 0 ? 0 : moving.length, 0, { at, step, moves: {} });
    }
  }
  const transforms = transformsOf(moving, resting);
  moving.forEach(({ step }, index) => sayTransform(step.block.children, { transform: transforms[index]! }));
}

/** `0%, 100% { … }` as a step for each of the two, where it moves anything: they may come to differ. */
function apartByPlace(steps: List<CssNode>): void {
  steps.forEach((step, item) => {
    if (step.type !== 'Rule' || placesOf(step).length < 2 || Object.keys(movesOf(saidIn(step))).length === 0) {
      return;
    }
    const block = generate(step.block);
    placesOf(step).forEach((at) => steps.insert(steps.createItem(parse(`${Number((at * 100).toFixed(3))}%${block}`, { context: 'rule' })), item));
    steps.remove(item);
  });
}
