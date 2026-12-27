import { describe, expect, it } from 'bun:test';
import { resolve } from 'node:path';
import { eventCompletionsAt, eventHoverAt } from '../src/editor/events';
import {
  applyRename,
  documentUri,
  singleFileEdits,
  withLanguageServer,
  type CompletionItem,
  type Diagnostic,
  type WorkspaceEdit,
} from './lsp';
import { positionAt, taskBoardRoot } from './rpc';

describe('real TypeScript 7.1 LSP checking, rename, and completion for bind', () => {
  it('checks writability, element types, literal radio unions, select multiple, rename, and incomplete bind=', async () => {
    const file = resolve(taskBoardRoot, 'App.auwla');
    const uri = documentUri(taskBoardRoot, 'App.auwla');
    const validSource = [
      'type Plan = "free" | "pro";',
      '',
      'export function BindProbe(props: { onInput?: (e: Event) => void }) {',
      '  let draft = "hello";',
      '  let bio = "";',
      '  let done = false;',
      '  let plan: Plan = "free";',
      '  let age = 25;',
      '  let vol = 50;',
      '  let country = "gh";',
      '  let tags: string[] = ["a"];',
      '  let todo = { done: false };',
      '  return (',
      '    <form>',
      '      <input bind=draft @input.debounce(200)={void draft} />',
      '      <input bind=bio onInput={props.onInput} />',
      '      <input bind=bio onInput={(ev) => { void ev.currentTarget.value; }} />',
      '      <textarea bind=bio />',
      '      <input type="checkbox" bind={todo.done} />',
      '      <input type="checkbox" bind=done />',
      '      <input type="radio" value="free" bind=plan />',
      '      <input type="radio" value="pro" bind=plan />',
      '      <input type="number" bind=age />',
      '      <input type="range" bind=vol />',
      '      <select bind=country>',
      '        <option value="gh">"GH"</option>',
      '      </select>',
      '      <select multiple bind=tags>',
      '        <option value="a">"A"</option>',
      '      </select>',
      '      <p>"{draft}:{bio}:{done}:{plan}:{age}:{vol}:{country}:{tags.length}"</p>',
      '    </form>',
      '  );',
      '}',
      '',
    ].join('\n');

    await withLanguageServer(
      taskBoardRoot,
      {
        rename: { prepareSupport: true },
        completion: { completionItem: { snippetSupport: true } },
      },
      async (server) => {
        // 1. Valid form with all 8 bind modes compiles with ZERO TS diagnostics.
        await server.show(uri, validSource);
        const validDiagnostics = await server.diagnostics(uri);
        expect(validDiagnostics).toEqual([]);

        // 2. LSP rename on `draft` renames both declaration, bind=draft, and references cleanly.
        const renamePos = positionAt(validSource, validSource.indexOf('bind=draft') + 'bind='.length + 2);
        const renameEdit = await server.request<WorkspaceEdit | null>('textDocument/rename', {
          textDocument: { uri },
          position: renamePos,
          newName: 'searchText',
        });
        expect(renameEdit).not.toBeNull();
        const renamed = applyRename(validSource, singleFileEdits(renameEdit!, file), 'draft', 'searchText');
        expect(renamed).toContain('let searchText = "hello";');
        expect(renamed).toContain('<input bind=searchText @input.debounce(200)={void searchText} />');

        // 3. Incomplete `<input bind= />` recovers in checking mode and completes in-scope variables.
        const incompleteSource = [
          'export function App() {',
          '  let queryText = "";',
          '  return <input bind= />;',
          '}',
        ].join('\n');
        await server.show(uri, incompleteSource);
        const comp = await server.request<{ items?: CompletionItem[] } | CompletionItem[] | null>('textDocument/completion', {
          textDocument: { uri },
          position: positionAt(incompleteSource, incompleteSource.indexOf('bind=') + 'bind='.length),
        });
        const compItems = Array.isArray(comp) ? comp : (comp?.items ?? []);
        expect(compItems.map((item) => item.label)).toContain('queryText');

        // 4. Const binding, readonly property, and type mismatches fail with exact TS errors on the target.
        const brokenSource = [
          'export function BrokenBind() {',
          '  const fixed = "no";',
          '  const model: { readonly label: string } = { label: "x" };',
          '  let text = "abc";',
          '  return (',
          '    <form>',
          '      <input bind=fixed />',
          '      <input bind={model.label} />',
          '      <input type="checkbox" bind=text />',
          '      <input type="number" bind=text />',
          '    </form>',
          '  );',
          '}',
        ].join('\n');
        await server.show(uri, brokenSource);
        const errors = await server.diagnostics(uri);
        const codes = errors.map((item: Diagnostic) => Number(item.code));
        // TS2588: Cannot assign to 'fixed' because it is a constant
        expect(codes).toContain(2588);
        // TS2540: Cannot assign to 'label' because it is a read-only property
        expect(codes).toContain(2540);
        // TS2322: boolean/number not assignable to string
        expect(codes).toContain(2322);
        // Zero unmapped TS18080 diagnostics!
        expect(codes).not.toContain(18080);
      },
    );
  }, 30000);
});

describe('shared editor bind completions and hover (@auwla/jsx-plus/editor/events)', () => {
  it('offers bind completion on form controls only and hides it on file inputs and non-form tags', () => {
    const input = '<input bi />';
    const inputRes = eventCompletionsAt(input, input.indexOf('bi') + 2);
    expect(inputRes?.kind).toBe('attribute');
    expect(inputRes!.items[0]!.label).toBe('bind');
    expect(inputRes!.items[0]!.insertText).toBe('bind=${1:value}');

    const checkbox = '<input type="checkbox" bi />';
    const cbRes = eventCompletionsAt(checkbox, checkbox.indexOf('bi') + 2);
    expect(cbRes!.items[0]!.detail).toContain('checked + change');

    const selectMulti = '<select multiple bi></select>';
    const smRes = eventCompletionsAt(selectMulti, selectMulti.indexOf('bi') + 2);
    expect(smRes!.items[0]!.detail).toContain('selectedOptions');

    // Hidden on `<input type="file">`, `<div>`, `<button>`, and when `bind=` already exists.
    const fileInput = '<input type="file" bi />';
    expect(eventCompletionsAt(fileInput, fileInput.indexOf('bi') + 2)).toBeNull();
    const div = '<div bi />';
    expect(eventCompletionsAt(div, div.indexOf('bi') + 2)).toBeNull();
    const alreadyBound = '<input bind=a bi />';
    expect(eventCompletionsAt(alreadyBound, alreadyBound.lastIndexOf('bi') + 2)).toBeNull();

    // Attributes appearing AFTER the cursor (e.g. `type="file"`, `type="checkbox"`, `bind=x`) are respected.
    const fileAfter = '<input bi type="file" />';
    expect(eventCompletionsAt(fileAfter, fileAfter.indexOf('bi') + 2)).toBeNull();
    const cbAfter = '<input bi type="checkbox" />';
    expect(eventCompletionsAt(cbAfter, cbAfter.indexOf('bi') + 2)!.items[0]!.detail).toContain('checked + change');
    const boundAfter = '<input bi bind=a />';
    expect(eventCompletionsAt(boundAfter, boundAfter.indexOf('bi') + 2)).toBeNull();
  });

  it('shows context-aware hover docs for bind on input, checkbox, radio, number, textarea, and select', () => {
    const num = '<input type="number" bind=age />';
    expect(eventHoverAt(num, num.indexOf('bind') + 2)?.markdown).toContain('valueAsNumber');

    const radio = '<input type="radio" value="pro" bind=plan />';
    expect(eventHoverAt(radio, radio.indexOf('bind') + 2)?.markdown).toContain('target === value');

    const ta = '<textarea bind=bio />';
    expect(eventHoverAt(ta, ta.indexOf('bind') + 2)?.markdown).toContain('<textarea>');

    // Hover inspects attributes after a quoted string containing `>`.
    const cbAfterArrow = '<input bind=x placeholder="a > b" type="checkbox" />';
    expect(eventHoverAt(cbAfterArrow, cbAfterArrow.indexOf('bind') + 2)?.markdown).toContain('checked + change');

    // Hovering over `data-bind` or `bind` on `<div>` returns null.
    const dataBind = '<input data-bind="x" />';
    expect(eventHoverAt(dataBind, dataBind.indexOf('bind') + 2)).toBeNull();
    const divBind = '<div bind=x />';
    expect(eventHoverAt(divBind, divBind.indexOf('bind') + 2)).toBeNull();
  });
});
