/**
 * What changes the styles of many elements at once, noted for the page: the size of the window, whether the page is dark or
 * light, the variables, and the classes that a style looks for further out.
 */
import { generate, walk, type CssNode, type Rule } from 'css-tree';
import { TAG_CLASSES, notedWeight } from './css-weights.ts';
import type { CssContext } from './css-context.ts';
import { placementsOf } from './css-hints.ts';
import type { CssNotes } from './css-notes.ts';
import { classesIn, classesOfSubject, isForPage } from './css-selectors.ts';
import { valueOf } from './css-values.ts';
import { INHERITED, SCOPE_CLASS_PREFIX } from '../shared/lynx-names.ts';

/** Note the sizes of the window at which a `@media` begins or ends. */
export function noteBreakpoints(ast: CssNode, notes: CssNotes): void {
  walk(ast, {
    visit: 'Atrule',
    enter({ name, prelude }) {
      if (name !== 'media' || prelude === null) {
        return;
      }
      for (const [condition] of generate(prelude).matchAll(/\([^()]*\)/g)) {
        const of = /\b(width|height)\b/.exec(condition)?.[1] as 'width' | 'height' | undefined;
        for (const [, size, unit] of of === undefined ? [] : condition.matchAll(/([\d.]+)(px|r?em)/g)) {
          notes.breakpoints.push({ of: of!, at: Number(size) * (unit === 'px' ? 1 : 16) });
        }
      }
    },
  });
}

/** Note a rule that says whether the page itself is light or dark: `:root[data-theme='dark'] { color-scheme: dark }`. */
export function noteScheme(rule: Rule, media: string, notes: CssNotes): void {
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

/** Note custom properties and `color` set on `:root` or `page` so `var(--x)` SVG colors follow the active theme. */
export function notePageVars(rule: Rule, media: string, notes: CssNotes): void {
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
        notes.vars?.push({ classes, ...notedWeight(selector), ...(media === '' ? {} : { media }), name, value });
      }
      if (pageColor !== undefined) {
        notes.colors?.push({
          classes: ['aw-page', ...classes],
          ...notedWeight(selector),
          ...(media === '' ? {} : { media }),
          color: pageColor.value,
          ...(pageColor.important ? { important: true } : {}),
        });
      }
    }
  });
}

/** Note the variables a rule sets on elements in the page, as far as the page has to know them (`ScopedVars`). */
export function noteScopedVars(rule: Rule, media: string, { asked, notes }: CssContext): void {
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
    const after = notes.vars?.length ?? 0;
    notes.scopedVars?.push(...placementsOf(rule, media).map((placement) => ({ ...placement, vars, ...(after === 0 ? {} : { after }) })));
  }
}

/**
 * Note the classes by which an element changes the styles of those in it: `dark` in `.dark .card`, and `brand` in
 * `.brand { --accent: teal }`, as a variable counts for all within. A page that rests is out of Lynx's tree, and by these
 * the page knows whether its styles are still right as it returns (`lynx/styles/surroundings.ts`).
 */
export function noteSurroundings(rule: Rule, notes: CssNotes): void {
  if (rule.prelude.type !== 'SelectorList' || notes.around === undefined) {
    return;
  }
  const { around } = notes;
  const setsVariable = rule.block.children.some((node) => node.type === 'Declaration' && node.property.startsWith('--'));
  rule.prelude.children.forEach((selector) => {
    const { outer, subject } = halvesOf(selector);
    noteChanging(setsVariable ? [...outer, ...subject] : outer, around);
  });
}

/**
 * Note the classes that may give an element a color or a font of its own: `active` in `.tool.active { color: white }`, for
 * the element itself, and in `.tool.active .label { color: white }`, for what is in it. Lynx has to be told when one of
 * them comes or goes (`lynx/styles/inherited.ts`).
 */
export function noteInherited(ast: CssNode, notes: CssNotes): void {
  const { inherited } = notes;
  if (inherited === undefined) {
    return;
  }
  walk(ast, {
    visit: 'Rule',
    enter(rule) {
      if (
        rule.prelude.type !== 'SelectorList'
        || !rule.block.children.some((node) => node.type === 'Declaration' && IS_INHERITED.has(node.property))
      ) {
        return;
      }
      rule.prelude.children.forEach((selector) => {
        const { outer, subject } = halvesOf(selector);
        noteChanging(subject, inherited.own);
        noteChanging(outer, inherited.within);
      });
    },
  });
}

const IS_INHERITED: ReadonlySet<string> = new Set(INHERITED);

/** The parts of a selector that are about the element it is for, and those about what that is in or beside. */
function halvesOf(selector: CssNode): { readonly outer: readonly CssNode[]; readonly subject: readonly CssNode[] } {
  const parts = selector.type === 'Selector' ? selector.children.toArray() : [];
  const start = parts.findLastIndex((part) => part.type === 'Combinator') + 1;
  return { outer: parts.slice(0, start), subject: parts.slice(start) };
}

/** Add the classes in `parts` to `names`, but those that an element has for good: its tag's and its component's. */
function noteChanging(parts: readonly CssNode[], names: string[]): void {
  for (const part of parts) {
    // One within `:not()` too: `:root:not(.light) .card` changes as `light` comes and goes.
    walk(part, (node) => {
      if (
        node.type === 'ClassSelector' && !node.name.startsWith(SCOPE_CLASS_PREFIX) && !TAG_CLASSES.has(node.name)
        && !names.includes(node.name)
      ) {
        names.push(node.name);
      }
    });
  }
}
