/**
 * How one page gives way to the next, as the web's View Transitions have it. A browser takes a picture of both pages and has
 * CSS move the two. Here the pages themselves move, and get classes for what the rules select them by
 * (`lynx/pages/view-transition.ts`):
 *
 *     ::view-transition-old(page) { animation: away 200ms }   →   .aw-vt-old.aw-vt-n-page { animation: away 200ms }
 *     :root:active-view-transition-type(back)::view-transition-new(.slide)   →   .aw-vt-new.aw-vt-c-slide.aw-vt-t-back
 *
 * A group is the box around the two in a browser, and moves from the place of the one to that of the other. There is none
 * here, but how long it takes counts for both pages, so that goes to them. What says where the pictures lie in it has nothing
 * to say, as the pages lie right already.
 */
import { generate, parse, walk, type CssNode, type Declaration, type Rule, type Selector } from 'css-tree';
import { drawsBox } from '../shared/paints.ts';
import { ANY_GROUP, COVERS, PAGE_BACK, SIDES, transitionClass } from '../shared/transition-classes.ts';
import type { CssNotes } from './css-notes.ts';
import { rulesIn } from './css-read.ts';

const START = 'view-transition';

/**
 * What a rule for a page says of the picture's place, or of how a browser blends the two. A `z-index` orders the two in their
 * group. Here it would have the page lie over all there is, such as the app's bar of tabs, so the page puts it in its place
 * by itself (`CssNotes.oldOver`).
 */
const OF_THE_PICTURE = /^(?:top|right|bottom|left|inset.*|position|(?:min-|max-)?(?:width|height|inline-size|block-size)|object-.*|mix-blend-mode|isolation|overflow.*|z-index|clip-path)$/;

/** Rules for a look in which one page comes over the other. */
export const HAS_COVER = new RegExp(`::${START}-(?:old|new)\\([^)]*\\.(?:${[...COVERS].join('|')})\\b`);

const BACKGROUND = /^background(?:-color|-image)?$/;

/** What a page takes over from the group around it. */
const FROM_THE_GROUP = /^animation-(?:duration|delay|timing-function)$/;

/** The first time in a shorthand is how long it takes. */
const FIRST_TIME = /(?<![\w.-])\d*\.?\d+m?s\b/i;

export function transitionsAsClasses(ast: CssNode, notes: CssNotes): void {
  if (!generate(ast).includes(START)) {
    return;
  }
  walk(ast, {
    visit: 'Rule',
    enter(rule, item, list) {
      if (item === null || list === null || rule.prelude.type !== 'SelectorList') {
        return;
      }
      const selectors = rule.prelude.children;
      const ofGroups: string[] = [];
      let ofPages = 0;
      selectors.forEach((selector, place) => {
        const said = selector.type === 'Selector' ? saidBy(selector) : undefined;
        if (said === undefined) {
          return;
        }
        if (said.of === 'group') {
          ofGroups.push(...said.selectors);
        } else if (said.of === 'page') {
          ofPages += 1;
          selectors.insertList(selectorsFrom(said.selectors), place);
        }
        selectors.remove(place);
      });

      if (ofGroups.length > 0) {
        const times = timesOf(rule);
        if (times !== '') {
          list.insertData(ruleFrom(`${ofGroups.join(',')}{${times}}`), item);
        }
      }
      if (selectors.isEmpty) {
        list.remove(item);
        return;
      }
      const isOfPages = ofPages > 0;
      if (isOfPages && rule.block.children.some((node) => node.type === 'Declaration' && node.property === 'z-index' && Number(generate(node.value)) > 0)) {
        const over = selectors.toArray().map((selector) => generate(selector).slice(1).split('.')).filter((classes) => classes[0] === SIDES.old);
        notes.oldOver = [...notes.oldOver ?? [], ...over];
      }
      const { children } = rule.block;
      const before = children.size;
      children.forEach((declaration, place) => {
        if (declaration.type === 'Declaration' && (
          declaration.property === `${START}-name` || declaration.property === `${START}-class` || (isOfPages && OF_THE_PICTURE.test(declaration.property))
        )) {
          children.remove(place);
        }
      });
      if (children.isEmpty && before > 0) {
        list.remove(item);
      }
    },
  });
}

/**
 * Have the page know which boxes have a background, for a page that has none of its own and comes over another. A box stands
 * under it then, with the classes of the nearest one around that has. The page itself is in no class, so what its rules say of
 * the background is said for one too.
 */
export function noteBackgrounds(ast: CssNode, notes: CssNotes): void {
  const found = new Set(notes.backs);
  for (const { subjects, said } of rulesIn(ast)) {
    if ([...said].some(([property, value]) => BACKGROUND.test(property) && drawsBox(property, value))) {
      for (const classes of subjects) {
        const name = classes.findLast((one) => !one.startsWith('aw-s-'));
        if (name !== undefined) {
          found.add(name);
        }
      }
    }
  }
  notes.backs = [...found];
}

/** `body { background: … }`, for a box that is to look as the page does behind it. */
export function pageBackgroundApart(ast: CssNode): void {
  walk(ast, {
    visit: 'Rule',
    enter(rule, item, list) {
      if (item === null || list === null || rule.prelude.type !== 'SelectorList') {
        return;
      }
      const forPage = rule.prelude.children.toArray().map((selector) => generate(selector)).filter((selector) => FOR_PAGE.test(selector));
      const said = rule.block.children.toArray().filter((node) => node.type === 'Declaration' && node.property.startsWith('background')).map((node) => generate(node));
      if (forPage.length > 0 && said.length > 0) {
        list.insertData(ruleFrom(`${forPage.map((selector) => `${selector} .${PAGE_BACK}`).join(',')}{${said.join(';')}}`), item);
      }
    },
  });
}

/** `body`, `:root[data-theme="dark"]`, `html.dark`. */
const FOR_PAGE = /^(?:html|body|:root)(?![\w-])[^\s>+~]*$/;

function ruleFrom(text: string): CssNode {
  return (parse(text) as unknown as { readonly children: { readonly first: CssNode } }).children.first;
}

interface Said {
  /** Nothing is what has no such thing here: the layer over the page, or a page that has no other beside it. */
  readonly of: 'page' | 'group' | 'nothing';
  readonly selectors: readonly string[];
}

/** What a selector says of the two pages, in classes. Undefined for any other selector. */
function saidBy(selector: Selector): Said | undefined {
  const parts = selector.children.toArray();
  const at = parts.findIndex((part) => part.type === 'PseudoElementSelector' && part.name.startsWith(START));
  if (at === -1) {
    // `:root:active-view-transition .title`: nothing on a native page is told that one is going on.
    return parts.some((part) => part.type === 'PseudoClassSelector' && part.name.startsWith(`active-${START}`)) ? NOTHING : undefined;
  }
  const { name, children } = parts[at] as Extract<CssNode, { type: 'PseudoElementSelector' }>;
  const which = name.slice(START.length + 1);
  const asked = children === null ? '' : children.toArray().map((child) => generate(child)).join('').trim();
  const types = typesOf(parts.slice(0, at));
  if (types === undefined || asked === '' || at !== parts.length - 1) {
    return NOTHING;
  }

  const [called, ...looks] = asked.split('.').map((word) => word.trim());
  const more = looks.map((look) => transitionClass('look', look));
  const ways = (first: readonly string[]) => (types.length === 0 ? [undefined] : types)
    .map((type) => `.${[...first, ...more, ...(type === undefined ? [] : [transitionClass('type', type)])].join('.')}`);
  const isAny = called === '*' || called === '';
  if (which === 'group' || which === 'image-pair') {
    return { of: 'group', selectors: ways([isAny ? ANY_GROUP : transitionClass('group', called!)]) };
  }
  if (which !== 'old' && which !== 'new') {
    return NOTHING;
  }
  return { of: 'page', selectors: ways([SIDES[which], ...(isAny ? [] : [transitionClass('name', called!)])]) };
}

const NOTHING: Said = { of: 'nothing', selectors: [] };

/** The types that what stands before the pages asks for: any of them will do. Undefined where it asks for something else. */
function typesOf(parts: readonly CssNode[]): readonly string[] | undefined {
  let types: readonly string[] = [];
  for (const part of parts) {
    if (part.type === 'PseudoClassSelector' && part.name === `active-${START}-type` && part.children !== null) {
      types = part.children.toArray().map((child) => generate(child)).join('').split(',').map((type) => type.trim());
    } else if (!(part.type === 'PseudoClassSelector' && (part.name === 'root' || part.name === `active-${START}`)) && !(part.type === 'TypeSelector' && part.name === 'html')) {
      return undefined;
    }
  }
  return types;
}

/** How long the group takes, for the two pages. */
function timesOf(rule: Rule): string {
  return rule.block.children.toArray().filter((node): node is Declaration => node.type === 'Declaration').flatMap(({ property, value }) => {
    const text = generate(value);
    if (FROM_THE_GROUP.test(property)) {
      return [`${property}:${text}`];
    }
    const time = property === 'animation' ? FIRST_TIME.exec(text)?.[0] : undefined;
    return time === undefined ? [] : [`animation-duration:${time}`];
  }).join(';');
}

function selectorsFrom(texts: readonly string[]) {
  const list = parse(texts.join(','), { context: 'selectorList' });
  if (list.type !== 'SelectorList') {
    throw new Error('auwla: a rule for a page that gives way to another could not be read.');
  }
  return list.children;
}
