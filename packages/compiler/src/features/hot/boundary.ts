/**
 * Which modules replace themselves when edited in a dev server (`wiki/compiler/project.md`,
 * "Hot replacement").
 *
 * A module accepts its own update when it defines components under keys and exports nothing
 * else: the hot runtime mounts each live instance again with the new definitions, and every other
 * module keeps its state. Any other module lets the update reach the modules importing it, as a
 * dev server does by default, until one accepts it. A separate entry (`main.ts`, which calls
 * `mount()` and defines no component) never does, so an edit reaching it reloads the page. A
 * component's file holding its own top-level `mount(...)` does, since that call runs once
 * (`core/resolve/mounts.ts`); exporting what `mount` returns (`export const app = mount(…)`) is
 * an export that is not a component, so that file reloads the page instead.
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, type Module } from '../../core/syntax';
import type { ModulePlan } from '../../core/plan';
import { explicitValueExportNames, isFrameworkMount } from '../../core/resolve/exports';
import { topLevelMounts } from '../../core/resolve/mounts';
import { componentKey, componentNameNode } from '../../core/emit/component-key';
import type { HotModule } from './emit';

/** A component defined under a key (`./App.tsx#App`), as `core/emit/dom.ts` defines it. */
interface KeyedComponent {
  readonly fn: Node;
  /** The node naming it: its id, or the variable it initializes. Null for `export default () => …`. */
  readonly name: Node | null;
}

/** What the hot runtime needs from this module (`emit.ts`). */
export function hotModule(plan: ModulePlan): HotModule {
  const components = keyedComponents(plan);
  return {
    definesComponents: components.length > 0,
    accepts: acceptsHotUpdate(plan, components),
    sources: components.map(({ fn }) => ({ key: componentKey(plan.module.module, plan.module.path, fn), line: lineOf(plan.module.module.source, fn.start) })),
  };
}

/** The 1-based line of `offset` in `source`. */
function lineOf(source: string, offset: number): number {
  let line = 1;
  for (let index = source.indexOf('\n'); index !== -1 && index < offset; index = source.indexOf('\n', index + 1)) line++;
  return line;
}

/** Whether this module accepts its own hot update. */
function acceptsHotUpdate(plan: ModulePlan, components: readonly KeyedComponent[]): boolean {
  const module = plan.module.module;
  if (components.length === 0) {
    return false;
  }

  // Evaluating a module again must not mount the app a second time. A top-level `mount(...)` runs
  // once under hot replacement (`core/resolve/mounts.ts`), so `mount` in the component's own file
  // keeps its hot updates; one anywhere else (inside a function) could run again.
  const mounts = findAll(module.program, ['CallExpression']).filter((call) => isFrameworkMount(module, call));
  const once = new Set<Node>(topLevelMounts(module));
  if (mounts.some((call) => !once.has(call))) {
    return false;
  }

  // `export * from`: names this module cannot see would go stale in its importers.
  if (module.exports.some((entry) => entry.kind === 'star' && !entry.typeOnly)) {
    return false;
  }

  return explicitValueExportNames(module).every((name) => exportsComponent(module, name, components));
}

/** The module-level components the emitter defines with a key. */
function keyedComponents(plan: ModulePlan): KeyedComponent[] {
  const module = plan.module.module;
  const keyed: KeyedComponent[] = [];
  for (const component of plan.components.values()) {
    const fn = component.fn;
    if (plan.rowOnly?.has(fn) === true) {
      continue;
    }
    const nested = [...module.ancestors(fn)].some((ancestor) => ancestor !== fn && is.Function(ancestor));
    if (nested) {
      continue;
    }
    // An anonymous declaration (`export default function () {}`) is not defined with a key.
    if (is.FunctionDeclaration(fn) && fn.id === null) {
      continue;
    }
    keyed.push({ fn, name: componentNameNode(module, fn) });
  }
  return keyed;
}

/** Whether the export `name` is one of this module's keyed components. */
function exportsComponent(module: Module, name: string, components: readonly KeyedComponent[]): boolean {
  const entry = module.exports.find((candidate) => candidate.name === name && !candidate.typeOnly);
  const binding: Binding | null = entry?.local ?? module.resolveExport(name)?.binding ?? null;
  if (binding !== null) {
    if (binding.file !== module) {
      return false;
    }
    return components.some((component) => component.name !== null && binding.declarations.includes(component.name));
  }

  // `export default () => …` exports the function itself.
  const node = entry?.node;
  return node != null && is.ExportDefaultDeclaration(node)
    && components.some((component) => component.fn === node.declaration);
}
