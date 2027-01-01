/**
 * A server program that only sends whole pages (`CompileModulesOptions.wholePages`): each component
 * and each stored JSX value has its text program and no other (`wiki/compiler/server-html.md`, "One program").
 *
 *     export function Price(_id, _parent, _props) {
 *       if (typeof _id === "object") { …the text program… }
 *       _MD.needsView();
 *     }
 */
import { b, walk, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { declaredNames } from '../../features/routes/route-modules';
import { copy } from './copy';
import type { ComponentPlan } from '../plan';
import { statement } from './quote';

/** A component holding only its text program, which `block` starts as in one that holds both (`withText`). */
export function textComponent(plan: ComponentPlan, params: readonly string[], block: Node, runtime: string): Node {
  const fn = copy(plan.fn);
  fn.params = params.map((name) => b.Identifier({ name }));
  fn.body = b.BlockStatement({ body: [block as Statement, statement('$$runtime.needsView();', { runtime })] });
  if (fn.type === 'ArrowFunctionExpression') fn.expression = false;
  return fn;
}

/**
 * Takes what mounts a view out of each program declared: `const _renderProgram = { mount(…) { … }, text: … }`.
 * A program prints from its values where a list is captured into one buffer (`listed`,
 * `createPrintedList`), and where it has no flat program.
 */
export function withoutMounts(declarations: readonly Statement[], listed: ReadonlySet<string>): void {
  for (const declaration of declarations) {
    if (!is.VariableDeclaration(declaration)) continue;
    for (const { id, init } of declaration.declarations) {
      if (!is.ObjectExpression(init) || !init.properties.some((entry) => named(entry, 'text'))) continue;
      const prints = (is.Identifier(id) && listed.has(id.name)) || !init.properties.some((entry) => named(entry, 'flat'));
      init.properties = init.properties.filter((entry) => !named(entry, 'mount') && (prints || !named(entry, 'print')));
    }
  }
}

function named(entry: Node, name: string): boolean {
  return is.Property(entry) && is.Identifier(entry.key) && entry.key.name === name;
}

/** `hoisted` without the generated declarations, of `candidates`, that nothing reads any more. */
export function withoutUnread(hoisted: readonly Statement[], body: readonly Node[], candidates: ReadonlySet<string>): Statement[] {
  const readBy = (node: Node): Set<string> => {
    const read = new Set<string>();
    walk(node, { enter(inner) { if (is.Identifier(inner) && candidates.has(inner.name)) read.add(inner.name); } });
    return read;
  };
  const reads = new Map(hoisted.map((entry) => [entry, readBy(entry)]));
  const kept = new Set<string>();
  const keep = (names: Iterable<string>): void => {
    for (const name of names) {
      if (kept.has(name)) continue;
      kept.add(name);
      for (const entry of hoisted) if (declaredNames(entry).includes(name)) keep(reads.get(entry)!);
    }
  };
  const dropped = (entry: Statement) => declaredNames(entry).length > 0 && declaredNames(entry).every((name) => candidates.has(name));
  for (const node of body) keep(readBy(node));
  for (const entry of hoisted) if (!dropped(entry)) keep(reads.get(entry)!);
  return hoisted.filter((entry) => !dropped(entry) || declaredNames(entry).some((name) => kept.has(name)));
}
