/**
 * `@layer`, which Lynx does not know: it left out all that is in one.
 *
 * The rules of a later layer win over those of an earlier one, however much these name, and what is in no layer wins over
 * them all. Lynx counts only how much a selector names, and then the order. So the rules of the layers go first, layer by
 * layer, and all in a later one name as much more as the heaviest before them weighs:
 *
 *     @layer base, tools; .a { … } @layer tools { .b { … } } @layer base { .c.d { … } }   →   .c.d { … } .b.b.b { … } .a.a.a.a { … }
 */
import { clone, generate, List, parse, walk, type Atrule, type CssNode, type ListItem, type Selector } from 'css-tree';
import { HTML_TAGS } from '../shared/html-tags.ts';
import { HTML_CLASS } from '../shared/lynx-names.ts';
import { scopeAttribute } from './css-selectors.ts';
import { scaleOf, weightInCss, type CssScale } from './css-weights.ts';

/** The rules of one layer, in the order they came, each with the `@media` and the like it is in. */
interface Layer {
  readonly name: string;
  readonly rules: CssNode[];
}

/** The style sheets of an app without `@layer`: all of them together, as a layer goes through all. */
export function withoutLayers(sheets: readonly string[], scale: CssScale = scaleOf(sheets)): string[] {
  if (!sheets.some((css) => /@layer\b/.test(css))) {
    return [...sheets];
  }
  const layers: Layer[] = [];
  const asts = sheets.map((css) => (css === '' ? undefined : parse(css, { parseCustomProperty: false })));
  const first = sheets.findIndex((css) => /@layer\b/.test(css));
  asts.forEach((ast) => {
    if (ast?.type === 'StyleSheet') {
      takeLayers(ast.children, '', layers, []);
    }
  });

  let most = 0;
  const inLayers = layers.flatMap(({ rules }) => {
    most = Math.max(most, weighOver(most, rules, scale));
    return rules;
  });
  weighOver(most, asts.filter((ast) => ast !== undefined), scale);
  return asts.map((ast, index) => {
    if (ast === undefined) {
      return sheets[index]!;
    }
    return `${index === first ? inLayers.map((rule) => generate(rule)).join('') : ''}${generate(ast)}`;
  });
}

/** `@property --turn { initial-value: 0deg }`, which Lynx does not know: the page has that value to begin with. */
export function withFirstValues(css: string): string {
  if (!/@property\b/.test(css)) {
    return css;
  }
  const ast = parse(css, { parseCustomProperty: false });
  const values: string[] = [];
  walk(ast, {
    visit: 'Atrule',
    enter(node, item, list) {
      if (node.name !== 'property' || node.prelude === null || node.block === null || item === null || list === null) {
        return;
      }
      const value = node.block.children.toArray().find((one) => one.type === 'Declaration' && one.property === 'initial-value');
      if (value?.type === 'Declaration') {
        values.push(`${generate(node.prelude)}:${generate(value.value)}`);
      }
      list.remove(item);
    },
  });
  return `${values.length === 0 ? '' : `:root{${values.join(';')}}`}${generate(ast)}`;
}

/** Take the layers out of `list`, which is in the layer `outer` and in the conditions `around`. */
function takeLayers(list: List<CssNode>, outer: string, layers: Layer[], around: readonly Atrule[]): void {
  list.forEach((node, item) => {
    if (node.type !== 'Atrule') {
      return;
    }
    if (node.name !== 'layer') {
      if (node.block !== null && /^(?:media|supports|container)$/.test(node.name)) {
        takeLayers(node.block.children, outer, layers, [...around, node]);
      }
      return;
    }
    const names = node.prelude === null ? [''] : generate(node.prelude).split(',').map((name) => name.trim());
    const found = names.map((name) => layerNamed(name === '' ? `${outer}(${layers.length})` : outer === '' ? name : `${outer}.${name}`, layers));
    if (node.block !== null) {
      takeLayers(node.block.children, found[0]!.name, layers, around);
      node.block.children.forEach((rule) => found[0]!.rules.push(within(rule, around)));
    }
    list.remove(item as ListItem<CssNode>);
  });
}

/** The layer of a name, new behind those there are. One within another comes before the rules that the other has itself. */
function layerNamed(name: string, layers: Layer[]): Layer {
  let found = layers.find((layer) => layer.name === name);
  if (found === undefined) {
    found = { name, rules: [] };
    const outer = layers.findIndex((layer) => name.startsWith(`${layer.name}.`) || name.startsWith(`${layer.name}(`));
    layers.splice(outer === -1 ? layers.length : outer, 0, found);
  }
  return found;
}

/** `rule` in the conditions that its layer was in. */
function within(rule: CssNode, around: readonly Atrule[]): CssNode {
  return around.reduceRight<CssNode>((inside, { name, prelude }) => ({
    type: 'Atrule',
    name,
    prelude: prelude === null ? null : clone(prelude) as Atrule['prelude'],
    block: { type: 'Block', children: new List<CssNode>().fromArray([inside]) },
  }), rule);
}

/**
 * Have each selector in `rules` weigh no less than `most`: of two that weigh as much, the later one wins. All get as many
 * classes more, so between two of them nothing changes. Gives how much the heaviest weighs then.
 */
function weighOver(most: number, rules: readonly CssNode[], scale: CssScale): number {
  const selectors = rules.flatMap(selectorsIn);
  // Not the page itself, which has no class to write more often: a rule for it weighs what it does.
  const least = Math.min(...selectors.filter((selector) => repeated(selector) !== undefined).map((selector) => weightInCss(selector, scale)));
  const classes = Math.max(0, Math.ceil((most - least) / scale.class));
  return Math.max(0, ...selectors.map((selector) => {
    addClasses(selector, classes);
    return weightInCss(selector, scale);
  }));
}

/** The selectors of the rules in `ast`, without those in an `:is()` of theirs. */
function selectorsIn(ast: CssNode): Selector[] {
  const found: Selector[] = [];
  walk(ast, {
    visit: 'Rule',
    enter(rule) {
      if (rule.prelude.type === 'SelectorList' && this.atrule?.name.endsWith('keyframes') !== true) {
        const selectors = rule.prelude.children.toArray().flatMap((selector) => (selector.type === 'Selector' ? apart(selector) : []));
        rule.prelude.children = new List<CssNode>().fromArray(selectors);
        found.push(...selectors);
      }
    },
  });
  return found;
}

/** Write `selector` with so many classes more that say nothing new. */
function addClasses(selector: Selector, classes: number): void {
  const beside = repeated(selector);
  if (beside !== undefined) {
    const more = Array.from({ length: classes }, () => clone(beside.more));
    const parts = selector.children.toArray();
    selector.children = new List<CssNode>().fromArray([...parts.slice(0, beside.at + 1), ...more, ...parts.slice(beside.at + 1)]);
  }
}

/**
 * What a selector says already, and behind which of its parts: a class or an attribute, or the class that each of HTML's
 * tags has here, `button.aw-html`. In one with no more than a choice, what that is about: `:where(.a).a`.
 */
function repeated(selector: Selector): { readonly at: number; readonly more: CssNode } | undefined {
  const parts = selector.children.toArray();
  const said = parts.findIndex(({ type }) => type === 'ClassSelector' || type === 'AttributeSelector');
  if (said !== -1) {
    return { at: said, more: parts[said]! };
  }
  const tag = parts.findIndex((part) => part.type === 'TypeSelector' && (part.name === '*' || HTML_TAGS.has(part.name)));
  if (tag !== -1) {
    return { at: tag, more: { type: 'ClassSelector', name: HTML_CLASS } };
  }
  const at = parts.findIndex(isChoice);
  const choice = at === -1 ? undefined : choicesIn(parts[at]!)[0];
  if (choice === undefined) {
    return undefined;
  }
  const about = choice.children.toArray();
  const last = new List<CssNode>().fromArray(about.slice(about.findLastIndex(({ type }) => type === 'Combinator') + 1));
  const inside = repeated({ type: 'Selector', children: last });
  return inside === undefined ? undefined : { at, more: inside.more };
}

function isChoice(part: CssNode): boolean {
  return part.type === 'PseudoClassSelector' && (part.name === 'is' || (part.name === 'where' && scopeAttribute(part) === null));
}

function choicesIn(part: CssNode): Selector[] {
  const list = part.type === 'PseudoClassSelector' ? part.children?.first : null;
  return list?.type === 'SelectorList' ? list.children.toArray().filter((one) => one.type === 'Selector') : [];
}

/** A selector with no more than a choice, `:where(.a, .b) i`, for each that it chooses from, which are said more often apart. */
function apart(selector: Selector): Selector[] {
  const parts = selector.children.toArray();
  const at = parts.findIndex(isChoice);
  if (at === -1 || choicesIn(parts[at]!).length < 2 || parts.some(({ type }) => type === 'ClassSelector' || type === 'AttributeSelector' || type === 'TypeSelector')) {
    return [selector];
  }
  return choicesIn(parts[at]!).map((one) => {
    const choice = { ...parts[at]!, children: new List<CssNode>().fromArray([{ type: 'SelectorList', children: new List<CssNode>().fromArray([one]) }]) } as CssNode;
    return { type: 'Selector', children: new List<CssNode>().fromArray([...parts.slice(0, at), choice, ...parts.slice(at + 1)]) };
  });
}
