/**
 * What a rule says of how an element is built, noted for the page (`StyleHint`): whether it stands in a line, scrolls, is
 * taken out of the line, and the like.
 */
import type { Declaration, Rule } from 'css-tree';
import type { CssContext } from './css-context.ts';
import { isLayerBy } from './css-layers.ts';
import type { CssNotes, StyleHint } from './css-notes.ts';
import { classesAround, classesOfSubject, isForPage, isForPart, isTransientSelector } from './css-selectors.ts';
import { valueOf } from './css-values.ts';
import { notedWeight } from './css-weights.ts';
import { containerIn } from './css-containers.ts';
import { isBoxBy, restsHere, scrollsBy, shownAs } from '../shared/built-styles.ts';
import { isClipBySize } from '../shared/clips.ts';
import { isEasing } from '../shared/easings.ts';
import { movesInRule, PLAYS_IN } from '../shared/moves.ts';
import { placesIn, type PlacedBy } from '../shared/places.ts';
import { cornersIn, edgeIn, mayBeFull } from '../shared/round-corners.ts';
import { restRoomIn, sizeIn } from '../shared/scrolled-styles.ts';
import { commaParts, words } from '../shared/value-parts.ts';

/** As many columns as fit, each at least so wide: `repeat(auto-fill, minmax(84px, 1fr))`. */
export const AS_MANY_AS_FIT = /^repeat\(\s*auto-(fill|fit)\s*,\s*minmax\(\s*(?:min\(\s*100%\s*,\s*)?([\d.]+)(px|rem)\s*\)?\s*,\s*1fr\s*\)\s*\)$/;

/** Note what a rule says of how its elements are built. What it says with `!important` is noted apart, as it counts over all others. */
export function noteHints(rule: Rule, media: string, context: CssContext): void {
  const said = rule.block.children.toArray().filter((node) => node.type === 'Declaration');
  if (said.length > 0 && said.every(isImportant)) {
    allImportant.add(rule);
  }
  for (const important of [false, true]) {
    if (said.some((node) => isImportant(node) === important)) {
      noteHintsOf(rule, media, context, important);
    }
  }
}

function noteHintsOf(rule: Rule, media: string, { notes, placesOwn, stays, takesOut, hasRooms, hasFullCorners, snaps }: CssContext, important: boolean): void {
  const hint: { -readonly [Key in keyof StyleHint]?: StyleHint[Key] } = {};
  let color: string | undefined;
  /** Say that something is so. That it is not is said only where it takes back what another rule may have said. */
  const say = (name: 'layer' | 'full' | 'sticky' | 'column' | 'reverse' | 'wraps' | 'layered' | 'apart' | 'fixed' | 'moved' | 'pale' | 'glides' | 'edge', isSo: boolean) => {
    if (isSo || notes.hints.some((other) => other[name] === true)) {
      hint[name] = isSo;
    } else {
      delete hint[name];
    }
  };
  const placed: { [Key in PlacedBy]?: string } = {};
  let position: string | undefined;
  /** How many of its sizes are one pixel, or none. */
  let least = 0;
  rule.block.children.forEach((node, item, list) => {
    if (node.type !== 'Declaration' || isImportant(node) !== important) {
      return;
    }
    const value = valueOf(node);
    if (takesOut) {
      least += /^(?:width|height)$/.test(node.property) && /^[01](?:px)?$/.test(value) ? 1 : 0;
      for (const [name, said] of placesIn(node.property, value)) {
        if (counts(name, said) || placed[name] !== undefined || notes.hints.some((other) => other.placed?.[name] !== undefined)) {
          placed[name] = said;
        }
      }
      if (/^transition(?:-property)?$/.test(node.property)) {
        say('glides', glides(value));
      }
      if (/^(?:transform|filter|backdrop-filter|perspective)$/.test(node.property)) {
        say('moved', hint.moved === true || (value !== 'none' && !(node.property === 'transform' && restsHere(value))));
      }
      if (node.property === 'opacity') {
        say('pale', isLayerBy('opacity', value));
      }
    }
    const size = hasRooms ? sizeIn(node.property, value) : undefined;
    if (size !== undefined) {
      const [name, said] = size;
      // One that is no part takes back what another rule may have said.
      if (/%|\bvar\(/.test(said) || hint.parts?.[name] !== undefined || notes.hints.some((other) => other.parts?.[name] !== undefined)) {
        hint.parts = { ...hint.parts, [name]: said };
      }
    }
    if (snaps && node.property.startsWith('scroll-')) {
      const said = withOwnVariables(value, rule, true);
      if (node.property === 'scroll-snap-type') {
        hint.snapType = said;
      } else if (node.property === 'scroll-snap-align') {
        hint.snapAlign = said;
      } else if (node.property === 'scroll-snap-stop') {
        hint.snapStop = said;
      } else {
        const room = restRoomIn(node.property, said);
        if (room !== undefined) {
          hint.restRoom = { ...hint.restRoom, ...room };
        }
      }
    }
    if (stays && /^(?:opacity|transform)$/.test(node.property)) {
      say('layer', hint.layer === true || isLayerBy(node.property, value));
    }
    if (node.property === 'transform') {
      const moves = movesInRule(value);
      if (moves !== undefined) {
        hint.moves = moves;
      }
    }
    if (/^animation(?:-name)?$/.test(node.property) && /-aw\d/.test(value)) {
      hint.plays ??= true;
    }
    if (node.property === PLAYS_IN) {
      hint.plays = Number(value);
      list.remove(item);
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
      say('full', value === '100%');
    }
    if (node.property === 'height' && value === 'auto' && important) {
      hint.tall = false;
    }
    if (node.property === 'min-height') {
      hint.heightAtLeast = parseFloat(value) > 0;
    }
    if (node.property === 'aspect-ratio') {
      const [, across, down = '1'] = /^([\d.]+)(?:\s*\/\s*([\d.]+))?$/.exec(value) ?? [];
      hint.ratio = across === undefined ? false : Number(across) / Number(down);
    }
    if (node.property === 'display') {
      Object.assign(hint, shownAs(value));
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
    } else if (/^(?:-webkit-)?clip-path$/.test(node.property)) {
      if (isClipBySize(value) || notes.hints.some(({ clip }) => clip !== undefined)) {
        hint.clip = isClipBySize(value) ? value : '';
      }
    } else if (node.property === 'object-position') {
      hint.position = value;
    } else if (/^container(?:-type|-name)?$/.test(node.property)) {
      const { name, is } = containerIn(node.property, value)!;
      Object.assign(hint, is === undefined ? {} : { container: is }, name === undefined ? {} : { containerName: name });
    } else if (/^(?:-webkit-)?line-clamp$/.test(node.property)) {
      hint.lines = /^\d+$/.test(value) ? Number(value) : 0;
    } else if (/^list-style(?:-type|-position)?$/.test(node.property)) {
      const position = /\b(inside|outside)\b/.exec(value)?.[1];
      if (position !== undefined || node.property === 'list-style') {
        hint.listInside = position === 'inside';
      }
      const type = /(["']).*\1/s.exec(value)?.[0] ?? words(value).find((word) => !/^(?:inside|outside|inherit|initial|unset)$|\(/.test(word));
      if (type !== undefined && node.property !== 'list-style-position') {
        hint.list = type;
        if (type === 'none') {
          hint.marker = false;
        }
      }
    } else if (node.property === 'position') {
      position = value;
      say('layered', value !== 'static');
      say('apart', /absolute|fixed/.test(value));
      say('fixed', value === 'fixed');
      say('sticky', /^(?:-webkit-)?sticky$/.test(value));
    } else if (node.property === 'flex-direction' || node.property === 'flex-flow') {
      say('column', value.includes('column'));
      say('reverse', value.includes('reverse'));
      if (node.property === 'flex-flow') {
        say('wraps', /(?:^|\s)wrap/.test(value));
      }
    } else if (node.property === 'flex-wrap') {
      say('wraps', value.startsWith('wrap'));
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
      color = value.trim();
    } else if (scrollsBy(node.property, value) !== undefined) {
      hint.scroll = scrollsBy(node.property, value);
    } else if (node.property === 'text-align' && !value.startsWith('var(')) {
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
    } else if (node.property === 'touch-action') {
      hint.touch = withOwnVariables(value, rule);
    } else if (/^padding(?:-top|-bottom|-block)?$/.test(node.property) && !value.includes('(')) {
      const [above = '0px', , below = above] = value.split(/\s+/);
      if (node.property !== 'padding-bottom') {
        hint.padTop = above;
      }
      if (node.property !== 'padding-top') {
        hint.padBottom = node.property === 'padding-bottom' ? above : below;
      }
      if (isBoxBy(node.property, value)) {
        hint.boxed = true;
      }
    } else if (isBoxBy(node.property, value)) {
      hint.boxed = true;
    }
    for (const [name, thick] of edgesBy(node.property, value)) {
      // Most borders are a pixel, which a field has room for. Another is noted, and one of a pixel where it takes that back.
      if (parseFloat(thick) > 1 || hint[name] !== undefined || notes.hints.some((other) => other[name] !== undefined)) {
        hint[name] = thick;
      }
    }
    if (hasFullCorners) {
      const corners = cornersIn(node.property, value);
      if (corners !== undefined && (mayBeFull(corners) || notes.hints.some((other) => other.corners !== undefined))) {
        hint.corners = mayBeFull(corners) ? corners : '';
      }
      const edge = edgeIn(node.property, value);
      if (edge !== undefined) {
        say('edge', edge);
      }
    }
  });
  // Where one is that stays in the line, or in the window, Lynx knows by itself.
  if (Object.keys(placed).length > 0 && (position === undefined || position === 'absolute')) {
    hint.placed = placed;
  }
  if (position === 'absolute' && least === 2) {
    hint.unseen = true;
  }
  const full = rule.block.children.toArray().filter((node) => (
    node.type === 'Declaration' && isImportant(node) === important && /^(?:width|height)$/.test(node.property) && valueOf(node) === '100%'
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
    pushHint(rule, media, hint, notes, important);
  }
  for (const placement of color === undefined ? [] : placementsOf(rule, media)) {
    notes.colors?.push({ ...placement, color: color!, ...(important ? { important } : {}) });
  }
}

/**
 * `value` with what the same rule sets its variables to: Tailwind's `touch-pan-y` is `--tw-pan-y: pan-y` and
 * `touch-action: var(--tw-pan-x,) var(--tw-pan-y,)`. With `keeps`, one that another rule sets stays as it is written, for the
 * page to work out.
 */
export function withOwnVariables(value: string, rule: Rule, keeps = false): string {
  return value.replace(/var\(\s*(--[\w-]+)\s*(?:,([^()]*))?\)/g, (written, name: string, otherwise = '') => {
    const own = rule.block.children.toArray().findLast((node) => node.type === 'Declaration' && node.property === name);
    return own?.type === 'Declaration' ? valueOf(own) : keeps ? written : otherwise;
  }).trim();
}

/** Whether a `transition` is one of a place or a size. One that names nothing is of everything: `transition: 200ms`. */
function glides(transition: string): boolean {
  return transition !== 'none' && commaParts(transition).some((one) => {
    const name = words(one).find((part) => /^[a-z-]+$/.test(part) && !isEasing(part) && !/^(?:allow-discrete|normal)$/.test(part));
    return name === undefined || /^(?:all|top|right|bottom|left|inset.*|(?:min-|max-)?(?:width|height))$/.test(name);
  });
}

/** Whether a declaration says something that is another by what the box is in: any place, and a size of so many percent. */
function counts(property: PlacedBy, value: string): boolean {
  return /width|height/.test(property) ? value.includes('%') : value !== 'auto';
}

/** The widths of a border that have names. */
const THICK: Readonly<Record<string, string>> = { 0: '0px', thin: '1px', medium: '3px', thick: '5px' };

/** How thick a declaration makes the border above and below. Nothing where it says nothing of it, or only the page can tell. */
function edgesBy(property: string, value: string): readonly ['edgeTop' | 'edgeBottom', string][] {
  const [, side, width] = /^border(-top|-bottom|-block)?(-width)?$/.exec(property) ?? [];
  const isWhole = property === 'border';
  if ((side === undefined && width === undefined && !isWhole) || value.includes('var(')) {
    return [];
  }
  const thicknesses = words(value).flatMap((word) => THICK[word] ?? (/^[\d.]+[a-z]+$/.test(word) ? word : []));
  // A style alone draws a border of a browser's `medium`. Without a style there is none.
  const above = thicknesses[0] ?? (/\b(?:solid|dashed|dotted|double|groove|ridge|inset|outset)\b/.test(value) ? THICK.medium! : '0px');
  const below = width === undefined ? above : side === undefined ? thicknesses[2] ?? above : side === '-block' ? thicknesses[1] ?? above : above;
  return [
    ...(side === '-bottom' ? [] : [['edgeTop', above] as ['edgeTop', string]]),
    ...(side === '-top' ? [] : [['edgeBottom', below] as ['edgeBottom', string]]),
  ];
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

/** The elements a rule is for, by each of its selectors, as the notes tell them. */
export function placementsOf(rule: Rule, media: string): Pick<StyleHint, 'classes' | 'weight' | 'under' | 'media'>[] {
  const selectors = rule.prelude.type === 'SelectorList' ? rule.prelude.children.toArray() : [];
  return selectors.flatMap((selector) => {
    // What is for the page, `:root[data-theme="dark"]`, is not for an element in it that has the attribute too.
    const classes = isTransientSelector(selector) || isForPage(selector) || isForPart(selector) ? [] : classesOfSubject(selector);
    if (classes.length === 0) {
      return [];
    }
    const under = classesAround(selector);
    return [{ classes, ...notedWeight(selector), ...(under.length === 0 ? {} : { under }), ...(media === '' ? {} : { media }) }];
  });
}

/** The hints noted for each rule, so that what is found out later goes with them. */
const hintsOfRule = new WeakMap<Rule, StyleHint[]>();

function isImportant(node: Declaration): boolean {
  return node.important !== false && node.important !== undefined;
}

/** The rules that say all with `!important`, as they were written: some of it may be taken out of them later. */
const allImportant = new WeakSet<Rule>();

/** Note a hint for a rule's elements. `important`: it is of what the rule says with `!important`. */
export function pushHint(rule: Rule, media: string, hint: Omit<StyleHint, 'classes' | 'under' | 'media' | 'important'>, notes: CssNotes, important = allImportant.has(rule)): void {
  // Of a rule that says some with it and some without, the latter are the rule's own notes.
  const isOwn = !important || allImportant.has(rule);
  const noted = isOwn ? hintsOfRule.get(rule) : undefined;
  if (noted !== undefined) {
    noted.forEach((one) => Object.assign(one, hint));
    return;
  }
  const hints = placementsOf(rule, media).map((placement) => ({ ...placement, ...(important ? { important } : {}), ...hint }));
  if (isOwn) {
    hintsOfRule.set(rule, hints);
  }
  notes.hints.push(...hints);
}
