/**
 * `inherit`, `initial`, `unset` and `revert`, which any property takes and Lynx knows for none. It passed over them, so
 * `h1 { font: inherit }` left a title as large and as bold as a browser's first styles make it.
 *
 * - **`initial`** is written as the value it stands for: `padding: initial` is `padding: 0px`.
 * - **`unset`** is `inherit` for what a text takes from around it, and `initial` for the rest. `all: unset` says it of each
 *   property that the first styles of HTML's tags give, or an app's other rules are likely to.
 * - **`revert`** has the box shown again, for a `display`. Of other properties it is left out.
 * - **`inherit`** has to be known where it is used. So each rule that says such a property says it in a variable too, as
 *   variables do pass on:
 *
 *       .card { font-weight: 600 }   →   .card { --aw-its-font-weight: 600; font-weight: 600 }
 *       h1 { font-weight: inherit }  →   h1 { font-weight: var(--aw-its-font-weight, normal) }
 *
 *   Only the properties that some rule of the app inherits so have one. A text takes its letters from around it anyway,
 *   unless its tag has some of its own. So `button { font: inherit }` needs nothing.
 *
 * Where two rules count for one element, one with a value and one with `inherit`, the variable has the value of the first.
 */
import { generate, walk, type CssNode, type Declaration, type List, type Rule } from 'css-tree';
import { HTML_TAGS } from '../shared/html-tags.ts';
import { words } from '../shared/value-parts.ts';
import { fontByPart } from './css-fonts.ts';
import { declarationOf, valueOf, type Pair } from './css-values.ts';

const KEYWORD = /^(?:inherit|initial|unset|revert|revert-layer)$/i;

/** Whether some style of `css` may have one of these for a value. */
export function saysKeyword(css: string): boolean {
  return /:\s*(?:inherit|initial|unset|revert(?:-layer)?)\b/i.test(css);
}

/** What a property says where nothing gives it a value. A side or a corner is looked up by the whole: `margin-top` by `margin`. */
const FIRST_VALUES: Readonly<Record<string, string>> = {
  'align-content': 'stretch',
  'align-items': 'stretch',
  'align-self': 'auto',
  animation: 'none',
  appearance: 'none',
  'aspect-ratio': 'auto',
  'backdrop-filter': 'none',
  'background-color': 'transparent',
  'background-image': 'none',
  'background-position': '0% 0%',
  'background-repeat': 'repeat',
  'background-size': 'auto',
  border: 'none',
  'border-color': 'currentcolor',
  'border-radius': '0px',
  'border-style': 'none',
  'border-width': '3px',
  bottom: 'auto',
  'box-shadow': 'none',
  'box-sizing': 'content-box',
  'clip-path': 'none',
  color: 'black',
  'column-gap': '0px',
  content: 'none',
  cursor: 'default',
  display: 'inline',
  filter: 'none',
  flex: '0 1 auto',
  'flex-basis': 'auto',
  'flex-direction': 'row',
  'flex-flow': 'row nowrap',
  'flex-grow': '0',
  'flex-shrink': '1',
  'flex-wrap': 'nowrap',
  'font-family': 'sans-serif',
  'font-size': '16px',
  'font-style': 'normal',
  'font-weight': 'normal',
  gap: '0px',
  'grid-auto-flow': 'row',
  'grid-column': 'auto',
  'grid-row': 'auto',
  'grid-template-columns': 'none',
  'grid-template-rows': 'none',
  height: 'auto',
  'justify-content': 'flex-start',
  'justify-items': 'stretch',
  'justify-self': 'auto',
  left: 'auto',
  'letter-spacing': '0px',
  'line-height': 'normal',
  'list-style': 'disc outside',
  'list-style-type': 'disc',
  margin: '0px',
  'mask-image': 'none',
  'max-height': 'none',
  'max-width': 'none',
  'min-height': '0px',
  'min-width': '0px',
  'object-fit': 'fill',
  'object-position': '50% 50%',
  opacity: '1',
  order: '0',
  outline: 'none',
  overflow: 'visible',
  'overflow-x': 'visible',
  'overflow-y': 'visible',
  padding: '0px',
  'pointer-events': 'auto',
  position: 'static',
  right: 'auto',
  rotate: 'none',
  'row-gap': '0px',
  scale: 'none',
  'text-align': 'start',
  'text-decoration': 'none',
  'text-indent': '0px',
  'text-overflow': 'clip',
  'text-shadow': 'none',
  'text-transform': 'none',
  top: 'auto',
  'touch-action': 'auto',
  transform: 'none',
  transition: 'none',
  translate: 'none',
  'vertical-align': 'baseline',
  visibility: 'visible',
  'white-space': 'normal',
  width: 'auto',
  'word-break': 'normal',
  'z-index': 'auto',
};

/** What an element takes from around it when nothing says it of the element itself. */
const PASSED_ON = /^(?:color|cursor|direction|font(?:-.*)?|hyphens|letter-spacing|line-height|list-style(?:-.*)?|pointer-events|quotes|tab-size|text-(?:align|indent|shadow|transform|wrap.*)|visibility|white-space|word-(?:break|spacing)|overflow-wrap|caret-color|accent-color)$/;

/** Those that `inherit` is written out for, by a variable. For the others Lynx and the page have ways of their own, or none. */
const FOLLOWED = /^(?:font-(?:weight|style|family)|line-height|letter-spacing|text-align|white-space|box-sizing|background(?:-color)?|border(?:-color|-radius)?|(?:min-|max-)?(?:width|height)|padding|margin|gap|opacity)$/;

/** The tags whose letters are not those around them (`lynx/styles/html.css`), by what they have of their own. */
const OWN_LETTERS: Readonly<Record<string, RegExp>> = {
  'font-weight': /^(?:strong|b|h[1-6]|th)$/,
  'font-style': /^(?:em|i|cite|var|address)$/,
  'font-family': /^(?:code|kbd|samp|pre)$/,
  'font-size': /^(?:h[1-6]|small|sub|sup)$/,
  'line-height': /^input$/,
  'text-align': /^(?:button|caption|th)$/,
  color: /^mark$/,
};

/** What a `font` says all at once. */
const FONT_PARTS = ['font-style', 'font-weight', 'font-size', 'line-height', 'font-family'];

/** What `all: unset` says it of: what the first styles of HTML's tags give, and what rules for a whole group of elements do. */
const ALL = [
  ...FONT_PARTS, 'color', 'text-align', 'text-decoration', 'text-transform', 'letter-spacing', 'white-space', 'display', 'appearance',
  'background', 'border', 'border-radius', 'box-shadow', 'outline', 'margin', 'padding', 'width', 'height', 'min-width', 'min-height',
  'max-width', 'max-height', 'box-sizing', 'list-style', 'cursor', 'opacity', 'transform',
];

/** Write out what the styles of an app say with these words. All of its files, as one may inherit what another says. */
export function writeOutKeywords(asts: readonly CssNode[]): void {
  const followed = new Set<string>();
  asts.forEach((ast) => forRules(ast, (rule, inSteps) => writeOutRule(rule, inSteps, followed)));
  if (followed.size > 0) {
    asts.forEach((ast) => forRules(ast, (rule, inSteps) => {
      if (!inSteps) {
        follow(rule.block.children, followed);
      }
    }));
  }
}

function forRules(ast: CssNode, visit: (rule: Rule, inSteps: boolean) => void): void {
  walk(ast, {
    visit: 'Rule',
    enter(rule) {
      visit(rule, this.atrule?.name.endsWith('keyframes') === true);
    },
  });
}

/** The variable that says what a property is around an element. */
function variableOf(property: string): string {
  return `--aw-its-${property}`;
}

function writeOutRule(rule: Rule, inSteps: boolean, followed: Set<string>): void {
  const declarations = rule.block.children;
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration' || node.property.startsWith('--') || !KEYWORD.test(valueOf(node))) {
      return;
    }
    const keyword = valueOf(node).toLowerCase();
    const property = node.property.toLowerCase();
    const written = (property === 'all' ? (/^revert|^inherit/.test(keyword) ? [] : ALL) : property === 'font' ? FONT_PARTS : [property])
      .flatMap((name) => valueFor(name, keyword, rule, inSteps, followed))
      // Said with all others, one that nothing is known for needs no word.
      .filter(([name, value]) => name === property || name === 'color' || value !== 'inherit');
    if (written.length === 1 && written[0]![0] === property && written[0]![1] === keyword) {
      return;
    }
    written.forEach((pair) => {
      const declaration = declarationOf(pair);
      if (declaration.type === 'Declaration') {
        declaration.important = node.important;
      }
      declarations.insert(declarations.createItem(declaration), item);
    });
    declarations.remove(item);
  });
}

/** What a property is with one of these words, in words that Lynx knows. None where nothing has to be said. */
function valueFor(property: string, keyword: string, rule: Rule, inSteps: boolean, followed: Set<string>): Pair[] {
  if (keyword.startsWith('revert')) {
    return property === 'display' ? [[property, 'block']] : [];
  }
  const isPassedOn = PASSED_ON.test(property);
  if (keyword === 'initial' || (keyword === 'unset' && !isPassedOn)) {
    return property === 'background'
      ? [['background-color', 'transparent'], ['background-image', 'none']]
      : [[property, firstValue(property) ?? keyword]];
  }

  // `inherit`, or `unset` of what comes from around the element.
  if (isPassedOn && !isOwn(property, rule)) {
    // `color` is noted for the page as it is.
    return property === 'color' ? [[property, 'inherit']] : [];
  }
  if (property === 'font-size') {
    return [[property, '1em']];
  }
  if (property === 'text-decoration') {
    return [[property, 'none']];
  }
  if (inSteps || !FOLLOWED.test(property)) {
    return [[property, 'inherit']];
  }
  followed.add(property);
  if (property === 'background') {
    return [['background-color', `var(${variableOf('background-color')}, transparent)`], ['background-image', `var(${variableOf('background-image')}, none)`]];
  }
  return [[property, `var(${variableOf(property)}, ${firstValue(property)})`]];
}

function firstValue(property: string): string | undefined {
  const [, box, part] = /^(margin|padding|border)-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?(?:-(width|style|color))?$/.exec(property) ?? [];
  if (box !== undefined) {
    return FIRST_VALUES[part === undefined ? box : `${box}-${part}`];
  }
  return /^border-.*-radius$/.test(property) ? '0px' : FIRST_VALUES[property];
}

/** Whether some element of a rule may have a value of its own for what it otherwise takes from around it, by its tag or by another rule. */
function isOwn(property: string, { prelude }: Rule): boolean {
  const selectors = prelude.type === 'SelectorList' ? prelude.children.toArray() : [];
  return selectors.some((selector) => {
    const tag = selector.type === 'Selector' ? tagOf(selector.children) : undefined;
    return tag === undefined || !HTML_TAGS.has(tag) || (OWN_LETTERS[property]?.test(tag) ?? false);
  });
}

/** The tag of the element that a selector is for, where it names one and nothing else. */
function tagOf(parts: List<CssNode>): string | undefined {
  const all = parts.toArray();
  const subject = all.slice(all.findLastIndex(({ type }) => type === 'Combinator') + 1);
  const [only, ...others] = subject;
  return only?.type === 'TypeSelector' && others.every((part) => part.type === 'PseudoClassSelector' && part.name === 'where') ? only.name : undefined;
}

/** Have a rule say in a variable too what others take from it. */
function follow(declarations: List<CssNode>, followed: ReadonlySet<string>): void {
  if (FONT_PARTS.some((name) => followed.has(name))) {
    fontByPart(declarations);
  }
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration') {
      return;
    }
    for (const [name, value] of saidFor(node, followed)) {
      const variable = declarationOf([variableOf(name), value]);
      if (variable.type === 'Declaration') {
        variable.important = node.important;
      }
      declarations.insert(declarations.createItem(variable), item);
    }
  });
}

/** What a declaration says for those within, by the properties that some rule inherits. */
function saidFor(node: Declaration, followed: ReadonlySet<string>): Pair[] {
  const { property } = node;
  const value = generate(node.value);
  if (value.includes('--aw-its-') || KEYWORD.test(value)) {
    return [];
  }
  if (!property.startsWith('background')) {
    return followed.has(property) ? [[property, value]] : [];
  }
  const isColor = property === 'background-color' || (words(value).length === 1 && !/^none$|\burl\(|gradient\(/.test(value));
  return [
    ...(isColor && (followed.has('background') || followed.has('background-color')) ? [['background-color', value] as const] : []),
    ...(property === 'background-image' && followed.has('background') ? [[property, value] as const] : []),
  ];
}
