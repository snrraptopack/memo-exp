/**
 * `@media` for what Lynx does not ask: a mouse, `(hover: hover)`, how the window is turned, or `not` something. It took such a
 * rule for one that never counts.
 *
 * Lynx knows the size of the window and whether the phone is dark (`css-queries.ts`). For anything else the page has a class
 * while the query holds (`lynx/window/html-element.ts`), and the rules in it are for what stands in a page with that class.
 *
 * In CSS a query adds nothing to what a rule weighs. A class does, so the mark is a light one, and the rules that come after
 * weigh as much more (`keepOrder`).
 */
import { List, walk, type CssNode, type ListItem, type Rule, type Selector } from 'css-tree';
import type { CssContext } from './css-context.ts';
import type { CssNotes } from './css-notes.ts';
import { queryForPage } from './css-queries.ts';
import { isLight, lightened } from './css-weights.ts';
import { SCOPE_CLASS_PREFIX } from '../shared/lynx-names.ts';

export function mediaAsClasses(ast: CssNode, notes: CssNotes): void {
  walk(ast, {
    visit: 'Atrule',
    enter(node, item, list) {
      if (node.name !== 'media' || node.prelude === null || node.block === null || item === null || list === null) {
        return;
      }
      const query = queryForPage(node.prelude);
      if (query === undefined) {
        return;
      }
      if (/^print$/.test(query)) {
        list.remove(item);
        return;
      }
      const all = notes.medias ??= [];
      let known = all.find((one) => one.query === query);
      if (known === undefined) {
        known = { query, className: `aw-media-${all.length}` };
        all.push(known);
      }
      const { className } = known;
      node.block.children.forEach((inside, insideItem, insideList) => {
        insideList.remove(insideItem);
        inPageWith(className, inside);
        list.insert(insideItem, item as ListItem<CssNode>);
      });
      list.remove(item);
    },
  });
}

/** Have the rules in `node` count only in a page with this class. */
function inPageWith(className: string, node: CssNode): void {
  if (node.type === 'Rule') {
    forPageWith(className, node);
  } else if (node.type === 'Atrule' && node.block !== null && !node.name.endsWith('keyframes')) {
    node.block.children.forEach((inside) => inPageWith(className, inside));
  }
}

function forPageWith(className: string, { prelude }: Rule): void {
  if (prelude.type !== 'SelectorList') {
    return;
  }
  const mark: CssNode = lightened({ type: 'ClassSelector', name: className });
  (prelude.children as List<Selector>).forEach((selector, item, list) => {
    const parts = selector.children.toArray();
    const isPage = (part: CssNode | undefined) => (part?.type === 'TypeSelector' && /^(?:html|body|page)$/.test(part.name)) || (part?.type === 'PseudoClassSelector' && part.name === 'root');
    // `:root` and `body` are the page itself. And so may be what stands around another one: `.dark .card`.
    const ends = parts.findIndex((part) => part.type === 'Combinator');
    if (ends > 0 && !isPage(parts[0]) && parts.slice(0, ends).every((part) => part.type === 'ClassSelector' || part.type === 'AttributeSelector')) {
      list.insert(list.createItem({ type: 'Selector', children: new List<CssNode>().fromArray([mark, ...parts]) }), item);
    }
    // Not `page.aw-media-0`: Lynx counts the tag too.
    selector.children = new List<CssNode>().fromArray(isPage(parts[0]) ? [parts[0]!, mark, ...parts.slice(1)]
      : [mark, { type: 'Combinator', name: ' ' }, ...parts]);
  });
}

/** The class of a page while a query holds, and that of a box while it is so large (`css-containers.ts`). */
const MARK = /^aw-(?:media|size)-/;

/**
 * Have each rule weigh as many marks as the most there were in one before it. So a later rule still wins over an earlier one
 * that weighs as much but for its mark:
 *
 *     @media (hover: hover) { .a { … } } .b { … }   →   .aw-media-0 .a { … } .b.b { … }
 *
 * It names one of its classes again, which says nothing new. A rule for the page alone, `:root`, has none.
 */
export function keepOrder(ast: CssNode, { marks }: CssContext): void {
  if (marks.most === 0) {
    return;
  }
  walk(ast, {
    visit: 'Rule',
    enter({ prelude }) {
      if (prelude.type !== 'SelectorList' || this.atrule?.name.endsWith('keyframes') === true) {
        return;
      }
      const selectors = prelude.children.toArray().filter((selector) => selector.type === 'Selector');
      const own = selectors.map((selector) => selector.children.toArray().filter((part) => part.type === 'ClassSelector' && isLight(part) && MARK.test(part.name)).length);
      marks.before = Math.max(marks.before, ...own);
      selectors.forEach((selector, index) => sayAgain(selector, marks.before - own[index]!));
    },
  });
}

/** Name a class of `selector` so many times more. */
function sayAgain(selector: Selector, times: number): void {
  if (times === 0) {
    return;
  }
  const parts = selector.children.toArray();
  const at = parts.findLastIndex((part) => part.type === 'ClassSelector' && !part.name.startsWith(SCOPE_CLASS_PREFIX));
  if (at !== -1) {
    const more = Array.from({ length: times }, () => lightened({ ...parts[at]! }));
    selector.children = new List<CssNode>().fromArray([...parts.slice(0, at + 1), ...more, ...parts.slice(at + 1)]);
  }
}
