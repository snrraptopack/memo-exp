/**
 * Regression test: a standalone `$forms()` source must remain reactive in
 * `whenSourceInputs` + `readSourceValue` even when no `$fetch()` or `DataRuntime`
 * has ever been created in the process (`sourceOrigins.external === false`).
 */
import { describe, expect, it } from 'bun:test';
import { createBuildScope, createComputation } from '@auwla/runtime';
import { createApplicationRuntime, runWithApplicationRuntime } from '@auwla/runtime/testing';
import { createRequestScopedDataRuntime, runWithDataRuntime } from '../src/active-runtime';
import { createServerDataRuntime } from '../src/client';
import { $forms, subscribeFormSource, type FormSource } from '../src/forms';
import { sourceOrigins } from '../src/global-controllers';
import { SnapshotNotifier } from '../src/notifications';
import { readSourceValue, whenSourceInputs } from '../src/source-readiness';
import { ownSourceFrame } from '../src/source-scope';

/** What a component of a server's page does: `read` in its setup, while the page is written as text. */
function onServerPage(read: () => void): void {
  const page = createApplicationRuntime('form-page', {
    mode: 'server-string', document: {} as never, effects: 'disabled', refs: 'disabled',
  });
  const data = createRequestScopedDataRuntime(() => createServerDataRuntime({ baseURL: null }));

  page.state.text = { opened: 0, clock: 0, waitReceiver: null } as never;
  runWithApplicationRuntime(page, () => runWithDataRuntime(data, () => {
    const scope = createBuildScope();
    const frame = scope.enter();
    const setup = createComputation();

    ownSourceFrame(frame, null);
    setup.begin();
    try {
      read();
    } finally {
      setup.end();
      scope.leave(frame);
    }
  }));
  page.dispose();
  data.clear();
}

/** How many readers `form` tells of its changes. */
function readers(form: FormSource<unknown>): number {
  let count = -1;
  const { subscribe } = SnapshotNotifier.prototype;

  SnapshotNotifier.prototype.subscribe = function (this: SnapshotNotifier<unknown>, listener) {
    count = this.listeners.size;
    return subscribe.call(this, listener);
  };
  try {
    subscribeFormSource(form, () => {})();
  } finally {
    SnapshotNotifier.prototype.subscribe = subscribe;
  }
  return count;
}

describe('a form on a server', () => {
  const save = (data: FormData) => String(data.get('name') ?? '');

  it('that a page made is that page\'s own, and the server can still tell that no other has a source', () => {
    onServerPage(() => {
      expect(readSourceValue($forms(save)).pending).toBe(false);
    });

    expect(sourceOrigins.external).toBe(false);
  });

  it('that a module made is let go of by each page that read it', () => {
    const form = $forms(save);

    for (let page = 0; page < 3; page++) onServerPage(() => { readSourceValue(form); });

    expect(sourceOrigins.external).toBe(true);
    expect(readers(form)).toBe(0);
  });
});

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
