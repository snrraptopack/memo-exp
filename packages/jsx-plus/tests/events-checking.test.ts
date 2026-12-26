import { expect, it } from 'bun:test';
import { resolve } from 'node:path';
import { applyRename, documentUri, singleFileEdits, withLanguageServer, type Diagnostic, type WorkspaceEdit } from './lsp';
import { positionAt, taskBoardRoot } from './rpc';

/**
 * Verify real TypeScript 7.1 type-checking, contextual event/currentTarget
 * typing, custom modifier checking, rename, and exact authored error positions
 * for `@event` and modifiers through the content mapper.
 */
it('type-checks inline and runtime @event handlers, $event, and custom modifiers in real TS 7.1 LSP', async () => {
  const file = resolve(taskBoardRoot, 'App.auwla');
  const uri = documentUri(taskBoardRoot, 'App.auwla');
  const validSource = [
    "import type { EventModifier } from '@auwla/events';",
    '',
    'function confirmAction(prompt: string): EventModifier {',
    '  return (next) => (event) => {',
    '    if (prompt.length > 0) return next(event);',
    '  };',
    '}',
    '',
    'export function EventsProbe() {',
    '  let query = "";',
    '  let clicks = 0;',
    '  let input: HTMLInputElement | undefined;',
    '  return (',
    '    <section>',
    '      <input ref={input} @input={query = $event.currentTarget.value} />',
    '      <input @input.debounce(200)={(ev) => { query = ev.currentTarget.value; }} />',
    '      <button @click.prevent={(ev) => { clicks += ev.clientX; }}>"Go"</button>',
    '      <button @click.confirmAction("ok").debounce(100)={clicks++}>"Confirm"</button>',
    '      <p>"{query}:{clicks}"</p>',
    '    </section>',
    '  );',
    '}',
    '',
  ].join('\n');

  await withLanguageServer(taskBoardRoot, { rename: { prepareSupport: true } }, async (server) => {
    await server.show(uri, validSource);
    const clean = await server.diagnostics(uri);
    expect(clean).toEqual([]);

    // Renaming a custom modifier at its `@click.confirmAction` use updates both the
    // declaration and the modifier usage cleanly.
    const useOffset = validSource.indexOf('.confirmAction') + 1;
    const rename = await server.request<WorkspaceEdit>('textDocument/rename', {
      textDocument: { uri },
      position: positionAt(validSource, useOffset),
      newName: 'askUser',
    });
    const renamed = applyRename(validSource, singleFileEdits(rename, file), 'confirmAction', 'askUser');
    expect(renamed).toContain('function askUser(prompt: string)');
    expect(renamed).toContain('@click.askUser("ok").debounce(100)');

    // Passing a number to `confirmAction(prompt: string)` and reading a missing
    // property on the contextually typed event must both report at exact authored spans.
    const brokenSource = validSource
      .replace('ev.clientX', 'ev.notAProp')
      .replace('confirmAction("ok")', 'confirmAction(42)');

    await server.show(uri, brokenSource);
    const errors = await server.diagnostics(uri);
    const codes = errors.map((item: Diagnostic) => Number(item.code)).sort((a, b) => a - b);
    expect(codes).toEqual([2339, 2345]);

    const propError = errors.find((item: Diagnostic) => item.code === 2339)!;
    const expectedPropPos = positionAt(brokenSource, brokenSource.indexOf('notAProp'));
    expect(propError.range.start).toEqual(expectedPropPos);

    const argError = errors.find((item: Diagnostic) => item.code === 2345)!;
    const expectedArgPos = positionAt(brokenSource, brokenSource.indexOf('42'));
    expect(argError.range.start).toEqual(expectedArgPos);
  });
}, 30000);
