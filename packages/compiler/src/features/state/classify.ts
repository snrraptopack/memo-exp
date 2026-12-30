/** Initial storage classification. A nested write never disables the initializer here. */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Binding, Reference, Resolved } from '../../core/resolve';
import { importedDefinition, isParameter, isRuntimeBinding } from '../../core/resolve';
import { registeredFormAction } from '../../core/resolve/exports';
import type { BindingComputation } from '../../core/graph/classification';
import type { BindingFacts, BindingKind } from '../../core/graph';
import type { PropertyReads } from '../../core/resolve/members';
import { convertedOperands } from '../../core/resolve/conversions';

export function classifyState(
  resolved: Resolved,
  computations: ReadonlyMap<Binding, BindingComputation>,
  props: ReadonlySet<Binding>,
  code: CodeQueries,
): ReadonlyMap<Binding, BindingFacts> {
  const facts = new Map<Binding, BindingFacts>();
  
  for (const entry of resolved.modules) {
    
    for (const binding of entry.module.bindings) {
      if (!isRuntimeBinding(binding)) continue;
      
      const computation = computations.get(binding)!;
      const initial = computation.initial ?? undefined;
      const reads = computation.reads;
      const takeovers = computation.takeovers;
      
      if (props.has(binding)) {
        facts.set(binding, { kind: 'Prop', initial, reads, takeovers });
        continue;
      }
      if (importedDefinition(binding) !== null) {
        // A placeholder: the derived feature gives an import the settled kind
        // of the binding it names. Package imports have no definition and stay opaque.
        facts.set(binding, { kind: 'Constant', reads, takeovers });
        continue;
      }

      const name = binding.declarations[0];
      const parent = name && binding.file.parentOf(name);
      const functionDeclaration = is.Function(parent) && parent.id === name;
      const writes = entry.writes.get(binding) ?? [];
      const formAction = writes.length === 0 && is.VariableDeclarator(parent) && parent.init !== null
        && registeredFormAction(entry.module, parent.init) !== null;
      const canCompute = !isParameter(binding) && (initial !== undefined || functionDeclaration);
      
      let kind: BindingKind = 'Constant';
      if (formAction) {
        kind = 'Constant';
      } else if (!canCompute || computation.opaque) {
        kind = 'Opaque';
      } else if (writes.length > 0) {
        kind = 'State';
      }
      facts.set(binding, { kind, initial, reads, takeovers });
    }
  }
  // A mutation through an alias can change data reached from its initializer.
  // Keep those roots reactive; runtime identity observation determines which
  // roots actually changed, including shallow copies with shared nested data.
  const work = [...facts.keys()].filter((binding) => {
    const entry = resolved.modules.find((entry) => entry.module === binding.file);
    return entry?.writes.get(binding)?.some((site) => site.kind !== 'assign' && site.kind !== 'update');
  });
  
  const visited = new Set<Binding>();
  
  for (let index = 0; index < work.length; index++) {
      const binding = work[index]!;
      
      if (visited.has(binding)) continue;
      
      visited.add(binding);
    
    for (const read of facts.get(binding)?.reads ?? []) {
      
      const dependency = read.binding ?? read.reference.binding;
      if (dependency === null || !mayFlowIntoValue(read.reference, code)) continue;
      const fact = facts.get(dependency);
      if (fact?.kind === 'Constant') facts.set(dependency, { ...fact, kind: 'State' });
      if (fact !== undefined) work.push(dependency);
    }
  }
  return facts;
}

/**
 * Whether the value read at `reference` can become part of another value: kept by its statement,
 * or by any code it is given on the way. It flows unless the compiler proves otherwise: walking up
 * from the read, every step passes the value on without running code with it (`passes`), until a
 * step drops it, again without running code with it (`drops`). Any other step, including one no
 * rule names, keeps the read, so `const local = value * LIMIT` leaves `LIMIT` alone and
 * `shared.select() ? kept : []` does not.
 *
 * Until 2026-12-04 the walk dropped the read at the first comparison, arithmetic, template or
 * test, and listed what still hands the value on below it. JavaScript runs code with an operand in
 * more places than such a list holds (`Symbol.hasInstance` for either side of `instanceof`,
 * `Symbol.toPrimitive` for `in`'s key, getters, iterators, `then`): four review rounds each found
 * one more. Proving the drop instead makes an unnamed case keep the read.
 *
 * Asked of the reference's own file. A read inside a function another file holds is in that
 * file; asked of the reader's file, it had no parents, so every such read counted as one that
 * flows, and `yuku` walked the whole file to find none (2026-12-04).
 */
export function mayFlowIntoValue(reference: Reference, code: CodeQueries): boolean {
  const file = reference.file;
  let child: Node = reference.node;

  // `ancestors` starts with the node itself.
  for (const parent of file.ancestors(child)) {
    if (parent === reference.node) continue;

    if (drops(file, parent, child, code)) return false;
    if (!passes(file, parent, child, code)) return true;
    child = parent;

  }
  return true;
}

/**
 * What `mayFlowIntoValue` asks of the program: whether converting a value is proven to run no code,
 * and what a property read proven to run none holds.
 */
export type CodeQueries = Pick<PropertyReads, 'conversionRunsNoCode' | 'ownProperty'>;

/** Operators that never call code with their operand. */
const INERT_UNARY = new Set(['typeof', '!', 'void']);
const INERT_BINARY = new Set(['===', '!==']);

/**
 * Whether `parent` drops the value of `child`, proven to call no code with it: `typeof`, `!`,
 * `void`, `===`, `!==` and a conditional's test never do; an expression a sequence discards is
 * not used; a conversion (`value * LIMIT`, `${count}`, `count < 3`) drops the value only when
 * `conversions.ts` proves it a primitive (`runsNoCode`), which converts without calling a method.
 * Any object may convert with the program's code: its own hook, one a proxy's `get` trap or a name
 * built at run time supplies, or a replaced `Object.prototype` or `Array.prototype` method (reviews,
 * 2026-12-04). Nothing else drops it: `in` and `instanceof` call code with either side, and a
 * tagged template's tag gets its parts.
 */
function drops(file: Reference['file'], parent: Node, child: Node, code: CodeQueries): boolean {
  if (is.UnaryExpression(parent) && INERT_UNARY.has(parent.operator)) return true;
  if (is.BinaryExpression(parent) && INERT_BINARY.has(parent.operator)) return true;
  if (is.ConditionalExpression(parent) && parent.test === child) return true;
  if (is.SequenceExpression(parent) && parent.expressions.at(-1) !== child) return true;
  if (is.BinaryExpression(parent) || is.UnaryExpression(parent) || is.UpdateExpression(parent) || is.TemplateLiteral(parent)) {
    return convertedOperands(file, parent).includes(child) && code.conversionRunsNoCode(file, child);
  }
  return false;
}

/**
 * Whether `parent` hands the value of `child`, or a part of it, up as its own value, proven to call
 * no code with it: parentheses and type assertions; `&&`, `||` and `??`, whose test calls none; a
 * conditional's branch; a sequence's last expression; an own data property of a literal no other
 * code reaches (`sealed.ts`). Anything else may give the value to code, so the read is kept.
 *
 * Other property reads are not proven: even literal data inherits from `Object.prototype`, which
 * may hold a getter, and an own property can be replaced through an alias (reviews, 2026-12-04).
 * So `limits.title < 3` keeps an exported `limits`, which another module may alias, and drops a
 * private `settings` in `settings.limit < 3`.
 */
function passes(file: Reference['file'], parent: Node, child: Node, code: CodeQueries): boolean {
  if (is.ParenthesizedExpression(parent) || is.TSAsExpression(parent) || is.TSSatisfiesExpression(parent)
    || is.TSNonNullExpression(parent) || is.ChainExpression(parent)) return true;
  if (is.LogicalExpression(parent) || is.ConditionalExpression(parent) || is.SequenceExpression(parent)) return true;
  return is.MemberExpression(parent) && parent.object === child && code.ownProperty(file, parent) !== null;
}
