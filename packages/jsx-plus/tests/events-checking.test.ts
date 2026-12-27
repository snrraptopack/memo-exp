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

describe('real TypeScript 7.1 LSP checking, hover, rename, and completion for @event', () => {
  it('type-checks inline/runtime handlers, custom modifiers, component non-DOM payloads, hover, rename, and completion right after `.`', async () => {
    const file = resolve(taskBoardRoot, 'App.auwla');
    const uri = documentUri(taskBoardRoot, 'App.auwla');
    const validSource = [
      "import type { EventModifier } from '@auwla/events';",
      '',
      'const requireAuth: EventModifier = (next) => (event) => next(event);',
      '',
      'function confirmAction(prompt: string): EventModifier {',
      '  return (next) => (event) => {',
      '    if (prompt.length > 0) return next(event);',
      '  };',
      '}',
      '',
      'function SearchBox(props: { onSearch?: (query: string) => void }) {',
      '  return <input @input={props.onSearch?.($event.currentTarget.value)} />;',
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
      '      <button @click.requireAuth.confirmAction("ok").debounce(100)={clicks++}>"Confirm"</button>',
      '      <SearchBox @search.debounce(200)={(q) => { query = q; }} />',
      '      <p>"{query}:{clicks}"</p>',
      '    </section>',
      '  );',
      '}',
      '',
    ].join('\n');

    await withLanguageServer(
      taskBoardRoot,
      {
        rename: { prepareSupport: true },
        hover: {},
        completion: { completionItem: { insertReplaceSupport: true } },
      },
      async (server) => {
        await server.show(uri, validSource);
        const clean = await server.diagnostics(uri);
        expect(clean).toEqual([]);

        // Hover on bare custom modifier `requireAuth` returns its exact TypeScript type.
        const authOffset = validSource.indexOf('.requireAuth') + 2;
        const hover = await server.request<{ contents?: { value?: string } }>('textDocument/hover', {
          textDocument: { uri },
          position: positionAt(validSource, authOffset),
        });
        expect(hover?.contents?.value).toContain('requireAuth: EventModifier');

        // Rename on parameterized custom modifier `confirmAction` updates declaration + usage.
        const useOffset = validSource.indexOf('.confirmAction') + 1;
        const rename = await server.request<WorkspaceEdit>('textDocument/rename', {
          textDocument: { uri },
          position: positionAt(validSource, useOffset),
          newName: 'askUser',
        });
        const renamed = applyRename(validSource, singleFileEdits(rename, file), 'confirmAction', 'askUser');
        expect(renamed).toContain('function askUser(prompt: string)');
        expect(renamed).toContain('@click.requireAuth.askUser("ok").debounce(100)');

        // Completion RIGHT AFTER a trailing dot (`@click.|={clicks++}`) suggests in-scope custom modifiers!
        const trailingDot = validSource.replace(
          '@click.requireAuth.confirmAction("ok").debounce(100)={clicks++}',
          '@click.={clicks++}',
        );
        await server.show(uri, trailingDot);
        const dotCursor = trailingDot.indexOf('@click.=') + '@click.'.length;
        const dotCompletion = await server.request<{ items: CompletionItem[] }>('textDocument/completion', {
          textDocument: { uri },
          position: positionAt(trailingDot, dotCursor),
        });
        const dotLabels = dotCompletion.items.map((item) => item.label);
        expect(dotLabels).toContain('requireAuth');
        expect(dotLabels).toContain('confirmAction');

        // Completion after a chained trailing dot (`@click.prevent.|={clicks++}`) also works!
        const chainedDot = validSource.replace(
          '@click.requireAuth.confirmAction("ok").debounce(100)={clicks++}',
          '@click.prevent.={clicks++}',
        );
        await server.show(uri, chainedDot);
        const chainedCursor = chainedDot.indexOf('@click.prevent.=') + '@click.prevent.'.length;
        const chainedCompletion = await server.request<{ items: CompletionItem[] }>('textDocument/completion', {
          textDocument: { uri },
          position: positionAt(chainedDot, chainedCursor),
        });
        expect(chainedCompletion.items.map((item) => item.label)).toContain('requireAuth');

        // Passing a wrong argument type, reading a missing event property, and passing
        // a non-modifier value each report clean TS diagnostics at exact authored spans.
        const brokenSource = validSource
          .replace('ev.clientX', 'ev.notAProp')
          .replace('confirmAction("ok")', 'confirmAction(42)')
          .replace('@click.requireAuth', '@click.clicks');

        await server.show(uri, brokenSource);
        const errors = await server.diagnostics(uri);
        const codes = errors.map((item: Diagnostic) => Number(item.code)).sort((a, b) => a - b);
        expect(codes).toContain(2322);
        expect(codes).toContain(2339);
        expect(codes).toContain(2345);
        // No noisy RefValue wrapper error on `on<"click", "button">`.
        expect(errors.every((item: Diagnostic) => !item.message.includes('RefValue'))).toBe(true);

        const propError = errors.find((item: Diagnostic) => Number(item.code) === 2339)!;
        expect(propError.range.start).toEqual(positionAt(brokenSource, brokenSource.indexOf('notAProp')));

        const argError = errors.find((item: Diagnostic) => Number(item.code) === 2345)!;
        expect(argError.range.start).toEqual(positionAt(brokenSource, brokenSource.indexOf('42')));

        const badModError = errors.find((item: Diagnostic) => Number(item.code) === 2322)!;
        expect(badModError.range.start).toEqual(positionAt(brokenSource, brokenSource.indexOf('@click.clicks') + '@click.'.length));

        // 7. Missing required arguments on `.sel` reports authored JPX1016 (no internal TS18080).
        const missingArgSource = [
          'export function App() {',
          '  let count = 0;',
          '  return <button @click.sel={count++}>"Go"</button>;',
          '}',
        ].join('\n');
        await server.show(uri, missingArgSource);
        const missingArgErrors = await server.diagnostics(uri);
        expect(missingArgErrors.some((item: Diagnostic) => Number(item.code) === 18080)).toBe(false);
        expect(missingArgErrors.some((item: Diagnostic) => String(item.message).includes('JPX1016'))).toBe(true);
      },
    );
  }, 30000);
});

describe('shared editor @event completions and hover (@auwla/jsx-plus/editor/events)', () => {
  it('completes DOM event names after `@` and ignores strings and <style> blocks', () => {
    const tag = '<button @cl>"Go"</button>';
    const result = eventCompletionsAt(tag, tag.indexOf('@cl') + 3);
    expect(result?.kind).toBe('event');
    const labels = result!.items.map((item) => item.label);
    expect(labels).toContain('click');
    expect(labels).toContain('keydown');
    expect(result!.items[0]!.replaceRange).toEqual([tag.indexOf('cl'), tag.indexOf('cl') + 2]);

    // Inside `<style>` (`@700`, `@.loading`) or quoted strings, returns null.
    const css = '<style>.box { padding: 4px @700: 12px; }</style>';
    expect(eventCompletionsAt(css, css.indexOf('@700') + 2)).toBeNull();
    const quoted = '<button title="@click.">"Go"</button>';
    expect(eventCompletionsAt(quoted, quoted.indexOf('@click.') + 7)).toBeNull();
  });

  it('provides context-aware modifier completions with snippets and conflict/order filtering', () => {
    // Keyboard event includes keyboard keys and snippets for parameterized modifiers.
    const kb = '<input @keydown. />';
    const kbResult = eventCompletionsAt(kb, kb.indexOf('@keydown.') + '@keydown.'.length)!;
    expect(kbResult.kind).toBe('modifier');
    const kbLabels = kbResult.items.map((item) => item.label);
    expect(kbLabels).toContain('enter');
    expect(kbLabels).toContain('esc');
    expect(kbLabels).toContain('debounce');
    expect(kbLabels).not.toContain('middle');
    const debounceItem = kbResult.items.find((item) => item.label === 'debounce')!;
    expect(debounceItem.snippet).toBe(true);
    expect(debounceItem.insertText).toBe('debounce(${1:250})');

    // After `.debounce(300).`, dispatch modifiers (`.prevent`, `.stop`, `.stopImmediate`) are excluded.
    const afterTiming = '<form @submit.debounce(300). />';
    const timingResult = eventCompletionsAt(afterTiming, afterTiming.indexOf('300).') + 5)!;
    const timingLabels = timingResult.items.map((item) => item.label);
    expect(timingLabels).not.toContain('prevent');
    expect(timingLabels).not.toContain('stop');
    expect(timingLabels).toContain('if');
    expect(timingLabels).toContain('log');

    // After `.passive.`, `.prevent` is excluded.
    const passive = '<div @wheel.passive. />';
    const passiveLabels = eventCompletionsAt(passive, passive.indexOf('.passive.') + 9)!.items.map((i) => i.label);
    expect(passiveLabels).not.toContain('prevent');

    // On uppercase component tags, DOM-only `.capture`, `.passive`, `.outside` are excluded.
    const comp = '<SearchBox @search. />';
    const compLabels = eventCompletionsAt(comp, comp.indexOf('@search.') + 8)!.items.map((i) => i.label);
    expect(compLabels).not.toContain('capture');
    expect(compLabels).not.toContain('passive');
    expect(compLabels).not.toContain('outside');
    expect(compLabels).toContain('debounce');
  });

  it('shows hover docs for built-in modifiers and defers to TypeScript for custom or shadowed modifiers', () => {
    const source = [
      'export function App() {',
      '  function log(tag: string) { return (next: any) => (e: Event) => next(e); }',
      '  return <button @click.prevent.debounce(300).log("x").requireAuth={void 0}>"Go"</button>;',
      '}',
    ].join('\n');

    const preventHover = eventHoverAt(source, source.indexOf('.prevent') + 2);
    expect(preventHover?.markdown).toContain('event.preventDefault()');

    const debounceHover = eventHoverAt(source, source.indexOf('.debounce') + 2);
    expect(debounceHover?.markdown).toContain('@auwla/events');

    // Locally shadowed `log` and custom `requireAuth` return null so TS supplies hover.
    expect(eventHoverAt(source, source.indexOf('.log') + 2)).toBeNull();
    expect(eventHoverAt(source, source.indexOf('.requireAuth') + 2)).toBeNull();

    // Quoted attributes containing `>` (e.g. `title="Next ->"`) and nested tags in `{...}`
    // must not terminate tag scanning prematurely.
    const arrowTitle = '<button title="Next ->" @click.prevent={void 0}>"Next"</button>';
    const arrowComp = eventCompletionsAt(arrowTitle, arrowTitle.indexOf('.prevent') + 1);
    expect(arrowComp?.kind).toBe('modifier');
    expect(arrowComp!.items.some((item) => item.label === 'prevent')).toBe(true);
    expect(eventHoverAt(arrowTitle, arrowTitle.indexOf('.prevent') + 3)?.markdown).toContain('event.preventDefault()');

    const nestedInAttr = '<Modal footer={<button title=">" @click.deb />} />';
    const nestedComp = eventCompletionsAt(nestedInAttr, nestedInAttr.indexOf('.deb') + 4);
    expect(nestedComp?.kind).toBe('modifier');
    expect(nestedComp!.items.some((item) => item.label === 'debounce')).toBe(true);
  });
});
