/**
 * Properties that have another name for Lynx than the app gives them, and mean the same.
 *
 * - **With a browser's prefix.** `-webkit-text-stroke` is all that browsers know that style by, and Lynx has it as
 *   `text-stroke`. Others an app writes both ways, `-webkit-mask-image` before `mask-image`.
 * - **`app-region: drag`**, by which a person moves the window: `-x-app-region`.
 * - **`isolation: isolate`** keeps a `z-index` within a box. Here `z-index: 0` does that.
 */
import { walk, type CssNode, type List } from 'css-tree';
import { isDrawnStyle } from '../shared/style-names.ts';
import { declarationOf, valueOf } from './css-values.ts';

/** `property` without the prefix that browsers of today still take: `mask-image` for `-webkit-mask-image`. */
export function plainName(property: string): string {
  return property.replace(/^-webkit-/, '');
}

/** The values of `-webkit-mask-composite` in today's words. */
const COMPOSITES: Readonly<Record<string, string>> = { 'source-over': 'add', 'source-in': 'intersect', 'source-out': 'subtract', xor: 'exclude' };

/** Give the properties of each rule their plain names. `isPiled` is whether the app puts something behind another by a `z-index` below 0. */
export function usePlainNames(ast: CssNode, isPiled: boolean): void {
  walk(ast, {
    visit: 'Block',
    enter({ children }) {
      const said = new Set(children.toArray().flatMap((node) => (node.type === 'Declaration' ? [node.property] : [])));
      withoutPrefixes(children, said);
      if (isPiled && said.has('isolation') && !said.has('z-index')) {
        children.forEach((node, item) => {
          if (node.type === 'Declaration' && node.property === 'isolation' && valueOf(node) === 'isolate') {
            children.replace(item, children.createItem(declarationOf(['z-index', '0'])));
          }
        });
      }
    },
  });
}

function withoutPrefixes(declarations: List<CssNode>, said: ReadonlySet<string>): void {
  // The color that the letters are filled with, whatever their `color` says.
  const isFilled = said.has('-webkit-text-fill-color');
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration') {
      return;
    }
    if (isFilled && node.property === 'color') {
      declarations.remove(item);
      return;
    }
    if (plainName(node.property) === 'app-region') {
      node.property = '-x-app-region';
      return;
    }
    if (!node.property.startsWith('-webkit-')) {
      return;
    }
    if (node.property === '-webkit-text-fill-color') {
      node.property = 'color';
      return;
    }
    const name = plainName(node.property);
    if (!isDrawnStyle(name)) {
      return;
    }
    if (said.has(name)) {
      declarations.remove(item);
      return;
    }
    node.property = name;
    const composite = name === 'mask-composite' ? COMPOSITES[valueOf(node)] : undefined;
    if (composite !== undefined) {
      declarations.replace(item, declarations.createItem(declarationOf([name, composite])));
    }
  });
}
