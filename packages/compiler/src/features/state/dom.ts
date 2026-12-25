/** State values stay native variables; emitted version names are declared only when needed. */
import type { BindingNode } from '../../core/graph';
import type { Names } from '../../core/emit/names';

export function emitLocalState(bindings: readonly BindingNode[], names: Names): ReadonlyMap<BindingNode, string> {
  const versions = new Map<BindingNode, string>();
  for (const binding of bindings) {
    versions.set(binding, names.fresh(`_${binding.binding.name}Version`));
  }
  return versions;
}
