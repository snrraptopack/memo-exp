/**
 * Outlines, rings, patterns and blurs, which Lynx draws in other ways or not at all.
 */
import { generate, parse, walk, type CssNode, type List, type ListItem, type Rule } from 'css-tree';
import type { CssNotes } from './css-notes.ts';
import { layerOf } from './css-repeats.ts';
import { classesOfSubject, isForPart } from './css-selectors.ts';
import { commaParts } from './css-sizes.ts';
import { declarationOf, stopsByBox, stopsInPercent, valueOf, type MeasuredStop } from './css-values.ts';

/** Take `backdrop-filter` out of a rule, and note how far it blurs what is behind the rule's elements. */
export function takeBackdropBlur(rule: Rule, notes: CssNotes): void {
  const { children } = rule.block;
  let radius: string | undefined;
  children.forEach((declaration, item) => {
    if (declaration.type === 'Declaration' && /^(?:-webkit-)?backdrop-filter$/.test(declaration.property)) {
      radius = /\bblur\(\s*([^)]+?)\s*\)/.exec(generate(declaration.value))?.[1] ?? radius;
      children.remove(item);
    }
  });
  if (radius === undefined || rule.prelude.type !== 'SelectorList') {
    return;
  }
  for (const selector of rule.prelude.children.toArray()) {
    if (!isForPart(selector)) {
      notes.blurs.push({ classes: classesOfSubject(selector), radius });
    }
  }
}

/** A size with which a background fills its box once, in each direction. */
const FILLS = /^(?:auto|cover|contain|100%|inherit|initial|unset|none)$/;

/** Whether some rule of `css` repeats a background in tiles of a size: `background-size: 22px 22px`. */
export function laysTiles(css: string): boolean {
  if (!css.includes('background')) {
    return false;
  }
  let found = false;
  walk(parse(css), {
    visit: 'Block',
    enter(block) {
      const said = block.children.toArray().flatMap((node) => (
        node.type === 'Declaration' && node.property.startsWith('background') ? [{ property: node.property, value: withoutBrackets(valueOf(node)) }] : []
      ));
      const sizes = said.flatMap(({ property, value }) => {
        if (property === 'background-size') {
          // A number and a name may stand together after `generate`: `100%auto`.
          return value.match(/[\d.]+(?:%|[a-z]+)?|[a-z-]+/gi) ?? [];
        }
        // In the shorthand it follows the place, after a slash: `url(dots.png) 0 0 / 22px 22px`.
        return [...value.matchAll(/\/\s*([^\s,]+)/g)].map(([, size]) => size!);
      });
      const repeats = !said.some(({ value }) => /\bno-repeat\b/.test(value));
      found ||= repeats && sizes.some((size) => !FILLS.test(size));
    },
  });
  return found;
}

/** `value` with nothing in its brackets, which may hold slashes and commas of their own: `rgb(0 0 0 / 5%)`. */
function withoutBrackets(value: string): string {
  const shorter = value.replace(/\([^()]+\)/g, '()');
  return shorter === value ? value : withoutBrackets(shorter);
}

/** The variable with the ring of `outlineWithOffsetAsShadow`. */
const RING = '--aw-ring';

/**
 * Lynx ignores `outline-offset` and always draws `outline` as a sharp rectangle even on
 * `border-radius: 50%` circles. When a rule sets both `outline` and `outline-offset` (without a
 * `box-shadow` of its own), rewrite them as a rounded `box-shadow` ring that follows `border-radius`.
 *
 * The ring is in a variable, so that `outline: none` in another rule for the same element takes it away again, and leaves
 * a shadow of the app's own alone.
 */
export function outlineWithOffsetAsShadow(declarations: List<CssNode>, hasRings: boolean): void {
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
export function collectPaddedInsetRingClasses(ast: CssNode): Set<string> {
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
export function insetRingAsBorder(rule: Rule, paddedInsetRings: ReadonlySet<string>): void {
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
 * The gradients of a rule with their stops as Lynx takes them, which knows no lengths there and leaves such a gradient out.
 * In a tile of so many pixels a length is a part of that (`stopsInPercent`). Of any other box the page has to measure it:
 * those stops are given back (`stopsByBox`).
 */
export function gradientStops(declarations: List<CssNode>): readonly MeasuredStop[] {
  const sizeOf = (node: CssNode) => (node.type === 'Declaration' && node.property === 'background-size' ? valueOf(node) : undefined);
  const sizes = commaParts(declarations.toArray().map(sizeOf).findLast((value) => value !== undefined) ?? 'auto');
  const stops: MeasuredStop[] = [];
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration' || !/^background(?:-image)?$/.test(node.property)) {
      return;
    }
    const value = valueOf(node);
    if (!/\b(?:linear|radial)-gradient\(/.test(value)) {
      return;
    }
    // Each picture has a size of its own, and with fewer sizes than pictures those begin again.
    const written = commaParts(value).map((image, index) => {
      // One in the shorthand itself, `… 0 0 / 20px 20px`, where nothing else gives one.
      const own = sizes.join() === 'auto' ? layerOf(image)?.size : undefined;
      const size = own ?? sizes[index % sizes.length]!;
      const [, width, height = width] = /^([\d.]+)px(?: ([\d.]+)px)?$/.exec(size) ?? [];
      if (width !== undefined) {
        return stopsInPercent(image, [Number(width), Number(height)]);
      }
      const part = partOfBox(size);
      if (part === undefined) {
        return image;
      }
      const measured = stopsByBox(image, part);
      stops.push(...measured.stops);
      return measured.images;
    }).join(', ');
    if (written !== commaParts(value).join(', ')) {
      const declaration = declarationOf([node.property, written]);
      if (declaration.type === 'Declaration') {
        declaration.important = node.important;
      }
      declarations.replace(item, declarations.createItem(declaration));
    }
  });
  return stops;
}

/** How much of its box a gradient takes with this `background-size`, across and down. Undefined where that is not clear. */
function partOfBox(size: string): readonly [number, number] | undefined {
  if (/^(?:auto(?: auto)?|cover|contain)$/.test(size)) {
    return [1, 1];
  }
  const [, across, down] = /^([\d.]+)%(?: (?:([\d.]+)%|auto))?$/.exec(size) ?? [];
  return across === undefined ? undefined : [Number(across) / 100, down === undefined ? 1 : Number(down) / 100];
}
