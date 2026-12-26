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
 *   `translate` gets steps of its own with that in them, or the box would leave its place while it turns. What only some of
 *   those boxes have, `.box.big { scale: 1.2 }`, the steps take from a variable that each of these rules sets. With an
 *   animation of its own for `.big` it would start again as the class comes and goes.
 *
 * - **What the app's code says of an element**, in its `style`, counts beside its rules too. So in an app whose code says any,
 *   a rule asks for each in a variable: `transform: var(--aw-rotate-2, rotate(3deg)) var(--aw-scale-2, scale(1))`. The page
 *   sets those of the elements that have a `style` with one (`lynx/styles/live-styles.ts`). The number is that of the rules
 *   that count together, so that nothing inside the element takes them for its own.
 *
 * All of an app's files are looked at together: an animation often stands in another one than the element that has it. An app
 * that uses none of the three is left as it is.
 */
import { generate, List, parse, walk, type Atrule, type CssNode, type Rule, type Selector } from 'css-tree';
import { asTransform, BESIDE, isOwnMove, MOVES, moveVariable, PLAYS_IN, UNMOVED, unmovedAs, transformsOf, type Move, type Moves } from '../shared/moves.ts';
import { rulesIn, takeDeclaration, type ReadRule } from './css-read.ts';
import { TAG_CLASSES } from './css-classes.ts';
import { classesIn, isTransientPart, isTransientSelector } from './css-selectors.ts';
import { animationsIn, isAnimation, placesOf, stepsOf } from './css-steps.ts';
import { declarationOf, valueOf } from './css-values.ts';
import { commaParts, words } from '../shared/value-parts.ts';

/** How many rules there may be for elements that two others meet on. More than this is a list of utilities, and not used so. */
const MOST_MEETINGS = 200;

export function movesTogether(files: readonly string[], code = ''): string[] {
  const byCode = new Set(MOVES.filter((name) => saysInCode(name, code)));
  if (![...byCode].some(isOwnMove) && !files.some((css) => /(?<![\w-])(?:translate|rotate|scale)\s*:/.test(css))) {
    return [...files];
  }
  const asts = files.map((css) => parse(css));
  movesAsTransform(asts, byCode);
  return asts.map((ast) => generate(ast));
}

/** Whether an app's code sets this style of an element: `style="rotate: {tilt}deg"`, `box.style.rotate = …`. */
export function saysInCode(name: string, code: string): boolean {
  // `{ scale: [1, 2] }` is for `animate()`, which has its own way.
  return new RegExp(`(?<![\\w-])${name}(?:["']?\\s*[:,](?!\\s*\\[)|\\s*=[^=])`).test(code);
}

/** The same for files that are read already. `byCode` is what the app's code sets of an element. */
export function movesAsTransform(asts: readonly CssNode[], byCode: ReadonlySet<Move> = new Set()): void {
  const rules = asts.flatMap(rulesIn);
  const isOurs = ({ said }: ReadRule) => [...said.keys()].some(isOwnMove);
  if (![...byCode].some(isOwnMove) && !rules.some(isOurs)) {
    return;
  }

  const animations = asts.flatMap(animationsOf);
  const steps = new Set(animations.flatMap(({ atrule }) => stepsOf(atrule)));
  const apart = apartBySelector(rules.filter(({ rule }) => !steps.has(rule)), byCode.size > 0);
  const own = withPlays(apart, animations);
  const all = byCode.size === 0 ? own : withRest(own);
  const moving = [...all, ...meetings(all)].map((rule) => ({ rule, moves: movesOf(rule.said), all: {} as Moves }));
  for (const one of moving) {
    one.all = { ...inherited(one.rule, moving), ...one.moves };
  }

  const saying = moving.filter(({ rule, moves }) => (
    Object.keys(moves).length > 0 || rule.said.has(AT_REST) || (byCode.size > 0 && rule.said.has(PLAYS))
  ));
  const beside = besideAnimations(animations, moving);
  const inSteps = (one: (typeof moving)[number]) => beside.get(one) ?? one.all;
  const stillOf = (rule: ReadRule) => (rule.said.has(PLAYS) ? stillAs(animations, rule) : UNMOVED.transform);
  if (byCode.size === 0) {
    animateBesides(animations, moving.map((one) => ({ rule: one.rule, resting: inSteps(one) })));
    saying.filter(({ all }) => Object.keys(all).some(isOwnMove)).forEach(({ rule, all }) => sayTransform(rule.block, all));
    return;
  }
  const written = groupsOf(saying).flatMap((group, index) => {
    const names = MOVES.filter((name) => byCode.has(name) || group.some(({ all }) => all[name] !== undefined));
    // An element's own `style` counts before all of them.
    const orOwn = (moves: Moves, still?: string) => Object.fromEntries(names.map((name) => (
      [name, `var(${moveVariable(name, index)}, ${asOne(name, moves[name], still)})`]
    ))) as Moves;
    return group.map((one) => {
      if (!names.some(isOwnMove)) {
        return { rule: one.rule, moves: one.all, resting: inSteps(one) };
      }
      const resting = orOwn(inSteps(one), stillOf(one.rule));
      const isStill = Object.keys(one.all).length === 0 && !one.rule.said.has(AT_REST);
      if (isStill) {
        // A `transform` that moves nothing would make a layer of the element for good, which it is in no browser.
        one.rule.block.appendData(declarationOf([PLAYS_IN, String(index)]));
      }
      return { rule: one.rule, moves: isStill ? {} : orOwn(one.all), resting };
    });
  });
  animateBesides(animations, written);
  written.filter(({ moves }) => Object.keys(moves).some(isOwnMove)).forEach(({ rule, moves }) => sayTransform(rule.block, moves));
}

/** One of the four as a `transform` has it, also where it moves nothing: as `still`, for a `transform`. */
function asOne(name: Move, value: string | undefined, still = UNMOVED.transform): string {
  const written = asTransform({ [name]: value });
  return written !== 'none' ? written : name === 'transform' ? still : UNMOVED[name];
}

/** The `transform` that moves nothing, as the animations of a rule have it. */
function stillAs(animations: readonly Animation[], rule: ReadRule): string {
  const said = animations.filter(({ name }) => namesAnimation(rule, name))
    .flatMap(({ atrule }) => stepsOf(atrule).map((step) => movesOf(saidIn(step)).transform))
    .find((transform) => transform !== undefined && transform !== 'none');
  return said === undefined ? UNMOVED.transform : unmovedAs(said);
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

/**
 * `rules`, with one for each selector of `.a:active, .b:active { scale: 0.95 }` where other rules say more of `.a` than of
 * `.b`: each is to keep what its own element has. `asksRest` is for an app whose code moves elements (`withRest`).
 */
function apartBySelector(rules: readonly ReadRule[], asksRest: boolean): ReadRule[] {
  const isMoving = ({ said }: ReadRule) => [...MOVES, 'animation', 'animation-name'].some((name) => said.has(name));
  const moving = rules.filter(isMoving);
  return rules.flatMap((rule) => {
    const selectors = selectorsOf(rule);
    const isForSome = () => moving.some((other) => (
      other !== rule && weightFor(rule, other) === undefined && selectors.some((selector) => weightAt(selector, other) !== undefined)
    ));
    if (selectors.length < 2 || !isMoving(rule) || !((asksRest && selectors.some(isTransientSelector)) || isForSome())) {
      return [rule];
    }
    const block = generate(rule.rule.block);
    const parts = selectors.map((selector): ReadRule => {
      const made = parse(`${generate(selector)}${block}`, { context: 'rule' }) as Rule;
      const item = rule.list.createItem(made as CssNode);
      rule.list.insert(item, rule.item);
      return { ...rule, rule: made, item, block: made.block.children };
    });
    rule.list.remove(rule.item);
    return parts;
  });
}

// ---- The rules that leave room for an element's own style ----------------------------------------

/** What a rule of `withRest` says instead of a move. */
const AT_REST = '';

/**
 * `rules`, with one for `.card` where there is only `.card:active { scale: 0.95 }`: an element with a `rotate` of its own has
 * to have it at rest too, and in the same words. They stand at the start of their file, so that any other rule counts over them.
 */
function withRest(rules: readonly ReadRule[]): ReadRule[] {
  const isMoving = ({ said }: ReadRule) => MOVES.some((name) => said.has(name));
  const known = new Set(rules.filter(isMoving).flatMap((rule) => selectorsOf(rule).map((selector) => keyFor(selector, rule.media))));
  const resting = rules.filter(isMoving).flatMap((rule) => (
    selectorsOf(rule).filter(isTransientSelector).flatMap((selector) => {
      const text = compoundsJoined(selector, compoundsOf(selector).map((parts) => (
        parts.filter((part) => !isTransientPart(part)).map((part) => generate(part)).join('')
      )));
      const made = /(?:^|[ >+~])$/.test(text) || /[ >+~][>+~]/.test(text) ? undefined : parse(`${text}{}`, { context: 'rule' }) as Rule;
      if (made?.prelude.type !== 'SelectorList') {
        return [];
      }
      const key = keyFor(made.prelude.children.first as Selector, '');
      if (known.has(key)) {
        return [];
      }
      known.add(key);
      const list = rules.find((other) => other.media === '' && other.file === rule.file)?.list ?? rule.list;
      const item = list.createItem(made as CssNode);
      list.prepend(item);
      return [{ ...rule, said: new Map([[AT_REST, '']]), media: list === rule.list ? rule.media : '', rule: made, list, item, block: made.block.children }];
    })
  ));
  return [...resting, ...rules];
}

// ---- The rules that give an element an animation -------------------------------------------------

/** What a rule of `withPlays` says besides. */
const PLAYS = ' plays';

/** `rules`, where those that give an element an animation which moves it say so. */
function withPlays(rules: readonly ReadRule[], animations: readonly Animation[]): ReadRule[] {
  const known = new Map(animations.map(({ name, atrule }) => [name, stepsOf(atrule).some((step) => Object.keys(movesOf(saidIn(step))).length > 0)]));
  return rules.map((rule) => (
    animations.some(({ name }) => known.get(name) && namesAnimation(rule, name)) ? { ...rule, said: new Map([...rule.said, [PLAYS, '']]) } : rule
  ));
}

/** The rules in groups of those that may count for one element. */
function groupsOf<One extends Moving>(moving: readonly One[]): One[][] {
  const groups: One[][] = [];
  for (const one of moving) {
    const isWith = (other: One) => weightFor(one.rule, other.rule) !== undefined || weightFor(other.rule, one.rule) !== undefined;
    const near = groups.filter((group) => group.some(isWith));
    near.forEach((group) => groups.splice(groups.indexOf(group), 1));
    groups.push([...near.flat(), one]);
  }
  return groups;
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
  const weights = selectorsOf(rule).map((selector) => weightAt(selector, other));
  return weights.length === 0 || weights.includes(undefined) ? undefined : Math.max(...weights as number[]);
}

/** The same for one of the selectors of a rule. */
function weightAt(selector: Selector, other: ReadRule): number | undefined {
  const asked = asks(selector);
  const matching = selectorsOf(other).map(asks).filter((needs) => needs.size > 0 && [...needs].every((one) => asked.has(one)));
  return matching.length === 0 ? undefined : Math.max(...matching.map(weightOf));
}

/** A tag weighs less than any number of classes there are likely to be. */
function weightOf(asked: ReadonlySet<string>): number {
  return [...asked].reduce((sum, name) => sum + (/^[\w*]/.test(name) || TAG_CLASSES.has(name.replace(/^\.| around$/g, '')) ? 1 : 100), 0);
}

function weightOfRule(rule: ReadRule): number {
  return Math.max(...selectorsOf(rule).map((selector) => weightOf(asks(selector))));
}

function selectorsOf({ rule }: ReadRule): Selector[] {
  return rule.prelude.type === 'SelectorList' ? rule.prelude.children.toArray().filter((one): one is Selector => one.type === 'Selector') : [];
}

/** All that a selector asks for: of the element (`.card`, `:active`), and of what is around it (`.open .card` has `.open` around). */
function asks(selector: Selector): ReadonlySet<string> {
  let asked = knownAsks.get(selector);
  if (asked === undefined) {
    const compounds = compoundsOf(selector);
    asked = new Set(compounds.flatMap((parts, index) => {
      const names = parts.map((part) => generate(part));
      return index === compounds.length - 1 ? names : names.map((name) => `${name} around`);
    }));
    knownAsks.set(selector, asked);
  }
  return asked;
}

/** Each rule is compared with all the others. */
const knownAsks = new WeakMap<Selector, ReadonlySet<string>>();

/** Two selectors with one key are for the same elements. */
function keyFor(selector: Selector, media: string): string {
  return [media, ...[...asks(selector)].sort()].join();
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
  const single = rules.filter((rule) => selectorsOf(rule).length === 1 && (
    Object.keys(movesOf(rule.said)).length > 0 || rule.said.has(AT_REST) || rule.said.has(PLAYS)
  ));
  const made: ReadRule[] = [];
  const orders = new Map(rules.map((rule, index) => [rule, index]));
  const keyOf = (rule: ReadRule) => keyFor(selectorsOf(rule)[0]!, rule.media);
  const known = new Set(single.map(keyOf));
  // What was made may meet a third.
  const waiting = [...single];
  for (let first = waiting.shift(); first !== undefined && made.length < MOST_MEETINGS; first = waiting.shift()) {
    for (const second of single) {
      const isLater = orders.get(first)! > orders.get(second)!;
      const meeting = isLater ? meet(second, first) : meet(first, second);
      const key = meeting === undefined ? '' : keyOf(meeting);
      if (meeting === undefined || known.has(key)) {
        continue;
      }
      known.add(key);
      const later = isLater ? first : second;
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
  // One at rest says that nothing moves, and so must not count over one that does.
  const isHeavier = first.said.has(AT_REST) && !second.said.has(AT_REST) && (first.file !== second.file || weightOfRule(first) > weightOfRule(second));
  const says = isHeavier
    ? Object.keys(other).length > 0
    : (Object.keys(other).some((name) => !(name in one)) && Object.keys(one).some((name) => !(name in other)))
      || (first.said.has(PLAYS) && Object.keys(other).length > 0) || (second.said.has(PLAYS) && Object.keys(one).length > 0);
  const counts = weightFor(first, second) !== undefined || weightFor(second, first) !== undefined;
  // One of them for a window of some size is for that window with the other one. Two of those may never be together.
  // Two that only say a `transform` are as in a browser already.
  const isOurs = isHeavier || [...Object.keys(one), ...Object.keys(other)].some(isOwnMove);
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
      if (isAnimation(atrule) && list !== null) {
        found.push({ name: generate(atrule.prelude!), atrule, list });
      }
    },
  });
  return found;
}

function saidIn(step: Rule): Map<string, string> {
  return new Map(step.block.children.toArray().flatMap((node) => (node.type === 'Declaration' ? [[node.property, valueOf(node)] as const] : [])));
}

/** What the steps of an animation take for a move that not all of its elements have the same of. */
function besideVariable(name: Move, index: number): string {
  return `${BESIDE}${name}-${index}`;
}

/**
 * What an element has beside its animation, for each rule that gives it one, where other rules for the same element say
 * more. The steps take that from variables, and each of those rules sets them.
 */
function besideAnimations(animations: readonly Animation[], all: readonly (Moving & { readonly all: Moves })[]): Map<Moving, Moves> {
  const found = new Map<Moving, Moves>();
  for (const one of all.filter(({ rule }) => rule.said.has(PLAYS))) {
    const moved = animations.filter(({ name }) => namesAnimation(one.rule, name)).map(({ atrule }) => stepsOf(atrule).map(saidIn).map(movesOf));
    const others = all.filter((other) => (
      Object.keys(other.moves).length > 0 && !other.rule.said.has(PLAYS) && weightFor(other.rule, one.rule) !== undefined
    ));
    const differing = MOVES.filter((name) => (
      moved.some((steps) => isSeenBeside(name, steps)) && others.some((other) => asOne(name, other.all[name]) !== asOne(name, one.all[name]))
    ));
    if (![...differing, ...moved.flat().flatMap((moves) => Object.keys(moves))].some(isOwnMove) || differing.length === 0) {
      continue;
    }
    const index = found.size;
    const still = stillAs(animations, one.rule);
    for (const { rule, all: moves } of [one, ...others]) {
      differing.forEach((name) => rule.block.appendData(declarationOf([besideVariable(name, index), asOne(name, moves[name], still)])));
    }
    found.set(one, {
      ...one.all,
      ...Object.fromEntries(differing.map((name) => [name, `var(${besideVariable(name, index)}, ${asOne(name, undefined, still)})`])),
    });
  }
  return found;
}

/** Whether a move of the element shows while an animation with these steps runs: not one that it says itself from its start to its end. */
function isSeenBeside(name: Move, steps: readonly Moves[]): boolean {
  return steps.length < 2 || steps[0]![name] === undefined || steps.at(-1)![name] === undefined;
}

/** Say the moves of each animation as Lynx takes them, once for each different `transform` of the elements that have it. */
function animateBesides(animations: readonly Animation[], rules: readonly { readonly rule: ReadRule; readonly resting: Moves }[]): void {
  let made = 0;
  for (const { name, atrule, list } of animations) {
    const moved = stepsOf(atrule).map(saidIn).map(movesOf);
    if (moved.every((moves) => Object.keys(moves).length === 0)) {
      continue;
    }
    const copies = new Map<string, string>();
    for (const { rule, resting } of rules) {
      const names = Object.keys(resting) as Move[];
      const isOurs = [...names, ...moved.flatMap((moves) => Object.keys(moves))].some(isOwnMove);
      const isSeen = names.some((move) => isSeenBeside(move, moved));
      if (!isOurs || !isSeen || !namesAnimation(rule, name)) {
        continue;
      }
      const key = JSON.stringify(resting);
      let copy = copies.get(key);
      if (copy === undefined) {
        copy = `${name}-aw${++made}`;
        copies.set(key, copy);
        const written = parse(generate(atrule), { context: 'atrule' }) as Atrule;
        written.prelude = parse(copy, { context: 'atrulePrelude', atrule: atrule.name }) as Atrule['prelude'];
        list.appendData(written as CssNode);
        sayMoments(written, resting);
      }
      renameAnimation(rule, name, copy);
    }
    if (moved.some((moves) => Object.keys(moves).some(isOwnMove))) {
      sayMoments(atrule, {});
    }
  }
}

function namesAnimation({ said }: ReadRule, name: string): boolean {
  return ['animation', 'animation-name'].some((property) => animationsIn(said.get(property) ?? '', new Set([name])).length > 0);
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

/** Say the moves of an animation as one `transform` at each moment that names any. */
function sayMoments(atrule: Atrule, resting: Moves): void {
  const { children } = atrule.block!;
  apartByPlace(children);
  const moments = stepsOf(atrule)
    .map((step) => ({ at: placesOf(step)[0]! / 100, step, moves: movesOf(saidIn(step)) }))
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
    placesOf(step).forEach((at) => steps.insert(steps.createItem(parse(`${at}%${block}`, { context: 'rule' })), item));
    steps.remove(item);
  });
}
