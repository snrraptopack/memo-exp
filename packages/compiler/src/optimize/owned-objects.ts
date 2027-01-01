/**
 * Stores into an object only its own name can reach (`wiki/compiler/handlers.md`).
 *
 * A store `store.state = next` goes through `mutationTarget`, whose alias lookup first walks
 * every root of the application not yet indexed, so it can find which of them hold the edited
 * object. After a render replaces a derived list, that is a walk of the whole list on the next
 * edit anywhere. When the edited object is reachable only through the name the store is
 * written through, no other root can hold it, and that walk can find nothing.
 *
 * The object is owned when its name:
 *
 * - is declared once, as `const` or `let`, with an object literal of plain data fields (no
 *   method, accessor or `function` value, which could hand out `this`), and never reassigned;
 * - is not exported, and its module has no `eval` or `with`;
 * - is used only as the object of a member access that is not a call's callee: `store.state`,
 *   `store.state = x`, `delete store.flag`, `store.items.push(x)`, never `f(store)`, `[store]`,
 *   `other = store`, `store.method()` (which passes `store` as `this`) or `{ store }`.
 *
 * Only a store directly into it (`store.state = x`) skips the walk: `store.state.x = 1` edits
 * the object `store.state` holds, which other names may reach. The runtime still stamps the
 * object and records the edit for roots already indexed as holding it (`ownedTarget`).
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../core/syntax';
import type { ComponentPlan, ModulePlan, MutationPlan, SharedOwnerPlan } from '../core/plan/model';
import { unwrap } from '../core/plan/jsx';
import { hasDynamicScope } from './closed-lists';
import type { Optimization } from '.';

const verdicts = new WeakMap<Binding, boolean>();

/** `export const store = …` or `export { store }`. */
function exported(module: Module, binding: Binding, name: Node): boolean {
  for (const ancestor of module.ancestors(name)) {
    if (is.ExportNamedDeclaration(ancestor) || is.ExportDefaultDeclaration(ancestor)) return true;
    if (is.Program(ancestor) || is.BlockStatement(ancestor)) break;
  }
  return binding.references.some((reference) => {
    const parent = module.parentOf(reference.node);
    return parent !== null && (is.ExportSpecifier(parent) || is.ExportDefaultDeclaration(parent));
  });
}

/** An object literal whose fields are plain data: no method, accessor or `function` value. */
function plainLiteral(init: Node): boolean {
  const literal = unwrap(init);
  if (!is.ObjectExpression(literal)) return false;
  return literal.properties.every((property) => {
    if (is.SpreadElement(property)) return true;
    if (!is.Property(property) || property.kind !== 'init' || property.method) return false;
    const value = unwrap(property.value as Node);
    return !is.FunctionExpression(value) && !is.Class(value);
  });
}

/** `store.x` in any position but a call's callee: the only way `store` itself is used. */
function memberUse(module: Module, reference: Node): boolean {
  const member = module.parentOf(reference);
  if (member === null || !is.MemberExpression(member) || member.object !== reference) return false;

  let use: Node = member;
  let parent = module.parentOf(use);
  while (parent !== null && (is.ParenthesizedExpression(parent) || is.TSNonNullExpression(parent) || is.ChainExpression(parent))) {
    use = parent;
    parent = module.parentOf(use);
  }
  const called = parent !== null && (is.CallExpression(parent) || is.NewExpression(parent)) && parent.callee === use;
  const tagged = parent !== null && is.TaggedTemplateExpression(parent) && parent.tag === use;
  return !called && !tagged;
}

export function ownedObject(module: Module, binding: Binding): boolean {
  const known = verdicts.get(binding);
  if (known !== undefined) return known;

  const verdict = decide(module, binding);
  verdicts.set(binding, verdict);
  return verdict;
}

function decide(module: Module, binding: Binding): boolean {
  if (binding.declarations.length !== 1 || hasDynamicScope(module)) return false;
  const name = binding.declarations[0]!;
  const declarator = module.parentOf(name);
  if (declarator === null || !is.VariableDeclarator(declarator) || declarator.id !== name || declarator.init === null) return false;
  if (!plainLiteral(declarator.init) || exported(module, binding, name)) return false;

  return binding.references.every((reference) => {
    if (reference.inTypePosition || reference.node === name) return true;
    return !reference.isWrite && memberUse(module, reference.node);
  });
}

/** A store written directly into an owned object: `store.state = next`. */
function ownedStore(module: Module, plan: MutationPlan): boolean {
  if (plan.kind !== 'store' || plan.closed !== undefined || plan.targets.length !== 1) return false;
  const { binding, member } = plan.targets[0]!;
  if (!is.MemberExpression(member) || !is.Identifier(member.object)) return false;
  if (module.referenceOf(member.object)?.binding !== binding.binding) return false;
  return binding.binding.file === module && ownedObject(module, binding.binding);
}

function marked(plans: readonly MutationPlan[], module: Module): readonly MutationPlan[] {
  let changed = false;
  const next = plans.map((plan) => {
    if (plan.owned === true || !ownedStore(module, plan)) return plan;
    changed = true;
    return { ...plan, owned: true };
  });
  return changed ? next : plans;
}

function markedOwner<T extends ComponentPlan | SharedOwnerPlan>(owner: T, module: Module): T {
  const mutations = marked(owner.mutations, module);
  const replayMutations = marked(owner.replayMutations, module);
  return mutations === owner.mutations && replayMutations === owner.replayMutations
    ? owner
    : { ...owner, mutations, replayMutations };
}

export const ownedObjects: Optimization = {
  name: 'owned-objects',
  match(general: ModulePlan): ModulePlan | null {
    const module = general.module.module;
    let changed = false;

    const components = new Map(general.components);
    for (const [fn, component] of general.components) {
      const next = markedOwner(component, module);
      if (next !== component) {
        changed = true;
        components.set(fn, next);
      }
    }
    const sharedOwners = general.sharedOwners.map((owner) => {
      const next = markedOwner(owner, module);
      changed ||= next !== owner;
      return next;
    });
    const importedMutations = general.importedMutations === undefined ? undefined : marked(general.importedMutations, module);
    changed ||= importedMutations !== general.importedMutations;

    return changed ? { ...general, components, sharedOwners, importedMutations } : null;
  },
};
