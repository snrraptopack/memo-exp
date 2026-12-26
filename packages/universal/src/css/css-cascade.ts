/**
 * `@layer`, which Lynx does not know: it left out all that is in one.
 *
 * The rules of a later layer win over those of an earlier one, however much these name, and what is in no layer wins over
 * them all. Lynx counts only how much a selector names, and then the order. So the rules of the layers go first, layer by
 * layer, and where an earlier one names more, the classes of the later ones are written as often as it takes to win:
 *
 *     @layer base, tools; .a { … } @layer tools { .b { … } } @layer base { .c.d { … } }   →   .c.d { … } .b.b { … } .a.a { … }
 */
import { clone, generate, List, parse, walk, type Atrule, type CssNode, type ListItem, type Selector } from 'css-tree';

/** The rules of one layer, in the order they came, each with the `@media` and the like it is in. */
interface Layer {
  readonly name: string;
  readonly rules: CssNode[];
}

/** So often a class is written at most. A rule of an earlier layer that names more wins after all. */
const MOST_TIMES = 5;

/** The style sheets of an app without `@layer`: all of them together, as a layer goes through all. */
export function withoutLayers(sheets: readonly string[]): string[] {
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
    // Of two that name as much, the later one wins.
    const times = Math.min(Math.max(most, 1), MOST_TIMES);
    rules.forEach((rule) => { most = Math.max(most, weigh(rule, times)); });
    return rules;
  });
  return asts.map((ast, index) => {
    if (ast === undefined) {
      return sheets[index]!;
    }
    weigh(ast, Math.min(Math.max(most, 1), MOST_TIMES));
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

/** Write each class in `ast` so many times. Gives how many the longest selector has then. */
function weigh(ast: CssNode, times: number): number {
  let most = 0;
  walk(ast, function enter(this: { readonly atrule: Atrule | null }, node: CssNode) {
    if (node.type !== 'Selector' || this.atrule?.name.endsWith('keyframes') === true) {
      return;
    }
    let classes = 0;
    (node as Selector).children.forEach((part, item, list) => {
      if (part.type === 'ClassSelector') {
        classes += times;
        for (let count = 1; count < times; count += 1) {
          list.insertData({ type: 'ClassSelector', name: part.name }, item);
        }
      } else if (part.type === 'AttributeSelector' || (part.type === 'PseudoClassSelector' && part.name !== 'where')) {
        classes += 1;
      }
    });
    most = Math.max(most, classes);
  });
  return most;
}
