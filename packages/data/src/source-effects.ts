/** Effects retain runtime scheduling and cleanup while their source inputs wait. */
import { captureBuildScope, ownedEffect, readPreparationScope, type EffectCallback } from '@auwla/runtime';
import { waitingSourceInputs } from './source-readiness';
import { resolvedValueSnapshot, resolvedValuesError, sourcesNotReady } from './transparent';

export function ownedSourceEffect(
  site: string,
  args: readonly unknown[],
  readInputs: () => readonly unknown[],
  owner: string,
  fields?: Parameters<typeof ownedEffect>[4],
): void {
  // Preparation must discover an active effect's prerequisites before lifecycle
  // activation, which is deliberately postponed until the DOM is published.
  readPreparationScope(owner, `effect:${site}`, () => {
    const waiting = waitingSourceInputs(readInputs());

    if (waiting !== undefined) {
      resolvedValuesError(waiting.sources);
    }
  });

  const callback = args[0] as EffectCallback;

  ownedEffect(site, [() => {
    if (waitingSourceInputs(readInputs()) !== undefined) {
      return;
    }

    // An effect can reach a pending source indirectly (through a helper, prop, or branch) that
    // `readInputs()` could not list statically. Catch only not-ready source reads, subscribe to
    // those sources in the effect's computation, and wait until they commit.
    const restore = captureBuildScope();
    try {
      return callback();
    } catch (error) {
      const sources = sourcesNotReady(error);
      if (sources === undefined) {
        throw error;
      }

      restore();
      for (const source of sources) {
        resolvedValueSnapshot(source);
      }

      return;
    }
  }], readInputs, owner, fields);
}
