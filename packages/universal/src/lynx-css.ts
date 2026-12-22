/**
 * Auwla's scoped CSS, rewritten for Lynx.
 *
 * A component's `<style>` compiles to ordinary CSS whose local selectors end in
 * `:where([data-aw-s-…])`, the scope attribute JSX+ puts on the component's elements
 * (`wiki2/spec/style-scopes.md`). Lynx CSS has class, id, type and combinator selectors, but no
 * attribute selectors and no `:where` (https://lynxjs.org/api/css/selectors). The native tree
 * turns each scope attribute into a class instead (`lynx/native-tree.ts`), so this rewrite turns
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
 * And one value: `env(safe-area-inset-top)` and the other three edges, which Lynx on Android gives
 * no size, become variables the page sets (`lynx/safe-area.ts`).
 *
 * `backdrop-filter: blur(…)` is taken out, and noted for the native tree, which has Lynx's own element do it.
 *
 * Everything else is passed on as written.
 */
import { generate, List, parse, walk, type CssNode, type ListItem } from 'css-tree';

const SCOPE_ATTRIBUTE_PREFIX = 'data-aw-s-';
const SCOPE_CLASS_PREFIX = 'aw-s-';
const DISABLED_CLASS = 'aw-disabled';
const CURRENT_CLASS = 'aw-current';
/** An edge of the safe area, as `env()` names it, and the variable that holds its size here. */
const SAFE_AREA_NAME = /^safe-area-inset-(?:top|right|bottom|left)$/;
const SAFE_AREA_VARIABLE_PREFIX = '--auwla-';
const DOCUMENT_ELEMENTS = new Set(['body', 'html']);

/** A rule's `backdrop-filter: blur(…)`: the classes of the element it selects, and how far (`lynx/backdrop.ts`). */
export interface BackdropBlur {
  readonly classes: readonly string[];
  readonly radius: string;
}

/** `css` as Lynx takes it. What it can't take, but the native tree can do, is added to `blurs`. */
export function toLynxCss(css: string, blurs: BackdropBlur[] = []): string {
  const ast = parse(css);

  walk(ast, {
    enter(node: CssNode, item: ListItem<CssNode> | null, list: List<CssNode> | null) {
      if (item === null || list === null) {
        return;
      }

      const replacement = nativeSelector(node) ?? safeAreaVariable(node);
      if (replacement !== null) {
        list.replace(item, list.createItem(replacement));
      }
    },
  });

  // Once the scopes are classes.
  walk(ast, {
    visit: 'Rule',
    enter(rule) {
      const radius = takeBackdropBlur(rule.block.children);
      if (radius !== undefined && rule.prelude.type === 'SelectorList') {
        rule.prelude.children.forEach((selector) => {
          blurs.push({ classes: classesOfSubject(selector), radius });
        });
      }
    },
  });

  return generate(ast);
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

/** The classes of the element a selector is about: those after its last space, `>` and the like. */
function classesOfSubject(selector: CssNode): string[] {
  if (selector.type !== 'Selector') {
    return [];
  }
  const parts = selector.children.toArray();
  const last = parts.findLastIndex((part) => part.type === 'Combinator');
  return parts.slice(last + 1).flatMap((part) => (part.type === 'ClassSelector' ? [part.name] : []));
}

/** The native counterpart of one simple selector, or null to keep it as written. */
function nativeSelector(node: CssNode): CssNode | null {
  if (node.type === 'PseudoClassSelector' && node.name === 'where') {
    const scope = scopeAttribute(node);
    return scope === null ? null : { type: 'ClassSelector', name: SCOPE_CLASS_PREFIX + scope };
  }

  if (node.type === 'PseudoClassSelector' && node.name === 'disabled') {
    return { type: 'ClassSelector', name: DISABLED_CLASS };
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

  return null;
}

/**
 * `env(safe-area-inset-top)` as the variable that holds its size: `var(--auwla-safe-area-inset-top,
 * 0px)`. A fallback of its own is dropped, as a browser never uses it for a name it knows. Null for
 * anything else.
 */
function safeAreaVariable(node: CssNode): CssNode | null {
  if (node.type !== 'Function' || node.name !== 'env') {
    return null;
  }

  const name = node.children.first;
  if (name?.type !== 'Identifier' || !SAFE_AREA_NAME.test(name.name)) {
    return null;
  }

  return {
    type: 'Function',
    name: 'var',
    children: new List<CssNode>().fromArray([
      { type: 'Identifier', name: SAFE_AREA_VARIABLE_PREFIX + name.name },
      { type: 'Operator', value: ',' },
      { type: 'Dimension', value: '0', unit: 'px' },
    ]),
  };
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
