/** Generated storage for actual later assignments, keyed by analyzer identity. */
import { b, type Expression, type Node, type Statement } from 'yuku';
import type { BindingNode } from '../../core/graph';
import type { ComponentBitmask, Names } from '../../core/emit/names';
import { expression, numberLiteral, statement } from '../../core/emit/quote';

export interface TakeoverEmit {
  readonly flags: ReadonlyMap<BindingNode, Expression>;
  readonly targets: ReadonlyMap<BindingNode, Expression>;
  readonly replacements: ReadonlyMap<Node, Node>;
  readonly declarations: readonly Statement[];
}

export function emitTakeovers(
  bindings: readonly BindingNode[], versions: ReadonlyMap<BindingNode, string>,
  names: Names, runtime: string, scope: string, batch: string,
  keys: ReadonlyMap<BindingNode, string> = new Map(),
  onTakeover: ReadonlyMap<BindingNode, Expression> = new Map(),
  beforeAssignment?: Expression,
  bitmask?: ComponentBitmask,
): TakeoverEmit {
  const flags = new Map<BindingNode, Expression>();
  const targets = new Map<BindingNode, Expression>();
  const replacements = new Map<Node, Node>();
  const declarations: Statement[] = [];
  for (const target of bindings) {
    const store = names.fresh(`_${target.binding.name}Store`);
    const value = names.fresh('_assigned');
    const version = versions.get(target)!;
    const commit = keys.has(target)
      ? expression('() => { $$batch.mark($$key); }', { batch, key: keys.get(target)! })
      : expression('$$batch.mark', { batch });
    const slot = bitmask?.slots.get(target);
    const building = names.fresh('_building');
    const word = slot === undefined ? undefined : bitmask!.words[slot.word]!;
    const bump = slot === undefined
      ? expression('() => { $$version++; }', { version })
      : bitmask!.versioned.has(target)
        ? expression('($$building) => { if ($$building) $$mask |= $$bit; else $$dirty |= $$bit; $$version++; }', {
          building, mask: word!.mask, dirty: word!.dirty, bit: numberLiteral(slot.bit), version,
        })
        : expression('($$building) => { if ($$building) $$mask |= $$bit; else $$dirty |= $$bit; }', {
          building, mask: word!.mask, dirty: word!.dirty, bit: numberLiteral(slot.bit),
        });
    const args: Expression[] = [
      expression('() => $$binding', { binding: target.binding.name }),
      expression('($$value) => { $$binding = $$value; }', { value, binding: target.binding.name }),
      expression('$$scope', { scope }),
      bump,
      commit,
    ];
    const took = onTakeover.get(target);
    if (took !== undefined || beforeAssignment !== undefined) {
      args.push(took === undefined ? expression('void 0') : expression('() => { $$took; }', { took }));
    }
    if (beforeAssignment !== undefined) {
      args.push(beforeAssignment);
    }
    const call = b.CallExpression({
      callee: expression('$$runtime.createTakeover', { runtime }),
      arguments: args,
      optional: false,
    });
    declarations.push(statement('const $$store = $$call;', { store, call }));
    flags.set(target, expression('$$store.taken', { store }));

    const receiver = expression('$$store.value', { store });
    targets.set(target, receiver);
    for (const { site } of target.writes) {
      if (site.kind !== 'assign' && site.kind !== 'update') continue;
      replacements.set(site.reference.node, expression('$$store.value', { store }));
    }
  }
  return { flags, targets, replacements, declarations };
}
