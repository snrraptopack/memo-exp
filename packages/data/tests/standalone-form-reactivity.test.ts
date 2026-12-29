/**
 * Regression test: a standalone `$forms()` source must remain reactive in
 * `whenSourceInputs` + `readSourceValue` even when no `$fetch()` or `DataRuntime`
 * has ever been created in the process (`hasExternalDataSources() === false`).
 */
import { describe, expect, it } from 'bun:test';
import { createBuildScope, createComputation } from '@auwla/runtime';
import { $forms } from '../src/forms';
import { readSourceValue, whenSourceInputs } from '../src/source-readiness';
import { ownSourceFrame } from '../src/source-scope';

describe('standalone $forms() reactivity without DataRuntime', () => {
  it('tracks and invalidates computations reading a form result when no $fetch() exists', async () => {
    const form = $forms((data: FormData) => `Saved: ${String(data.get('name') ?? '')}`);

    let invalidated = 0;
    const computation = createComputation(() => {
      invalidated++;
    });
    const scope = createBuildScope();

    try {
      const readResult = () => {
        computation.begin();
        const frame = scope.enter();
        ownSourceFrame(frame, null);
        try {
          return whenSourceInputs(
            () => [form],
            () => String(readSourceValue(form).result ?? ''),
          );
        } finally {
          scope.leave(frame);
          computation.end();
        }
      };

      expect(readResult()).toBe('');

      const data = new FormData();
      data.set('name', 'Ada');
      form.submit(data);

      await Promise.resolve();
      await Promise.resolve();

      expect(form.result).toBe('Saved: Ada');
      expect(invalidated).toBeGreaterThan(0);
      expect(computation.changed()).toBe(true);
      expect(readResult()).toBe('Saved: Ada');
    } finally {
      computation.dispose();
    }
  });
});
