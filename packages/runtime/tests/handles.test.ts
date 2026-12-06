/**
 * Handles (`src/handles.ts`): a DOM object or an application runtime held in the app's data is
 * not looked inside by a mutation walk. The devtools' first `$effect` called
 * `settings.document.addEventListener(...)` and `settings.inspector.onCommit(...)`, where
 * `settings` held the document and a runtime: each call looked like an edit of `settings` (a
 * runtime's weak maps never compare equal, a DOM shim's listener lists grew), so the effect, which
 * read `settings`, ran again forever (2026-12-06).
 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { createApplicationRuntime, getActiveApplicationRuntime } from '../src/kernel';
import { isHandle, markHandle } from '../src/handles';
import { observeMutation } from '../src/mutation';

let registered = false;
beforeAll(() => {
  if (!GlobalRegistrator.isRegistered) {
    GlobalRegistrator.register({ url: 'http://localhost:3000' });
    registered = true;
  }
});
afterAll(async () => {
  if (registered) await GlobalRegistrator.unregister();
});

it('treats DOM objects and runtimes as handles, and plain data as data', () => {
  expect(isHandle(document)).toBe(true);
  expect(isHandle(document.createElement('div'))).toBe(true);
  expect(isHandle(window)).toBe(true);
  expect(isHandle(createApplicationRuntime())).toBe(true);
  expect(isHandle(markHandle({}))).toBe(true);
  expect(isHandle({ nodeType: 1, nodeName: 'DIV' })).toBe(false);
  expect(isHandle({ list: [] })).toBe(false);
});

it('keeps the ambient browser runtime out of a mutation walk', () => {
  const runtime = getActiveApplicationRuntime();
  let notified = 0;
  const observation = observeMutation([() => runtime], [() => { notified++; }]);

  runtime.state.extensions.set('handle-test', new Set());
  try {
    observation.finish(undefined);
    expect(notified).toBe(0);
  } finally {
    runtime.state.extensions.delete('handle-test');
  }
});

it('reports no edit when a call on an object holding a document and a runtime changes neither', () => {
  const settings = { document, application: createApplicationRuntime(), inspector: { name: 'inspector' } };
  let notified = 0;
  const listener = () => {};
  observeMutation([() => settings], [() => { notified++; }]).finish(settings.document.addEventListener('keydown', listener));
  document.removeEventListener('keydown', listener);
  expect(notified).toBe(0);
});

it('still reports an edit of the data next to them', () => {
  const settings = { document, application: createApplicationRuntime(), names: ['a'] };
  let notified = 0;
  observeMutation([() => settings], [() => { notified++; }]).finish(settings.names.push('b'));
  expect(notified).toBe(1);
});
