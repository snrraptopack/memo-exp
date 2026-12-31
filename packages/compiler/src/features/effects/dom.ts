/** Compose lifecycle calls and their activation roots on a fresh syntax tree. */
import { b, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import type { EffectGroupPlan, ModulePlan } from '../../core/plan/model';
import type { Names } from '../../core/emit/names';
import { copy } from '../../core/emit/copy';
import { expression, statement, stringLiteral } from '../../core/emit/quote';
import { fieldsReadAt, type FieldsRead } from '../../core/emit/read-fields';

export function emitLifecycleCalls(plan: ModulePlan, names: Names, runtime: string, data?: string) {
  const replacements = new Map<Node, Node>();
  const moduleOwner = stringLiteral(`aw:effects:${plan.module.path}`);
  const readAt = fieldsReadAt(plan, names);
  for (const { call, kind, inputs, owner, handed } of plan.effects.calls) {
    const parent = owner === null ? moduleOwner : expression('$$id', { id: names.of(owner, '_id') });
    const args = b.ArrayExpression({ elements: call.arguments });
    if (kind === '$cleanup') {
      replacements.set(call, expression('$$runtime.ownedCleanup($$args, $$parent)', { runtime, args, parent }));
      continue;
    }

    const register = plan.sourceFlow !== undefined && data !== undefined
      ? expression('$$data.ownedSourceEffect', { data })
      : expression('$$runtime.ownedEffect', { runtime });
    const effect = expression('$$register($$site, $$args, () => $$inputs, $$parent)', {
      register, site: stringLiteral(`${plan.module.path}:${call.start}`), args, parent,
      inputs: b.ArrayExpression({ elements: [...inputs] }),
    });
    const fields = inputs.map((input) => {
      return handed?.has(input) === true && !names.server ? expression('() => $$input', { input }) : inputFields(readAt(input));
    });
    if (is.CallExpression(effect) && fields.some((entry) => entry !== null)) {
      effect.arguments.push(b.ArrayExpression({ elements: fields.map((entry) => entry ?? expression('void 0')) }));
    }
    replacements.set(call, effect);
  }
  return replacements;
}

/** What the runtime is told of one input (`InputFields` in `runtime/src/effect.ts`). */
function inputFields(read: FieldsRead | null): Expression | null {
  if (read === null) return null;
  return expression(read.ofProps ? '[$$fields]' : '$$fields', { fields: read.fields });
}

export function emitEffectGroups(
  groups: readonly EffectGroupPlan[], scope: string, owner: string | Node,
  names: Names, runtime: string, initial: ReadonlyMap<Node, Node>,
  deferred: ReadonlyMap<Statement, number> = new Map(),
  setup: readonly Statement[] = [],
) {
  const replacements = new Map(initial);
  const declarations: Statement[] = [];
  const conditional = groups.flatMap((group, index) => {
    const contains = (statement: Statement) => group.root.start >= statement.start && group.root.end <= statement.end;
    return [...deferred.keys()].some(contains) || (setup.length > 0 && !setup.some(contains)) ? [index] : [];
  });
  const effects = names.fresh('_effects');
  const reach = (statements: readonly Statement[]) => conditional.filter((index) => {
    const root = groups[index]!.root;
    return statements.some((statement) => root.start >= statement.start && root.end <= statement.end);
  }).map((index) => statement('$$effects.reach($$index);', {
    effects, index: b.Literal({ value: index, raw: String(index) }),
  }));
  const select = (value: Expression): Expression => conditional.length === 0 ? value
    : expression('$$effects.select(() => $$value)', { effects, value });
  if (groups.length === 0) return { replacements, declarations, reach, select };
  declarations.push(statement('const $$effects = $$runtime.createEffectScope($$owner, $$conditional);', {
    effects, runtime, owner, conditional: b.ArrayExpression({ elements: conditional.map((index) => b.Literal({ value: index, raw: String(index) })) }),
  }));
  for (const [index, group] of groups.entries()) {
    const root = copy(group.root, initial);
    const callback = b.ArrowFunctionExpression({
      id: null, params: [], async: false, generator: false,
      expression: !is.Statement(root),
      body: is.Statement(root) ? b.BlockStatement({ body: [root] }) : root as Expression,
    });
    const call = expression('$$effects.watch($$index, $$callback, $$scope)', {
      effects, callback, scope, index: b.Literal({ value: index, raw: String(index) }),
    });
    replacements.set(group.root, is.Statement(root) ? b.ExpressionStatement({ expression: call, directive: null }) : call);
  }
  return { replacements, declarations, reach, select };
}
