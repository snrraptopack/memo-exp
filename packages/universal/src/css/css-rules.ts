/**
 * Rules put back together as their author wrote them.
 *
 * A value for wide windows is written inside its rule, and taking it out (`flatCss`) breaks the rule in pieces:
 *
 *     .hero { display: grid; @media (min-width: 960px) { grid-template-columns: 1fr 1fr } align-items: center }
 *
 *     →  .hero { display: grid }
 *        @media (min-width: 960px) { .hero { grid-template-columns: 1fr 1fr } }
 *        .hero { align-items: center }
 *
 * To a browser that is the same. Here a rule is read as a whole, though, to say it in Lynx's words: what `align-items`
 * has to become depends on `display` and on the columns. So a later piece goes back into the first one, as far as no
 * rule between the two says something of the same.
 */
import { generate, walk, type CssNode, type List, type ListItem, type Rule } from 'css-tree';
import { selectorsAsText } from './css-weights.ts';

interface Piece {
  /** The `@media` and the like it is in, and its selector. Pieces with the same are of one rule. */
  readonly key: string;
  readonly rule: Rule;
  /** What it says something of (`subjectOf`). */
  subjects: Set<string>;
  /** What to take out once nothing is left in it. */
  readonly inside: readonly { readonly item: ListItem<CssNode>; readonly list: List<CssNode> }[];
}

/** Stands for all there is: `all: unset`. */
const EVERYTHING = 'all';

/** Properties that a shorthand of another first word sets, or that this build says with one another. */
const SAME_SUBJECT: Readonly<Record<string, string>> = {
  'min-width': 'width',
  'max-width': 'width',
  'inline-size': 'width',
  'min-inline-size': 'width',
  'max-inline-size': 'width',
  'min-height': 'height',
  'max-height': 'height',
  'block-size': 'height',
  'min-block-size': 'height',
  'max-block-size': 'height',
  top: 'inset',
  right: 'inset',
  bottom: 'inset',
  left: 'inset',
  'row-gap': 'gap',
  'column-gap': 'gap',
  'grid-gap': 'gap',
  'grid-row-gap': 'gap',
  'grid-column-gap': 'gap',
  columns: 'column',
  'line-height': 'font',
  'white-space': 'text',
  translate: 'transform',
  rotate: 'transform',
  scale: 'transform',
};

/**
 * What a property says something of. A shorthand and the properties it stands for have the same one: nearly all of them
 * begin with the same word.
 */
function subjectOf(property: string): string {
  if (property.startsWith('--')) {
    return property;
  }
  const name = property.toLowerCase().replace(/^-(?:webkit|moz|ms)-/, '');
  const placed = /^(?:align|justify|place)-(items|content|self)$/.exec(name);
  return placed?.[1] ?? SAME_SUBJECT[name] ?? /^[a-z]+/.exec(name)?.[0] ?? name;
}

/** The rules of a style sheet in their order, but for the steps of its animations. */
function piecesOf(ast: CssNode): Piece[] {
  const pieces: Piece[] = [];
  const around: { readonly name: string; readonly item: ListItem<CssNode>; readonly list: List<CssNode> }[] = [];
  let inKeyframes = false;
  walk(ast, {
    enter(node: CssNode, item: ListItem<CssNode> | null, list: List<CssNode> | null) {
      if (item === null || list === null) {
        return;
      }
      if (node.type === 'Atrule') {
        inKeyframes ||= node.name.endsWith('keyframes');
        around.push({ name: `@${node.name} ${node.prelude === null ? '' : generate(node.prelude)}`, item, list });
      } else if (node.type === 'Rule' && !inKeyframes) {
        pieces.push({
          key: [...around.map(({ name }) => name), selectorsAsText(node.prelude)].join('{'),
          rule: node,
          subjects: new Set(node.block.children.toArray().map((one) => (one.type === 'Declaration' ? subjectOf(one.property) : EVERYTHING))),
          inside: [...around, { item, list }],
        });
      }
    },
    leave(node: CssNode, item: ListItem<CssNode> | null) {
      if (node.type === 'Atrule' && item !== null) {
        inKeyframes &&= !node.name.endsWith('keyframes');
        around.pop();
      }
    },
  });
  return pieces;
}

/** Put the pieces of each rule back together. */
export function gatherRules(ast: CssNode): void {
  const pieces = piecesOf(ast);
  const last = new Map<string, number>();

  pieces.forEach((piece, index) => {
    const at = last.get(piece.key);
    last.set(piece.key, index);
    if (at === undefined) {
      return;
    }
    const first = pieces[at]!;
    /** What is said between the two, and by what stays in this piece: it has to stay said before the rest. */
    const said = new Set(pieces.slice(at + 1, index).flatMap(({ subjects }) => [...subjects]));
    const { children } = piece.rule.block;
    const left = new Set<string>();
    children.forEach((node, item) => {
      const subject = node.type === 'Declaration' ? subjectOf(node.property) : EVERYTHING;
      const isFree = !said.has(subject) && !said.has(EVERYTHING) && (subject !== EVERYTHING || said.size === 0);
      if (isFree) {
        children.remove(item);
        first.rule.block.children.append(item);
        first.subjects.add(subject);
      } else {
        said.add(subject);
        left.add(subject);
      }
    });
    piece.subjects = left;

    if (left.size === 0) {
      // What comes next of this rule goes to the first piece as well.
      last.set(piece.key, at);
      for (const { item, list } of [...piece.inside].reverse()) {
        const isEmpty = item.data.type === 'Rule' || (item.data.type === 'Atrule' && item.data.block?.children.isEmpty === true);
        if (!isEmpty) {
          break;
        }
        list.remove(item);
      }
    }
  });
}
