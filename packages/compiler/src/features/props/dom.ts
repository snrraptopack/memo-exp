/** Native parameter patterns, with a separate last-parent value per binding. */
import { b, walk, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, isNamed } from '../../core/syntax';
import type { ComponentPlan } from '../../core/plan';
import type { BindingNode } from '../../core/graph';
import type { ComponentBitmask, Names } from '../../core/emit/names';
import { copy } from '../../core/emit/copy';
import { readFieldsName } from '../../core/emit/read-fields';
import { expression, numberLiteral, statement } from '../../core/emit/quote';

export function emitProps(
  plan: ComponentPlan,
  versions: ReadonlyMap<BindingNode, string>,
  names: Names,
  runtime: string,
  batch: string | null,
  external: ReadonlyMap<Node, Node>,
  bitmask?: ComponentBitmask,
) {
  const parameter = names.fresh('_props');
  const cell = names.fresh('_propsCell');
  const patterns = plan.fn.params;
  const setup: Statement[] = [];
  const receive: Statement[] = [];
  const reads = argumentsReads(plan.fn);
  const replacements = new Map<Node, Node>();
  if (patterns.length === 0 && reads.length === 0) {
    return { parameter, setup, receive, replacements };
  }

  setup.push(statement('const $$cell = $$parameter ?? $$runtime.createPropsCell({});', {
    cell, parameter, runtime,
  }));

  // A compiled component's own parameters are its id, parent and so on, so `arguments` reads what
  // the parent sent, and a read of it follows the next thing the parent sends.
  const argumentsVersion = names.fresh('_argumentsVersion');
  if (reads.length > 0) {
    const current = names.fresh('_argumentsSeen');
    setup.push(statement('let $$version = 0;', { version: argumentsVersion }));
    setup.push(statement('const $$current = () => $$version;', { current, version: argumentsVersion }));
    for (const read of reads) {
      replacements.set(read, expression('$$runtime.trackRead($$current, $$cell.arguments)', { runtime, current, cell }));
    }
  }

  if (patterns.length === 0) {
    const mark = batch === null ? '' : '$$batch.mark();';
    receive.push(statement(`$$cell.receive = () => { $$version++; ${mark} };`, {
      cell, version: argumentsVersion, ...(batch === null ? {} : { batch }),
    }));
    return { parameter, setup, receive, replacements };
  }

  setup.push(...declareParameters(patterns, cell, 'let', external));

  const bindings = plan.state.filter((binding) => binding.kind === 'Prop');
  const rests = restTargets(patterns);
  const temporaryPattern = new Map<Node, Node>(external);
  const entries = bindings.map((binding) => {
    const next = names.fresh(`_${binding.binding.name}Prop`);
    const previous = names.fresh(`_${binding.binding.name}Parent`);
    for (const declaration of binding.binding.declarations) {
      temporaryPattern.set(declaration, b.Identifier({ name: next }));
    }
    // Defaults may refer to an earlier parameter binding. They must read its
    // incoming value, rather than the child's locally overridden value.
    for (const reference of binding.binding.references) {
      if (patterns.some((pattern) => reference.node.start >= pattern.start && reference.node.end <= pattern.end)) {
        temporaryPattern.set(reference.node, b.Identifier({ name: next }));
      }
    }
    // Only a prop the child can reassign needs its last parent value kept apart. A rest
    // pattern builds a new object each time, so its value is never the parent's either.
    const rest = binding.binding.declarations.some((declaration) => rests.has(declaration));
    const reassigned = binding.writes.some((write) => write.site.kind === 'assign' || write.site.kind === 'update');
    const separate = rest || reassigned;
    if (separate) {
      setup.push(statement('let $$previous = $$binding;', {
        previous, binding: binding.binding.name,
      }));
    }
    return { binding, next, previous, rest, separate };
  });

  // A value passed again may have been edited in place since the child last
  // received it; `seen` is when that was.
  const seen = names.fresh('_propsSeen');
  const changed = names.fresh('_propsChanged');
  setup.push(statement('let $$seen = $$runtime.mutationTime();', { seen, runtime }));
  const body = declareParameters(patterns, cell, 'const', temporaryPattern);
  const bump = (binding: BindingNode): Expression => {
    const slot = bitmask!.slots.get(binding)!;
    const dirty = bitmask!.words[slot.word]!.dirty;
    const bit = numberLiteral(slot.bit);
    return bitmask!.versioned.has(binding)
      ? expression('($$dirty |= $$bit, $$version++)', { dirty, bit, version: versions.get(binding)! })
      : expression('$$dirty |= $$bit', { dirty, bit });
  };
  body.push(statement(reads.length > 0 ? 'let $$changed = true;' : 'let $$changed = false;', { changed }));
  if (reads.length > 0) {
    body.push(statement('$$version++;', { version: argumentsVersion }));
  }
  for (const { binding, next, previous, rest, separate } of entries) {
    // What the child reads of it, where that is not all (`optimize/read-fields.ts`).
    const fields = readFieldsName(plan, binding, names);
    const edited = fields === null ? '' : ', $$fields';
    const read: Record<string, string> = fields === null ? {} : { fields };

    // The object of all props is a new one each time: it changed where a field did that the child reads. Its handlers
    // read the others, as they run, so the child has the new object either way.
    if (!separate && fields !== null && is.Identifier(patterns[0]) && binding.binding.declarations[0] === patterns[0]) {
      body.push(statement(`if (!$$runtime.sameFields($$next, $$binding, $$fields) || $$runtime.mutatedSince($$binding, $$seen, $$fields)) {
        $$bump;
        $$changed = true;
      }`, {
        runtime, next, binding: binding.binding.name, bump: bump(binding), changed, seen, fields,
      }));
      body.push(statement('$$binding = $$next;', { binding: binding.binding.name, next }));
      continue;
    }

    // Nothing in the child assigns this, so its value is what the parent last sent.
    if (!separate) {
      body.push(statement(`if (!$$runtime.sameValue($$next, $$binding) || $$runtime.mutatedSince($$binding, $$seen${edited})) {
        $$binding = $$next;
        $$bump;
        $$changed = true;
      }`, {
        ...read, runtime, next, binding: binding.binding.name, bump: bump(binding), changed, seen,
      }));
      continue;
    }

    // A rest pattern builds a new object each time; its fields are what count.
    body.push(statement(`if (!$$same($$next, $$previous)) {
      $$binding = $$next;
      $$previous = $$next;
      $$bump;
      $$changed = true;
    } else if ($$runtime.mutatedSince($$previous, $$seen${edited})) {
      $$bump;
      $$changed = true;
    }`, {
      ...read, runtime, next, previous, binding: binding.binding.name, bump: bump(binding), changed, seen,
      same: expression(rest ? '$$runtime.sameProps' : '$$runtime.sameValue', { runtime }),
    }));
  }
  body.push(statement('$$seen = $$runtime.mutationTime();', { seen, runtime }));
  if (batch !== null) {
    body.push(statement('if ($$changed) $$batch.mark();', { changed, batch }));
  }
  const receiver = b.ArrowFunctionExpression({
    id: null,
    params: [],
    body: b.BlockStatement({ body }),
    async: false,
    generator: false,
    expression: false,
  });
  receive.push(statement('$$cell.receive = $$receiver;', { cell, receiver }));
  return { parameter, setup, receive, replacements };
}

/** Each `arguments` that means this component's own: an arrow has none, another function does. */
function argumentsReads(fn: ComponentPlan['fn']): readonly Node[] {
  const reads: Node[] = [];

  walk(fn.body!, {
    enter(node, ctx) {
      if (is.Function(node) && !is.ArrowFunctionExpression(node)) {
        ctx.skip();
      } else if (isNamed(node, 'arguments')) {
        reads.push(node);
      }
    },
  });

  return reads;
}

/** The identifiers a rest element collects into, at any depth of the patterns. */
function restTargets(patterns: readonly Node[]): ReadonlySet<Node> {
  const targets = new Set<Node>();
  for (const pattern of patterns) {
    const rests = [...(is.RestElement(pattern) ? [pattern] : []), ...findAll(pattern, 'RestElement')];
    for (const rest of rests) {
      if (is.Identifier(rest.argument)) {
        targets.add(rest.argument);
      }
    }
  }
  return targets;
}

/** Keep each native pattern in the child's lexical environment, in argument order. */
function declareParameters(
  patterns: readonly Node[],
  cell: string,
  kind: 'let' | 'const',
  replacements: ReadonlyMap<Node, Node>,
): Statement[] {
  const declarations: Statement[] = [];
  for (const [index, pattern] of patterns.entries()) {
    let target = pattern;
    let value: Expression;
    if (is.RestElement(pattern)) {
      target = pattern.argument;
      value = expression('$$cell.arguments.slice($$index)', { cell, index: numberLiteral(index) });
    } else {
      value = expression('$$cell.arguments[$$index]', { cell, index: numberLiteral(index) });
      if (is.AssignmentPattern(pattern)) {
        target = pattern.left;
        value = expression('$$value === void 0 ? $$fallback : $$value', {
          value, fallback: copy(pattern.right, replacements),
        });
      }
    }
    declarations.push(b.VariableDeclaration({
      kind,
      declarations: [b.VariableDeclarator({ id: copy(target, replacements) as never, init: value })],
    }));
  }
  return declarations;
}
