/**
 * `@media` for what Lynx does not ask: a mouse, `(hover: hover)`, how the window is turned, or `not` something. It took such a
 * rule for one that never counts.
 *
 * Lynx knows the size of the window and whether the phone is dark. For anything else the page has a class while the query
 * holds (`lynx/window/html-element.ts`), and the rules in it are for what stands in a page with that class.
 */
import { generate, List, walk, type CssNode, type ListItem, type Rule, type Selector } from 'css-tree';
import type { CssNotes } from './css-notes.ts';

/** What a query has when Lynx can say it: sizes and the dark look, one after the other. */
const KNOWN = /^(?:(?:only\s+)?(?:screen|all)|\((?:(?:min-|max-)?(?:width|height)|prefers-color-scheme)\s*:[^()]*\)|\([^():]*\b(?:width|height)\b[^():]*\))$/;

function isKnown(query: string): boolean {
  return query.split(',').every((one) => one.split(/\s+(?:and|or)\s+|(?<=\))(?:and|or)\s*(?=\()/).every((part) => KNOWN.test(part.trim())));
}

export function mediaAsClasses(ast: CssNode, notes: CssNotes): void {
  walk(ast, {
    visit: 'Atrule',
    enter(node, item, list) {
      if (node.name !== 'media' || node.prelude === null || node.block === null || item === null || list === null) {
        return;
      }
      // Spaces are left out where a parser needs none, and a reader does.
      const query = generate(node.prelude).toLowerCase().replace(/\)(and|or)\b/g, ') $1').replace(/\b(and|or|not)\(/g, '$1 (');
      if (isKnown(query)) {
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
  const mark: CssNode = { type: 'ClassSelector', name: className };
  (prelude.children as List<Selector>).forEach((selector, item, list) => {
    const parts = selector.children.toArray();
    const isPage = (part: CssNode | undefined) => (part?.type === 'TypeSelector' && /^(?:html|body|page)$/.test(part.name)) || (part?.type === 'PseudoClassSelector' && part.name === 'root');
    // `:root` and `body` are the page itself. And so may be what stands around another one: `.dark .card`.
    const ends = parts.findIndex((part) => part.type === 'Combinator');
    if (ends > 0 && !isPage(parts[0]) && parts.slice(0, ends).every((part) => part.type === 'ClassSelector' || part.type === 'AttributeSelector')) {
      list.insert(list.createItem({ type: 'Selector', children: new List<CssNode>().fromArray([{ type: 'TypeSelector', name: 'page' }, mark, ...parts]) }), item);
    }
    selector.children = new List<CssNode>().fromArray(isPage(parts[0]) ? [parts[0]!, mark, ...parts.slice(1)]
      : [{ type: 'TypeSelector', name: 'page' }, mark, { type: 'Combinator', name: ' ' }, ...parts]);
  });
}
