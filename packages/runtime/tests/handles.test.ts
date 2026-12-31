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
import { createApplicationRuntime, getActiveApplicationRuntime, registerEntity, unregisterSubtree } from '../src/kernel';
import { HANDLE, isHandle, markHandle } from '../src/handles';
import { mutatedSince, mutationTarget, mutationTime, observeMutation, watchMutationRoots } from '../src/mutation';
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

it("looks at none of the app's data for a store in an element's style or its data- attributes", () => {
  // Each row of a list set `element.style.touchAction` in its ref. The style had to be looked for in all that is shown,
  // so each new row walked the data of every row there was (2026-12-30).
  const element = document.createElement('div');
  // The test's document has the class, and a browser has it on the global object.
  const page = globalThis as { DOMStringMap?: unknown };
  page.DOMStringMap ??= Object.getPrototypeOf(element.dataset).constructor;
  expect([element.style, element.dataset].map(isHandle)).toEqual([true, true]);

  const row = { name: 'a' };
  let looked = 0;
  let shown = 0;
  let told = 0;
  const entity = { id: 'row-with-a-style', parent: null, render() {} };
  registerEntity(entity);
  watchMutationRoots(entity, [{ read: () => { looked++; return row; }, notify: () => { shown++; } }]);
  mutationTarget(element.style, 'touchAction', () => { told++; }).value = 'pan-y';
  mutationTarget(element.dataset, 'place', () => { told++; }).value = '3';
  expect([element.style.touchAction, element.getAttribute('data-place')]).toEqual(['pan-y', '3']);
  // What the program wrote it through is told, as for each handle.
  expect({ looked, shown, told }).toEqual({ looked: 0, shown: 0, told: 2 });

  mutationTarget(row, 'name', () => {}).value = 'b';
  expect(shown).toBe(1);
  unregisterSubtree(entity.id);
});

it('has a class of the program, a function and a list for data', () => {
  class Row {}
  expect([new Row(), () => {}, [document], Object.create(null), new Map()].map(isHandle)).toEqual([false, false, false, false, false]);
  expect(isHandle(new (class { get [HANDLE]() { return true; } })())).toBe(true);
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

it('has an element unedited while what draws on it moves', () => {
  // A native page's canvas keeps its listeners and its context in fields, a browser's shows none. The camera that turns at
  // each picture was found through them, so the effect that opened the view on that canvas opened it at each picture.
  class NativeCanvas {
    readonly nodeType = 1;
    readonly nodeName = 'CANVAS';
    readonly listeners = new Map<string, object>();
    width = 300;
    addEventListener(name: string, listener: object): void {
      this.listeners.set(name, listener);
    }
  }
  const camera = { x: 0 };
  const canvas = new NativeCanvas();
  canvas.addEventListener('pointerdown', { moves: camera });
  const view = { canvas, list: [markHandle({ camera })] };

  const opened = mutationTime();
  mutationTarget(camera, 'x', () => {}).value = 1;
  expect([mutatedSince(camera, opened), mutatedSince(canvas, opened), mutatedSince(view, opened)]).toEqual([true, false, false]);
  // A store in the canvas itself is an edit of it still.
  mutationTarget(canvas, 'width', () => {}).value = 600;
  expect([mutatedSince(canvas, opened), mutatedSince(view, opened)]).toEqual([true, true]);
});

it('hands the devtools the runtime\'s site notes as handles', async () => {
  // In a program with foreign code each note came back from the runtime as something foreign code
  // could change, and every boundary compared thousands of them (2026-12-06).
  const { noteSite, notesOf } = await import('../src/site-notes');
  const { sitesUnder } = await import('../src/hot');
  const root = document.createElement('div');
  const text = document.createTextNode('');
  root.append(text);
  noteSite(text, 'text', 'textContent', 'count', ['count', ['double', 'derived', 'count']]);
  const [note] = notesOf(text);
  expect(isHandle(note!)).toBe(true);
  expect(isHandle(note!.reads as object)).toBe(true);
  expect(isHandle(note!.reads[1]!)).toBe(true);
  expect(isHandle(sitesUnder(root))).toBe(true);
});
