/**
 * `@container`: rules that go by the size of a box around the element. The box has a class while it is that large
 * (`lynx/layout/containers.ts`), and the rules are for what stands in one with the class:
 *
 *     .list { container-type: inline-size } @container (min-width: 400px) { .card { … } }   →   .aw-size-0 .card { … }
 */
import { generate, List, walk, type CssNode, type ListItem } from 'css-tree';
import type { CssNotes } from './css-notes.ts';
import { lightened } from './css-weights.ts';

export function containersAsClasses(ast: CssNode, notes: CssNotes): void {
  walk(ast, {
    visit: 'Atrule',
    enter(node, item, list) {
      if (node.name !== 'container' || node.prelude === null || node.block === null || item === null || list === null) {
        return;
      }
      const asked = generate(node.prelude).replace(/\)(and|or)\b/g, ') $1').replace(/\b(and|or|not)\(/g, '$1 (');
      const [, name = '', query = ''] = /^\s*((?!not\b)[\w-]+)?\s*(.*)$/s.exec(asked) ?? [];
      if (/style\(/.test(query)) {
        return;
      }
      const all = notes.containers ??= [];
      let known = all.find((one) => one.name === name && one.query === query);
      if (known === undefined) {
        known = { name, query: query.toLowerCase(), className: `aw-size-${all.length}` };
        all.push(known);
      }
      const { className } = known;
      node.block.children.forEach((inside, insideItem, insideList) => {
        insideList.remove(insideItem);
        inBoxWith(className, inside);
        list.insert(insideItem, item as ListItem<CssNode>);
      });
      list.remove(item);
    },
  });
}

function inBoxWith(className: string, node: CssNode): void {
  if (node.type === 'Rule' && node.prelude.type === 'SelectorList') {
    node.prelude.children.forEach((selector, item, list) => {
      if (selector.type !== 'Selector') {
        return;
      }
      const parts = selector.children.toArray();
      // The size adds nothing to what a rule weighs, as in CSS (`css-media.ts`).
      const mark: CssNode = lightened({ type: 'ClassSelector', name: className });
      const write = (all: readonly CssNode[]) => list.insert(list.createItem({ type: 'Selector', children: new List<CssNode>().fromArray([...all]) }), item);
      write([mark, { type: 'Combinator', name: ' ' }, ...parts]);
      // Or it is one of those that the selector itself names around the element: `.list .card`.
      parts.forEach((part, at) => {
        if (part.type === 'Combinator' && /^(?:\s*|>)$/.test(part.name)) {
          write([...parts.slice(0, at), mark, ...parts.slice(at)]);
        }
      });
      list.remove(item);
    });
  } else if (node.type === 'Atrule' && node.block !== null && !node.name.endsWith('keyframes')) {
    node.block.children.forEach((inside) => inBoxWith(className, inside));
  }
}

/** The name of a box that others go by the size of, by its `container` or `container-type`. Undefined for a declaration of anything else. */
export function containerIn(property: string, value: string): { readonly name?: string; readonly is?: boolean } | undefined {
  if (property === 'container-type') {
    return { is: /size/.test(value) };
  }
  if (property === 'container-name') {
    return { name: value === 'none' ? '' : value };
  }
  if (property === 'container') {
    const [name = '', type = ''] = value.split('/').map((part) => part.trim());
    return { name: name === 'none' ? '' : name, is: /size/.test(type) };
  }
  return undefined;
}
