/** Write wrappers preserve native expression values and only mark executed writes. */
import { b, walk, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode } from '../../core/graph';
import type { WritePlan } from '../../core/plan/model';
import type { ComponentBitmask, Names } from '../../core/emit/names';
import { bitmaskBumpStatements, bitmaskWordMasks } from '../../core/emit/names';
import { copy } from '../../core/emit/copy';
import { expression, numberLiteral, statement } from '../../core/emit/quote';
import { unwrap } from '../../core/plan/jsx';

export interface WritesEmit {
  readonly replacements: ReadonlyMap<Node, Node>;
  readonly declarations: readonly Statement[];
}

/** Keep authored const writes read-only even when a memo needs writable storage. */
export function emitConstWrites(bindings: readonly BindingNode[], names: Names, runtime: string) {
  const replacements = new Map<Node, Node>();
  for (const target of bindings) {
    for (const { site } of target.writes) {
      if (site.kind !== 'assign' && site.kind !== 'update') continue;
      const value = names.fresh('_assigned');
      // PutValue happens after the RHS. Read inside the setter so a write in
      // the TDZ still throws ReferenceError at that point, before TypeError.
      replacements.set(site.reference.node, expression(`({
        get value() { return $$binding; },
        set value($$value) { $$binding; $$runtime.rejectConstAssignment(); }
      }).value`, { binding: target.binding.name, runtime, value }));
    }
  }
  return replacements;
}

export function emitWrites(
  writes: readonly WritePlan[], versions: ReadonlyMap<BindingNode, string>, names: Names, runtime: string, batch: string | null,
  initial: ReadonlyMap<Node, Node> = new Map(),
  handled: ReadonlySet<BindingNode> = new Set(),
  primitives?: ReadonlySet<BindingNode>,
  bitmask?: ComponentBitmask,
): WritesEmit {
  const replacements = new Map(initial);
  const declarations: Statement[] = [];
  const helpers = new Map<string, string>();

  const sharedWrite = new Map<number, string>();
  const sharedAssign = new Map<number, string>();

  const targetWordVar = (word: number): string => {
    const entry = bitmask!.words[word]!;
    return bitmask!.writeTarget === 'mask' ? entry.mask : entry.dirty;
  };

  /** Single-word pure-bitmask targets can share one per-word `_write` / `_assign` helper. */
  const pureBitmaskWord = (targets: readonly BindingNode[]): { readonly word: number; readonly mask: number } | null => {
    if (bitmask === undefined || targets.length === 0) return null;
    if (targets.some((target) => !bitmask.slots.has(target) || bitmask.versioned.has(target))) return null;
    const words = bitmaskWordMasks(bitmask, targets);
    return words.length === 1 ? words[0]! : null;
  };

  // If any pure-bitmask assignment target is non-primitive, share one `_MD.unchangedWrite` helper
  // across all pure-bitmask targets instead of emitting two nearly identical `_assign` functions.
  const allPureBitmaskAssignsPrimitive = bitmask !== undefined && writes.every((write) => {
    const targets = write.targets.filter((target) => !handled.has(target));
    if (targets.length !== 1 || pureBitmaskWord(targets) === null) return true;
    const original = write.operation;
    if (!is.AssignmentExpression(original) || ['&&=', '||=', '??='].includes(original.operator)) return true;
    if (!is.Identifier(unwrap(original.left))) return true;
    if (!targets[0]!.writes.some(({ site }) => site.node === original && site.timing === 'later')) return true;
    return primitives?.has(targets[0]!) === true;
  });

  const sharedWriteHelper = (word: number): string => {
    const existing = sharedWrite.get(word);
    if (existing !== undefined) return existing;
    const fn = names.fresh('_write');
    sharedWrite.set(word, fn);
    const bit = names.fresh('_bit');
    const value = names.fresh('_value');
    const body: Statement[] = [statement('$$target |= $$bit;', { target: targetWordVar(word), bit })];
    if (batch !== null) body.push(statement('$$batch.mark();', { batch }));
    body.push(b.ReturnStatement({ argument: b.Identifier({ name: value }) }));
    declarations.push(b.FunctionDeclaration({
      id: b.Identifier({ name: fn }),
      params: [b.Identifier({ name: bit }), b.Identifier({ name: value })],
      body: b.BlockStatement({ body }), async: false, generator: false, expression: false,
    }));
    return fn;
  };

  const sharedAssignHelper = (word: number): string => {
    const existing = sharedAssign.get(word);
    if (existing !== undefined) return existing;
    const fn = names.fresh('_assign');
    sharedAssign.set(word, fn);
    const bit = names.fresh('_bit');
    const before = names.fresh('_before');
    const after = names.fresh('_after');
    const bump: Statement[] = [statement('$$target |= $$bit;', { target: targetWordVar(word), bit })];
    if (batch !== null) bump.push(statement('$$batch.mark();', { batch }));
    const unchanged = allPureBitmaskAssignsPrimitive
      ? expression('Object.is($$before, $$after)', { before, after })
      : expression('$$runtime.unchangedWrite($$before, $$after)', { runtime, before, after });
    declarations.push(b.FunctionDeclaration({
      id: b.Identifier({ name: fn }),
      params: [b.Identifier({ name: bit }), b.Identifier({ name: before }), b.Identifier({ name: after })],
      body: b.BlockStatement({
        body: [
          b.IfStatement({
            test: b.UnaryExpression({ operator: '!', prefix: true, argument: unchanged }),
            consequent: b.BlockStatement({ body: bump }),
            alternate: null,
          }),
          b.ReturnStatement({ argument: b.Identifier({ name: after }) }),
        ],
      }),
      async: false, generator: false, expression: false,
    }));
    return fn;
  };

  const bumpStatements = (targets: readonly BindingNode[]): Statement[] => {
    if (bitmask === undefined) {
      return targets.map((target) => statement('$$version++;', { version: versions.get(target)! }));
    }
    return bitmaskBumpStatements(bitmask, targets, versions);
  };

  const helperFor = (targets: readonly BindingNode[]): string => {
    const changed = targets.map((target) => versions.get(target)!);
    const key = [...changed].sort().join(',');
    const existing = helpers.get(key);
    if (existing !== undefined) return existing;
    const helper = names.fresh('_write');
    helpers.set(key, helper);
    const value = names.fresh('_value');
    const body: Statement[] = bumpStatements(targets);
    if (batch !== null) body.push(statement('$$batch.mark();', { batch }));
    body.push(b.ReturnStatement({ argument: b.Identifier({ name: value }) }));
    declarations.push(b.FunctionDeclaration({
      id: b.Identifier({ name: helper }), params: [b.Identifier({ name: value })],
      body: b.BlockStatement({ body }), async: false, generator: false, expression: false,
    }));
    return helper;
  };

  // `_assign(n, n = 1)`: the value before and after, so a write that changes
  // nothing reports nothing (`wiki/decisions.md`, 2026-11-05). Inline the version
  // bump directly so bindings that only use `_assign` never emit a second `_write` wrapper.
  const assigners = new Map<string, string>();
  const assignFor = (targets: readonly BindingNode[]): string => {
    const changed = targets.map((target) => versions.get(target)!);
    const key = [...changed].sort().join(',');
    const existing = assigners.get(key);
    if (existing !== undefined) return existing;
    const assign = names.fresh('_assign');
    assigners.set(key, assign);
    const before = names.fresh('_before');
    const after = names.fresh('_after');
    const bump: Statement[] = bumpStatements(targets);
    if (batch !== null) bump.push(statement('$$batch.mark();', { batch }));
    const unchanged = targets.every((target) => primitives?.has(target) === true)
      ? expression('Object.is($$before, $$after)', { before, after })
      : expression('$$runtime.unchangedWrite($$before, $$after)', { runtime, before, after });
    declarations.push(b.FunctionDeclaration({
      id: b.Identifier({ name: assign }),
      params: [b.Identifier({ name: before }), b.Identifier({ name: after })],
      body: b.BlockStatement({
        body: [
          b.IfStatement({
            test: b.UnaryExpression({ operator: '!', prefix: true, argument: unchanged }),
            consequent: b.BlockStatement({ body: bump }),
            alternate: null,
          }),
          b.ReturnStatement({ argument: b.Identifier({ name: after }) }),
        ],
      }),
      async: false, generator: false, expression: false,
    }));
    return assign;
  };

  const emitWriteCall = (targets: readonly BindingNode[], op?: Expression): Expression => {
    const pure = pureBitmaskWord(targets);
    if (pure !== null) {
      const helper = sharedWriteHelper(pure.word);
      const mask = numberLiteral(pure.mask);
      return op === undefined
        ? expression('$$helper($$mask)', { helper, mask })
        : expression('$$helper($$mask, $$op)', { helper, mask, op });
    }
    const helper = helperFor(targets);
    return op === undefined
      ? expression('$$helper()', { helper })
      : expression('$$helper($$op)', { helper, op });
  };

  const emitAssignCall = (targets: readonly BindingNode[], before: Expression, op: Expression): Expression => {
    const pure = pureBitmaskWord(targets);
    if (pure !== null) {
      const assign = sharedAssignHelper(pure.word);
      return expression('$$assign($$mask, $$before, $$op)', {
        assign, mask: numberLiteral(pure.mask), before, op,
      });
    }
    return expression('$$assign($$before, $$op)', { assign: assignFor(targets), before, op });
  };

  // Inner operations must be replaced before their containing expression is
  // copied: `a = b++` performs both writes and preserves the postfix result.
  const ordered = [...writes].sort((left, right) => {
    return (left.operation.end - left.operation.start) - (right.operation.end - right.operation.start);
  });
  for (const write of ordered) {
    const original = write.operation;
    const targets = write.targets.filter((target) => !handled.has(target));
    if (targets.length === 0) {
      const operation = copy(original, replacements);
      expandShorthand(operation);
      replacements.set(original, operation);
      continue;
    }
    const left = is.AssignmentExpression(original) || is.ForOfStatement(original) || is.ForInStatement(original)
      ? original.left : null;
    if (is.ArrayPattern(left) || is.ObjectPattern(left)) {
      // Each native target must report its own completed assignment. Wrapping
      // the whole pattern would lose writes if a later getter/default throws.
      const targetReplacements = new Map(replacements);
      for (const target of targets) {
        const value = names.fresh('_assigned');
        // Build the setter at the original target, not at the component top:
        // block-scoped targets must retain their own lexical environment.
        for (const { site } of target.writes) {
          if (site.node !== original) continue;
          const binding = initial.get(site.reference.node) ?? b.Identifier({ name: target.binding.name });
          const notify = emitWriteCall([target], b.Identifier({ name: value }));
          const receiver = expression(`({ set value($$value) {
            $$binding = $$value;
            $$notify;
          } }).value`, { value, binding, notify });
          targetReplacements.set(site.reference.node, receiver);
        }
      }
      const operation = copy(original, targetReplacements);
      expandShorthand(operation);
      replacements.set(original, operation);
      continue;
    }

    const operation = copy(write.operation, replacements);
    if (is.ForOfStatement(operation) || is.ForInStatement(operation)) {
      const body = is.BlockStatement(operation.body) ? operation.body.body : [operation.body];
      operation.body = b.BlockStatement({ body: [statement('$$notify;', { notify: emitWriteCall(targets) }), ...body] });
      replacements.set(write.operation, operation);
      continue;
    }

    if (is.AssignmentExpression(operation)
      && ['&&=', '||=', '??='].includes(operation.operator)) {
      // Targets in this slice are binding assignments, so reading the identifier
      // twice has no observable getter or computed-key effect.
      const operator = operation.operator.slice(0, -1) as '&&' | '||' | '??';
      const target = copy(operation.left) as Expression;
      operation.operator = '=';
      const assign = emitWriteCall(targets, operation);
      replacements.set(write.operation, b.LogicalExpression({ operator, left: target, right: assign }));
    } else if (is.AssignmentExpression(operation) && targets.length === 1 && is.Identifier(unwrap(operation.left))
      // Reading the binding first would change what a write in its dead zone does;
      // only a write in the body can run there.
      && targets[0]!.writes.some(({ site }) => site.node === original && site.timing === 'later')) {
      replacements.set(write.operation, emitAssignCall(targets, copy(unwrap(operation.left)) as Expression, operation));
    } else {
      replacements.set(write.operation, emitWriteCall(targets, operation as Expression));
    }
  }
  return { replacements, declarations };
}

function expandShorthand(operation: Node): void {
  walk(operation, {
    Property(node) {
      // `{ x }` is now `{ x: _target.value }`; defaults keep the original key.
      if (node.shorthand) node.shorthand = false;
    },
  });
}
