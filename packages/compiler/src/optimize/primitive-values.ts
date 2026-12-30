/** Primitive storage cannot own mutable aliases or need a child-value region. */
import type { Binding, Expression, Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../core/syntax';
import type { BindingNode, SemanticGraph } from '../core/graph';
import type { ComponentPlan, ModulePlan, Site } from '../core/plan';
import { unwrap } from '../core/plan/jsx';
import { staticFieldRead, staticPrimitiveElement } from '../core/plan/static-data';
import { storageOwner } from '../core/plan/storage';
import { alwaysDirectText, alwaysPrimitive } from '../core/plan/template';
import { methodFact, redefinedNames } from './method-facts';
import type { Optimization } from '.';

/** Every admitted initializer and successful store has a primitive result. */
function staysPrimitive(
  node: BindingNode,
  graph: SemanticGraph,
  known?: (identifier: Extract<Node, { type: 'Identifier' }>) => boolean,
): boolean {
  const { binding } = node;
  const module = binding.file;
  const isPrim = (expr: Expression, k?: (identifier: Extract<Node, { type: 'Identifier' }>) => boolean): boolean => {
    return alwaysPrimitive(expr, k)
      || staticPrimitiveElement(expr, module, graph) !== null
      || staticFieldRead(expr, module, graph)?.primitive === true;
  };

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

  // Reading this binding itself inside one of its own writes preserves primitiveness by induction
  // once its initializer is proven primitive (e.g. `let x = 0; x = flag ? x : 1;`).
  const initKnown = known;
  const writeKnown = known === undefined
    ? undefined
    : (identifier: Extract<Node, { type: 'Identifier' }>): boolean => {
      const ref = module.referenceOf(identifier)?.binding;
      return ref === binding || known(identifier);
    };

  if (declarator.init !== null && !isPrim(declarator.init, initKnown)) {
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
      && !isPrim(operation.right, writeKnown)) {
      return false;
    }
  }

  return true;
}

function isModuleState(plan: ModulePlan, node: BindingNode): boolean {
  return plan.sharedOwners.some((owner) => owner.fn === null && owner.block === null && owner.state.includes(node));
}

/** Bindings that may carry a source handle, readiness cell, or waiting marker. */
export function sourceCarriedBindings(plan: ModulePlan): ReadonlySet<Binding> {
  const flow = plan.sourceFlow;
  if (flow === undefined) return new Set();
  const carried = new Set<Binding>();
  const module = plan.module.module;
  for (const node of flow.bindingBuilders.keys()) carried.add(node.binding);
  for (const { declaration } of flow.moduleSources) {
    for (const id of findAll(declaration.id, 'Identifier')) {
      const b = module.bindingOf(id);
      if (b !== null) carried.add(b);
    }
  }
  for (const declaration of flow.patterns.keys()) {
    for (const id of findAll(declaration.id, 'Identifier')) {
      const b = module.bindingOf(id);
      if (b !== null) carried.add(b);
    }
  }
  for (const ref of flow.payloadReads) {
    const b = module.referenceOf(ref)?.binding;
    if (b != null) carried.add(b);
  }
  for (const component of plan.components.values()) {
    for (const entry of component.sources?.bindings ?? []) carried.add(entry.binding.binding);
  }
  return carried;
}

/** Component and module bindings; dynamic scope stays general. */
export function primitiveBindings(plan: ModulePlan, graph: SemanticGraph): ReadonlySet<Binding> {
  const module = plan.module.module;

  if (findAll(module.program, 'WithStatement').length > 0
    || findAll(module.program, 'CallExpression').some((call) => {
      const callee = unwrap(call.callee);
      return is.Identifier(callee) && callee.name === 'eval';
    })) {
    return new Set();
  }

  const flow = plan.sourceFlow;
  const carried = sourceCarriedBindings(plan);
  const guardedValue = (node: BindingNode): boolean => {
    if (flow === undefined) return false;
    if (carried.has(node.binding)) return true;
    if (node.initial?.initializer != null && flow.guards.has(node.initial.initializer as Expression)) return true;
    return node.writes.some(({ site }) => {
      const op = site.node;
      return is.AssignmentExpression(op) && flow.guards.has(op.right);
    });
  };

  const candidates: BindingNode[] = [];

  for (const binding of module.bindings) {
    const node = graph.bindings.get(binding);

    // Module-level bindings count too (including unshared primitive constants like `const email = '...'`):
    // no other module can assign them. A lexical block's or factory's state has more than one
    // activation and stays general.
    const owned = node !== undefined
      && !guardedValue(node)
      && (node.owner.runner === null
        ? (isModuleState(plan, node) || storageOwner(node) === null)
        : plan.components.has(node.owner.runner));
    if (owned) {
      candidates.push(node);
    }
  }

  const primitives = new Set<Binding>();
  const isProven = (identifier: Extract<Node, { type: 'Identifier' }>): boolean => {
    const ref = module.referenceOf(identifier)?.binding;
    return ref != null && primitives.has(ref);
  };
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of candidates) {
      if (primitives.has(node.binding)) continue;
      if (staysPrimitive(node, graph, isProven)) {
        primitives.add(node.binding);
        grew = true;
      }
    }
  }

  return primitives;
}

/**
 * Whether every read of `node` only tests its identity, truthiness, or `typeof`
 * (`===`, `!==`, `!x`, `typeof x`, or a branch test). In-place mutations to an object
 * held by `node` can never change any of these operations, so `node` never needs to
 * be watched as a mutation root (reassignments still bump its version).
 */
function identityOnlyReads(node: BindingNode): boolean {
  if (node.kind !== 'Constant' && node.kind !== 'State' && node.kind !== 'Derived') return false;
  const module = node.binding.file;
  for (const reference of node.binding.references) {
    if (reference.inTypePosition || reference.isWrite) continue;
    let current: Node = reference.node;
    let parent = module.parentOf(current);
    while (is.ParenthesizedExpression(parent)) {
      current = parent;
      parent = module.parentOf(current);
    }
    if (is.BinaryExpression(parent) && (parent.operator === '===' || parent.operator === '!==')) continue;
    if (is.UnaryExpression(parent) && (parent.operator === '!' || parent.operator === 'typeof')) continue;
    if ((is.IfStatement(parent) || is.ConditionalExpression(parent)) && parent.test === current) continue;
    return false;
  }
  return true;
}

export const primitiveValues: Optimization = {
  name: 'primitive-values',
  match(general, graph) {
    const primitives = primitiveBindings(general, graph);
    const module = general.module.module;
    const flow = general.sourceFlow;
    const carried = sourceCarriedBindings(general);
    const dynamicScope = findAll(module.program, 'WithStatement').length > 0
      || findAll(module.program, 'CallExpression').some((call) => {
        const callee = unwrap(call.callee);
        return is.Identifier(callee) && callee.name === 'eval';
      });
    const identityOnly = new Set<Binding>();
    if (!dynamicScope) {
      for (const component of general.components.values()) {
        for (const root of component.mutationRoots) {
          if (!primitives.has(root.binding) && !carried.has(root.binding) && identityOnlyReads(root)) identityOnly.add(root.binding);
        }
      }
    }

    if (primitives.size === 0 && identityOnly.size === 0) {
      // Still check whether any site reads a static primitive record field or static primitive array element.
      const hasStaticField = (sites: readonly Site[]): boolean => sites.some((site) => {
        if (site.kind === 'text' && !site.spread && (!site.primitive || site.directText !== true)
          && (staticFieldRead(site.expression, module, graph) !== null
            || staticPrimitiveElement(site.expression, module, graph) !== null)) return true;
        return site.kind === 'conditional' && site.branches.some((branch) => hasStaticField(branch.sites));
      });
      const anyStatic = [...general.components.values()].some((c) => hasStaticField(c.sites))
        || general.values.some((v) => hasStaticField(v.sites));
      if (!anyStatic) return null;
    }
    const proven = (identifier: Extract<Site['expression'], { type: 'Identifier' }>): boolean => {
      const binding = module.referenceOf(identifier)?.binding;
      return binding != null && primitives.has(binding);
    };
    const directBindings = new Set<Binding>();
    for (const binding of primitives) {
      const node = graph.bindings.get(binding);
      const declarator = node !== undefined ? binding.file.parentOf(binding.declarations[0]!) : null;
      if (node !== undefined && is.VariableDeclarator(declarator) && declarator.init !== null) {
        directBindings.add(binding);
      }
    }
    const isDirect = (identifier: Extract<Site['expression'], { type: 'Identifier' }>): boolean => {
      const binding = module.referenceOf(identifier)?.binding;
      return binding != null && directBindings.has(binding);
    };
    const redefined = redefinedNames(module);
    const isDirectExpr = (expr: Expression): boolean => {
      return alwaysDirectText(expr, isDirect)
        || staticPrimitiveElement(expr, module, graph)?.directText === true
        || staticFieldRead(expr, module, graph)?.directText === true;
    };
    let refined = true;
    while (refined && directBindings.size > 0) {
      refined = false;
      for (const binding of [...directBindings]) {
        const node = graph.bindings.get(binding)!;
        const declarator = binding.file.parentOf(binding.declarations[0]!) as Extract<Node, { type: 'VariableDeclarator' }>;
        let ok = isDirectExpr(declarator.init!);
        if (ok) {
          for (const { site } of node.writes) {
            if (site.kind !== 'assign') continue;
            const op = site.node;
            if (is.AssignmentExpression(op)
              && (op.operator === '=' || op.operator === '&&=' || op.operator === '||=' || op.operator === '??=')
              && !isDirectExpr(op.right)) {
              ok = false;
              break;
            }
          }
        }
        if (!ok) {
          directBindings.delete(binding);
          refined = true;
        }
      }
    }
    const pureFormatCall = (value: Node): boolean => {
      if (!is.CallExpression(value) || !is.MemberExpression(value.callee) || value.callee.computed) return false;
      if (!is.Identifier(value.callee.property)) return false;
      const name = value.callee.property.name;
      if (redefined.has(name) || methodFact(name)?.stringResult !== true) return false;
      if (value.arguments.some((arg) => is.SpreadElement(arg))) return false;
      return runsNoCode(value.callee.object as Expression)
        && value.arguments.every((arg) => runsNoCode(arg as Expression));
    };
    const runsNoCode = (expression: Expression): boolean => {
      const value = unwrap(expression);
      if (staticFieldRead(value, module, graph)?.primitive === true) return true;
      if (staticPrimitiveElement(value, module, graph) !== null) return true;
      if (pureFormatCall(value)) return true;
      if (is.Literal(value)) return !('regex' in value);
      if (is.Identifier(value)) return proven(value);
      if (is.TemplateLiteral(value)) return value.expressions.every(runsNoCode);
      // Creating a function runs none of it.
      if (is.ArrowFunctionExpression(value) || is.FunctionExpression(value)) return true;
      if (is.BinaryExpression(value)) {
        return value.operator !== 'in' && value.operator !== 'instanceof'
          && runsNoCode(value.left as Expression) && runsNoCode(value.right);
      }
      if (is.LogicalExpression(value)) return runsNoCode(value.left as Expression) && runsNoCode(value.right);
      if (is.UnaryExpression(value)) return value.operator !== 'delete' && runsNoCode(value.argument);
      if (is.ConditionalExpression(value)) return runsNoCode(value.test) && runsNoCode(value.consequent) && runsNoCode(value.alternate);
      if (is.ObjectExpression(value)) {
        return value.properties.every((prop) => is.Property(prop) && prop.kind === 'init'
          && !prop.computed && !prop.method && runsNoCode(prop.value as Expression));
      }
      return false;
    };

    const memosRunNoCode = (component: ComponentPlan): boolean => {
      if (component.deferred.size > 0 || (component.watched?.length ?? 0) > 0) {
        return false;
      }

      return component.memos.every((group) => {
        return !group.dynamic
          && group.possibleOutputs.size === 0
          && group.steps.every((step) => is.VariableDeclarator(step))
          && group.computations.every((memo) => {
            return !memo.nested
              && memo.builders.length === 0
              && memo.possibleBuilders.size === 0
              && memo.targets.length === 1
              && is.Identifier(memo.declarator.id)
              && (memo.declarator.init === null || runsNoCode(memo.declarator.init));
          });
      });
    };

    const setupRunsNoCode = (component: ComponentPlan): boolean => {
      return component.setup.every((statement) => {
        if (is.FunctionDeclaration(statement)) {
          return true;
        }

        if (!is.VariableDeclaration(statement) || (statement.kind !== 'let' && statement.kind !== 'const')) {
          return false;
        }

        return statement.declarations.every((declarator) => {
          return is.Identifier(declarator.id) && (declarator.init === null || runsNoCode(declarator.init));
        });
      });
    };

    const siteRunsNoCode = (site: Site): boolean => {
      if (site.kind === 'event') {
        return runsNoCode(site.expression);
      }

      if (site.kind === 'text') {
        return site.primitive
          && site.guardDisposal !== true
          && site.spread !== true
          && site.listStrategy === undefined
          && site.routeRegion !== true
          && (site.parts === undefined
            ? runsNoCode(site.expression)
            : site.parts.every((part) => typeof part === 'string' || runsNoCode(part)));
      }

      if (site.kind === 'attribute' || site.kind === 'property') {
        return runsNoCode(site.expression);
      }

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
        if (site.kind === 'text' && !site.spread) {
          const sourceSite = flow !== undefined && (flow.presented.has(site.expression) || flow.guards.has(site.expression));
          if (sourceSite) {
            settled = false;
            return site;
          }
          const staticField = staticFieldRead(site.expression, module, graph);
          const staticEl = staticField === null ? staticPrimitiveElement(site.expression, module, graph) : null;
          const becamePrimitive = !site.primitive && (alwaysPrimitive(site.expression, proven)
            || staticField?.primitive === true || staticEl?.primitive === true);
          const direct = site.parts === undefined
            && (site.directText === true || alwaysDirectText(site.expression, isDirect)
              || staticField?.directText === true || staticEl?.directText === true);
          const becameDirect = direct && site.directText !== true;
          if (becamePrimitive) {
            changed = true;
            // A former value slot ignored writes after disposal. Only authored code
            // running since this update began can have disposed this view.
            settled &&= runsNoCode(site.expression);
            return {
              ...site,
              primitive: true,
              guardDisposal: !settled,
              ...(direct ? { directText: true } : {}),
            };
          }
          settled &&= runsNoCode(site.expression);
          if (becameDirect) {
            changed = true;
            return { ...site, directText: true };
          }
          return site;
        }

        settled &&= site.kind === 'conditional'
          ? site.selectorInputs.every(runsNoCode)
          : runsNoCode(site.expression);

        if (site.kind !== 'conditional') {
          return site;
        }

        const branchQuiet = settled;
        const branches = site.branches.map((branch) => {
          const nested = specialize(branch.sites, branchQuiet);

          if (nested === branch.sites) {
            return branch;
          }

          changed = true;
          return { ...branch, sites: nested };
        });
        settled &&= branches.every((branch) => branch.sites.every(siteRunsNoCode));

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
      const quietMemos = memosRunNoCode(component);
      const sites = specialize(component.sites, quietMemos);
      const localState = new Set(component.state);
      let dynamicSites = component.dynamicSites;
      if (dynamicSites.size > 0) {
        let pruned = false;
        const nextDynamic = new Set<Expression>();
        for (const expr of dynamicSites) {
          const inputs = component.siteInputs.get(expr) ?? [];
          const sourceWrapped = flow !== undefined
            && (flow.presented.has(expr) || flow.guards.has(expr)
              || (is.JSXElement(expr) && (flow.elements.has(expr) || flow.suspends.has(expr) || flow.groups.includes(expr))));
          if (!sourceWrapped
            && component.convertingSites?.has(expr) !== true
            && inputs.every((binding) => localState.has(binding))
            && runsNoCode(expr)) {
            pruned = true;
            continue;
          }
          nextDynamic.add(expr);
        }
        if (pruned) dynamicSites = nextDynamic;
      }
      const mutationRoots = component.mutationRoots.filter((node) => !primitives.has(node.binding) && !identityOnly.has(node.binding));
      const primitive = new Set(component.state.filter((node) => primitives.has(node.binding)));
      const quietScope = component.takeovers.length === 0
        && mutationRoots.length === 0
        && component.deferred.size === 0
        && (component.watched?.length ?? 0) === 0
        && dynamicSites.size === 0
        && component.sources === undefined
        && (component.convertingSites?.size ?? 0) === 0
        && component.fn.params.every((param) => is.Identifier(param))
        && !component.state.some((node) => node.kind === 'Prop')
        && quietMemos
        && setupRunsNoCode(component)
        && sites.every(siteRunsNoCode);

      if (sites !== component.sites || dynamicSites !== component.dynamicSites
        || mutationRoots.length !== component.mutationRoots.length || primitive.size > 0 || quietScope) {
        changed = true;
        components.set(fn, {
          ...component,
          sites,
          ...(dynamicSites === component.dynamicSites ? {} : { dynamicSites }),
          mutationRoots,
          ...(primitive.size === 0 ? {} : { primitive }),
          ...(quietScope ? { quietScope } : {}),
        });
      }
    }

    // Both `ValueSlot.write` and `row-list` check `if (disposed) return` before invoking a view's
    // `update()`. Only authored code running inside `update()` before a text site (a preceding
    // impure row declaration or an earlier non-quiet site) can dispose the view mid-update.
    const quietValueEntry = (node: Node): boolean => {
      let current = node;
      let parent = module.parentOf(current);
      while (parent !== null && is.ParenthesizedExpression(parent)) {
        current = parent;
        parent = module.parentOf(current);
      }
      if (parent === null || !is.ReturnStatement(parent)) return true;
      const block = module.parentOf(parent);
      if (block === null || !is.BlockStatement(block)) return true;
      for (const stmt of block.body) {
        if (stmt === parent) break;
        if (!is.VariableDeclaration(stmt) || stmt.kind !== 'const') return false;
        for (const declarator of stmt.declarations) {
          if (!is.Identifier(declarator.id) || declarator.init === null || !runsNoCode(declarator.init)) {
            return false;
          }
        }
      }
      return true;
    };

    const values = general.values.map((value) => {
      const sites = specialize(value.sites, quietValueEntry(value.node));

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
