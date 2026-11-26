/** Primitive storage cannot own mutable aliases or need a child-value region. */
import type { Binding, Expression } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../core/syntax';
import type { BindingNode, SemanticGraph } from '../core/graph';
import type { ModulePlan, Site } from '../core/plan';
import { unwrap } from '../core/plan/jsx';
import { alwaysPrimitive } from '../core/plan/template';
import type { Optimization } from '.';

/** Every admitted initializer and successful store has a primitive result. */
function staysPrimitive(node: BindingNode): boolean {
  const { binding } = node;
  const module = binding.file;

  if (node.kind !== 'Constant' && node.kind !== 'State' && node.kind !== 'Derived') {
    return false;
  }

  // Parameter patterns, imports, var redeclarations and implicit loop values
  // need different proofs. Type annotations never establish a runtime type.
  if (binding.declarations.length !== 1) {
    return false;
  }

  const name = binding.declarations[0]!;
  const declarator = module.parentOf(name);
  const declaration = declarator === null ? null : module.parentOf(declarator);

  if (!is.VariableDeclarator(declarator) || declarator.id !== name || !is.Identifier(name)
    || !is.VariableDeclaration(declaration) || (declaration.kind !== 'let' && declaration.kind !== 'const')) {
    return false;
  }

  const parent = module.parentOf(declaration);

  if (is.ForOfStatement(parent) || is.ForInStatement(parent)) {
    return false;
  }

  if (declarator.init !== null && !alwaysPrimitive(declarator.init)) {
    return false;
  }

  for (const { site } of node.writes) {
    if (site.kind !== 'assign' && site.kind !== 'update') {
      // A primitive passed to a call or used as a member receiver cannot
      // become an object through that operation. Keep its observation intact.
      continue;
    }

    const operation = site.node;
    let target: Expression | null = null;

    if (is.AssignmentExpression(operation)) {
      if (is.ArrayPattern(operation.left) || is.ObjectPattern(operation.left)) {
        return false;
      }

      target = unwrap(operation.left);
    } else if (is.UpdateExpression(operation)) {
      target = unwrap(operation.argument);
    }

    if (!is.Identifier(target) || module.referenceOf(target)?.binding !== binding) {
      return false;
    }

    if (is.UpdateExpression(operation)) {
      continue;
    }

    if (!is.AssignmentExpression(operation)) {
      return false;
    }

    // Arithmetic/bitwise assignments always store primitives if they finish.
    // Plain and logical assignments can store their RHS unchanged.
    if ((operation.operator === '=' || operation.operator === '&&='
      || operation.operator === '||=' || operation.operator === '??=')
      && !alwaysPrimitive(operation.right)) {
      return false;
    }
  }

  return true;
}

function isModuleState(plan: ModulePlan, node: BindingNode): boolean {
  return plan.sharedOwners.some((owner) => owner.fn === null && owner.block === null && owner.state.includes(node));
}

/** Component and module bindings; source readiness and dynamic scope stay general. */
export function primitiveBindings(plan: ModulePlan, graph: SemanticGraph): ReadonlySet<Binding> {
  const module = plan.module.module;

  if (plan.sourceFlow !== undefined || findAll(module.program, 'WithStatement').length > 0
    || findAll(module.program, 'CallExpression').some((call) => {
      const callee = unwrap(call.callee);
      return is.Identifier(callee) && callee.name === 'eval';
    })) {
    return new Set();
  }

  const primitives = new Set<Binding>();

  for (const binding of module.bindings) {
    const node = graph.bindings.get(binding);

    // Module state counts too: no other module can assign it. A lexical block's
    // or factory's state has more than one activation and stays general.
    const owned = node !== undefined
      && (node.owner.runner === null ? isModuleState(plan, node) : plan.components.has(node.owner.runner));
    if (owned && staysPrimitive(node)) {
      primitives.add(binding);
    }
  }

  return primitives;
}

export const primitiveValues: Optimization = {
  name: 'primitive-values',
  match(general, graph) {
    const primitives = primitiveBindings(general, graph);

    if (primitives.size === 0) {
      return null;
    }

    const module = general.module.module;
    const proven = (identifier: Extract<Site['expression'], { type: 'Identifier' }>): boolean => {
      const binding = module.referenceOf(identifier)?.binding;
      return binding != null && primitives.has(binding);
    };
    /**
     * Evaluating this runs no authored code: no call, getter or conversion of an
     * object. Such an expression cannot dispose the view it belongs to.
     */
    const runsNoCode = (expression: Expression): boolean => {
      const value = unwrap(expression);
      if (is.Literal(value)) return !('regex' in value);
      if (is.Identifier(value)) return proven(value);
      // Creating a function runs none of it.
      if (is.ArrowFunctionExpression(value) || is.FunctionExpression(value)) return true;
      if (is.BinaryExpression(value) || is.LogicalExpression(value)) return runsNoCode(value.left as Expression) && runsNoCode(value.right);
      if (is.UnaryExpression(value)) return value.operator !== 'delete' && runsNoCode(value.argument);
      if (is.ConditionalExpression(value)) return runsNoCode(value.test) && runsNoCode(value.consequent) && runsNoCode(value.alternate);
      return false;
    };

    /**
     * `quiet`: nothing that runs before this view's sites update can run authored
     * code, as when no memo precedes them. Stored values capture elsewhere, so
     * their writes can follow anything.
     */
    const specialize = (sites: readonly Site[], quiet: boolean): readonly Site[] => {
      let changed = false;
      let settled = quiet;
      const next = sites.map((site): Site => {
        if (site.kind === 'text' && !site.primitive && !site.spread && alwaysPrimitive(site.expression, proven)) {
          changed = true;
          // A former value slot ignored writes after disposal. Only authored code
          // running since this update began can have disposed this view.
          settled &&= runsNoCode(site.expression);
          return { ...site, primitive: true, guardDisposal: !settled };
        }

        settled &&= site.kind !== 'conditional' && runsNoCode(site.expression);

        if (site.kind !== 'conditional') {
          return site;
        }

        const branches = site.branches.map((branch) => {
          const nested = specialize(branch.sites, false);

          if (nested === branch.sites) {
            return branch;
          }

          changed = true;
          return { ...branch, sites: nested };
        });

        return branches.some((branch, index) => branch !== site.branches[index])
          ? { ...site, branches }
          : site;
      });

      return changed ? next : sites;
    };

    let changed = false;
    const components = new Map(general.components);

    for (const [fn, component] of general.components) {
      // Setup runs once, before the sites exist; only memos run again before them.
      const sites = specialize(component.sites, component.memos.length === 0 && component.deferred.size === 0);
      const mutationRoots = component.mutationRoots.filter((node) => !primitives.has(node.binding));

      if (sites !== component.sites || mutationRoots.length !== component.mutationRoots.length) {
        changed = true;
        components.set(fn, { ...component, sites, mutationRoots });
      }
    }

    const values = general.values.map((value) => {
      const sites = specialize(value.sites, false);

      if (sites === value.sites) {
        return value;
      }

      changed = true;
      return { ...value, sites };
    });

    // A module's primitive binding has nothing an alias could edit.
    const sharedOwners = general.sharedOwners.map((owner) => {
      const primitive = new Set(owner.state.filter((node) => primitives.has(node.binding)));
      if (primitive.size === 0) return owner;

      changed = true;
      return { ...owner, primitive };
    });

    return changed ? { ...general, components, values, sharedOwners } : null;
  },
};
