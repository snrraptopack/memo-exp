/**
 * `$effect` and `$cleanup` are markers, not functions (`wiki/compiler/effects.md`, "Rules"). The
 * compiler replaces a direct call, `$effect(() => …)`, and nothing else: no `$effect` value exists
 * at run time. Used any other way (`const run = $effect`, `fn($effect)`, `typeof $cleanup`), the
 * marker stays in the output and the page fails with "$effect is not defined". That is a compile
 * error instead (`wiki/decisions.md`, 2026-11-16).
 *
 * A module that declares or assigns its own `$effect` has an ordinary function of that name
 * (`lifecycleKind`, `core/resolve/ambient.ts`), which may be used however it likes.
 */
import { is } from 'yuku/utils';
import { unresolvedReferences } from '../../core/syntax';
import { CompileError } from '../../core/diagnostics';
import type { Resolved } from '../../core/resolve';

const MARKERS = new Set(['$effect', '$cleanup']);

/** Throws a `CompileError` at the first marker that is not called directly. */
export function checkLifecycleMarkers(resolved: Resolved): void {
  for (const entry of resolved.modules) {
    const module = entry.module;
    const unresolved = unresolvedReferences(module).filter((reference) => {
      return !reference.inTypePosition && MARKERS.has(reference.name);
    });
    // Code that assigns the global itself has a function of that name, not the marker.
    const assigned = new Set(unresolved.filter((reference) => reference.isWrite).map((reference) => reference.name));

    for (const reference of unresolved) {
      if (reference.isWrite || assigned.has(reference.name)) {
        continue;
      }
      const parent = module.parentOf(reference.node);
      if (parent !== null && is.CallExpression(parent) && parent.callee === reference.node) {
        continue;
      }
      const name = reference.name;
      throw CompileError.at(
        {
          what: `\`${name}\` is used here as a value instead of being called`,
          why: `The compiler replaces each \`${name}(…)\` call with its own code, so there is no \`${name}\` function to `
            + 'pass around or call later.',
          fix: `Call \`${name}\` directly where the ${name === '$effect' ? 'effect is' : 'cleanup is'} declared, with a function.`,
          example: name === '$effect'
            ? { before: 'const run = $effect;\nrun(() => save(draft));', after: '$effect(() => save(draft));' }
            : { before: 'const stop = $cleanup;\nstop(() => timer.stop());', after: '$cleanup(() => timer.stop());' },
          code: 'AW-E001',
        },
        entry.path,
        module.source,
        reference.node.start,
      );
    }
  }
}
