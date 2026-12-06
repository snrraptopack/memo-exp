/** Implicit ref assignments participate in the same graph as authored writes. */
import type { Expression, Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../../core/syntax';
import type { Binding, Resolved } from '../../core/resolve';
import { importedDefinition } from '../../core/resolve';
import type { BindingFacts } from '../../core/graph';
import { unwrap } from '../../core/plan/jsx';

export interface RefTarget {
  readonly expression: Extract<Node, { type: 'Identifier' | 'MemberExpression' }>;
  readonly binding: Binding;
}

/** Array entries may independently be assignment targets or authored callbacks. */
export function refTargets(resolved: Resolved): RefTarget[] {
  const targets: RefTarget[] = [];
  for (const { module } of resolved.modules) {
    const visit = (value: Node): void => {
      value = unwrap(value as Expression);
      if (is.ArrayExpression(value)) {
        for (const entry of value.elements) {
          if (entry !== null && !is.SpreadElement(entry)) visit(entry);
        }
        return;
      }
      if (!is.Identifier(value) && !is.MemberExpression(value)) return;
      const expression = value;
      while (is.MemberExpression(value)) value = value.object;
      if (!is.Identifier(value)) return;
      const binding = module.referenceOf(value)?.binding;
      if (binding === null || binding === undefined) return;
      // `ref={listen}` with `const listen = () => …` can only be a callback: nothing can assign a
      // `const`, and an assignment to one does not even compile (the devtools, 2026-12-06).
      if (expression === value && declaredConst(module, binding)) return;
      targets.push({ expression, binding });
    };
    for (const attribute of findAll(module.program, 'JSXAttribute')) {
      if (!is.JSXIdentifier(attribute.name) || attribute.name.name !== 'ref') continue;
      if (is.JSXExpressionContainer(attribute.value) && !is.JSXEmptyExpression(attribute.value.expression)) {
        visit(attribute.value.expression);
      }
    }
  }
  return targets;
}

/** Whether `binding` is a `const` (or `using`) declaration, which no ref can assign. */
function declaredConst(module: Resolved['modules'][number]['module'], binding: Binding): boolean {
  if (binding.declarations.length !== 1) return false;
  const declarator = module.parentOf(binding.declarations[0]!);
  if (!is.VariableDeclarator(declarator) || declarator.id !== binding.declarations[0]) return false;
  const declaration = module.parentOf(declarator);
  return is.VariableDeclaration(declaration) && declaration.kind !== 'let' && declaration.kind !== 'var';
}

export function classifyRefs(initial: ReadonlyMap<Binding, BindingFacts>, targets: readonly RefTarget[]) {
  const facts = new Map(initial);
  for (const { expression, binding } of targets) {
    const fact = facts.get(binding);
    if (fact === undefined || fact.kind === 'Prop') continue;
    facts.set(binding, { ...fact, kind: is.Identifier(expression) ? 'Ref' : 'State' });
    if (is.MemberExpression(expression)) {
      const definition = importedDefinition(binding);
      const source = definition === null ? undefined : facts.get(definition);
      if (definition !== null && source !== undefined) {
        facts.set(definition, { ...source, kind: 'State' });
      }
    }
  }
  return facts;
}
