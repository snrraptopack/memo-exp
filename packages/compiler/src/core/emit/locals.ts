/** Remove the generated locals a body turned out not to use. */
import type { Node, Statement } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../syntax';

/**
 * Each view declares what it might need up front: its document, its owner's id
 * and batch, the nodes its sites write. A minifier cannot drop
 * `const d = env().document` or `const t = c.nextSibling`, since a call or a
 * property read may have effects. The caller names locals it knows are safe to
 * skip.
 *
 * A candidate read only by another candidate that goes, goes too: navigation is
 * a chain (`const _text2 = _text.nextSibling`), so the declarations are visited
 * last to first, and one counts as read only by what is kept. A candidate's
 * initializer reads only candidates declared before it, as every caller's do.
 *
 * A candidate initialized to `NO_NODE` stands for a node the view does not have (`template.ts`,
 * a server view's text or region): it must go, and one that stays is a compiler bug.
 */
export function withoutUnusedLocals(body: readonly Statement[], candidates: readonly string[]): Statement[] {
  const candidate = new Set(candidates);
  const declared = (entry: Statement): string | null => {
    const name = is.VariableDeclaration(entry) && entry.declarations.length === 1 && is.Identifier(entry.declarations[0]!.id)
      ? entry.declarations[0]!.id.name
      : null;
    return name !== null && candidate.has(name) ? name : null;
  };
  const reads = (entry: Statement): string[] => findAll(entry, 'Identifier')
    .filter((identifier) => identifier !== (is.VariableDeclaration(entry) ? entry.declarations[0]?.id : null) && candidate.has(identifier.name))
    .map((identifier) => identifier.name);

  // What the rest of the body reads, wherever it is: a function declared above can read a local
  // declared below it.
  const used = new Set<string>();
  for (const entry of body) {
    if (declared(entry) === null) for (const name of reads(entry)) used.add(name);
  }

  const dropped = new Set<Statement>();
  for (let index = body.length - 1; index >= 0; index--) {
    const entry = body[index]!;
    const name = declared(entry);
    if (name === null) continue;
    if (!used.has(name)) {
      dropped.add(entry);
      continue;
    }
    if (standsForNoNode(entry)) throw new Error(`auwla: a server view has no node for \`${name}\`, which the program reads`);
    for (const read of reads(entry)) used.add(read);
  }
  return body.filter((entry) => !dropped.has(entry));
}

/** Whether `node` reads one of `names`. */
export function readsAny(node: Node, names: readonly string[]): boolean {
  return names.length > 0 && findAll(node, 'Identifier').some((identifier) => names.includes(identifier.name));
}

/** The initializer of a local whose node a server view does not have (`template.ts`). */
export const NO_NODE = '__aw_no_node';

function standsForNoNode(entry: Statement): boolean {
  if (!is.VariableDeclaration(entry)) return false;
  const init = entry.declarations[0]?.init;
  return init != null && is.Identifier(init) && init.name === NO_NODE;
}
