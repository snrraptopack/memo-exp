import * as vscode from 'vscode';
import { eventCompletionsAt, eventHoverAt } from '@auwla/jsx-plus/editor/events';

function rangeFromOffsets(
  document: vscode.TextDocument,
  [startOffset, endOffset]: readonly [number, number],
): vscode.Range {
  const start = document.positionAt(startOffset);
  const end = document.positionAt(endOffset);
  return new vscode.Range(start.line, start.character, end.line, end.character);
}

/**
 * Register built-in `@event` name and `.modifier` completions and hover docs.
 * Runs independently of TypeScript so built-in modifiers (`.prevent`, `.debounce`,
 * `.outside`, …) appear alongside TypeScript 7.1's completions for in-scope
 * custom modifiers (`requireAuth`, `confirmAction`, …).
 */
export function registerEvents(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider('auwla', {
      provideCompletionItems(document, position) {
        const result = eventCompletionsAt(document.getText(), document.offsetAt(position));
        if (result === null) {
          return undefined;
        }

        const items = result.items.map((item) => {
          const kind = item.kind === 'event'
            ? vscode.CompletionItemKind.Event
            : item.snippet
              ? vscode.CompletionItemKind.Method
              : vscode.CompletionItemKind.Keyword;
          const completion = new vscode.CompletionItem(item.label, kind);
          completion.detail = item.detail;
          completion.sortText = item.sortText;
          completion.documentation = new vscode.MarkdownString(item.documentation);
          completion.insertText = item.snippet
            ? new vscode.SnippetString(item.insertText)
            : item.insertText;
          completion.range = rangeFromOffsets(document, item.replaceRange);
          return completion;
        });

        return new vscode.CompletionList(items, false);
      },
    }, '@', '.'),
    vscode.languages.registerHoverProvider('auwla', {
      provideHover(document, position) {
        const result = eventHoverAt(document.getText(), document.offsetAt(position));
        if (result === null) {
          return undefined;
        }
        return new vscode.Hover(
          [new vscode.MarkdownString(result.markdown)],
          rangeFromOffsets(document, result.range),
        );
      },
    }),
  );
}
