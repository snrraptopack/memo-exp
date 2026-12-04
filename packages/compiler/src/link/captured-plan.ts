/** Plan captured exports separately from the bindings their expressions originally read. */
import type { Binding, Export } from 'yuku';
import type { Module } from '../core/syntax';
import { Names } from '../core/emit/names';
import type { CapturedValuePlan, ModulePlan } from '../core/plan/model';
import { namespaceModule, openNamespaces, type Resolved } from '../core/resolve';
import { anonymousDefault, capturedExport, capturedImport, importedAnonymousDefault } from '../core/resolve/exports';

/**
 * `server`: a server build, which also captures an anonymous class or function default that a
 * render owns (`ModulePlan.requestOwnedDefault`). Otherwise such a declaration keeps its native
 * form; a render's record can hold it only under a name.
 */
export function planCapturedValues(plans: readonly ModulePlan[], resolved: Resolved, server = false): readonly ModulePlan[] {
  const byModule = new Map(plans.map((plan) => [plan.module.module, plan]));
  const captures = new Map<Export, CapturedValuePlan>();
  const names = new Map<Module, Names>();
  const namespaces = new Map<Module, readonly CapturedValuePlan[]>();

  /** Captured when it is an expression, or a declaration a server render owns. */
  const capturable = (expression: Export | null, anonymous: Export | null): Export | null => {
    if (expression !== null) return expression;
    const owned = server && anonymous !== null && byModule.get(anonymous.file)?.requestOwnedDefault === true;
    return owned ? anonymous : null;
  };

  const capture = (exported: Export): CapturedValuePlan => {
    let planned = captures.get(exported);
    if (planned !== undefined) {
      return planned;
    }

    const owner = byModule.get(exported.file)!;
    let scope = names.get(exported.file);
    if (scope === undefined) {
      scope = new Names(exported.file);
      for (const read of owner.sharedReads.values()) {
        if (read.binding.binding.file !== exported.file) {
          continue;
        }
        scope.reserve(read.name);
        if (read.observer !== undefined) {
          scope.reserve(read.observer);
        }
      }
      names.set(exported.file, scope);
    }

    planned = {
      exported,
      path: owner.module.path,
      reader: scope.fresh('_read_defaultValue'),
      observer: scope.fresh('_observe_defaultValue'),
      ...(server && owner.requestOwnedDefault === true ? { requestOwned: true } : {}),
    };
    captures.set(exported, planned);
    return planned;
  };

  /** What a namespace of this module has to observe, beyond its live bindings. */
  const observeCaptures = (namespace: Module): void => {
    if (namespaces.has(namespace)) {
      return;
    }
    const values = new Set<CapturedValuePlan>();
    for (const name of namespace.exportedNames()) {
      const exported = capturable(capturedExport(namespace, name), anonymousDefault(namespace, name));
      if (exported !== null) {
        values.add(capture(exported));
      }
    }
    namespaces.set(namespace, [...values]);
  };

  const linked = plans.map((plan) => {
    const imports = new Map<Binding, CapturedValuePlan>();

    for (const binding of plan.module.module.bindings) {
      const exported = capturable(capturedImport(binding), importedAnonymousDefault(binding));
      if (exported !== null) {
        imports.set(binding, capture(exported));
      }

      const namespace = namespaceModule(binding);
      if (namespace !== null) {
        observeCaptures(namespace);
      }
    }

    return imports.size > 0 ? { ...plan, capturedImports: imports } : plan;
  });

  for (const namespace of openNamespaces(resolved)) {
    observeCaptures(namespace);
  }

  const exports = new Map<Module, CapturedValuePlan[]>();
  for (const value of captures.values()) {
    const values = exports.get(value.exported.file) ?? [];
    values.push(value);
    exports.set(value.exported.file, values);
  }

  return linked.map((plan) => {
    return {
      ...plan,
      capturedExports: exports.get(plan.module.module) ?? [],
      capturedNamespaces: namespaces,
    };
  });
}
