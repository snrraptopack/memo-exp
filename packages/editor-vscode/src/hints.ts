import * as vscode from 'vscode';
import type { ReactivityHint } from '@memoized-dom/jsx-plus/editor/hints';
import { HintAnalysis } from './hint-analysis';

/** `auwla.reactivityHints`: shows what each binding is beside its declaration. */
const SECTION = 'auwla';
const SETTING = 'reactivityHints';
/** Theme colors this extension contributes (`package.json`), so a theme or user can restyle them. */
const FOREGROUND = 'auwla.reactivityHint.foreground';
const BACKGROUND = 'auwla.reactivityHint.background';
/** Wait for typing to pause before analyzing again. */
const DELAY = 150;

/**
 * Reactivity hints for `.auwla` files: `: state`, `: derived ← count`, `: source` beside each
 * declaration, like an inferred type. The shared core (`@memoized-dom/jsx-plus/editor/hints`)
 * decides them; this only shows them.
 *
 * They are decorations, not inlay hints: VS Code draws every inlay hint in the theme's one
 * inlay-hint color, which reads like a comment, while a decoration takes this extension's own
 * colors. Hovering the declared name explains the hint. Like the CSS providers, this does not
 * depend on the TypeScript extension.
 */
export function registerReactivityHints(context: vscode.ExtensionContext, output: vscode.OutputChannel): void {
  const style = vscode.window.createTextEditorDecorationType({
    after: {
      color: new vscode.ThemeColor(FOREGROUND),
      backgroundColor: new vscode.ThemeColor(BACKGROUND),
      margin: '0 0 0 0.1em',
    },
  });
  // One analysis per document version: several editors can show one document.
  const analysis = new HintAnalysis(context.asAbsolutePath('dist/hint-worker.cjs'));
  const results = new Map<string, { version: number; hints: readonly ReactivityHint[] }>();
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  const queued = new Map<string, vscode.TextDocument>();
  let active: { document: vscode.TextDocument; version: number } | undefined;
  let disposed = false;

  function enabled(document: vscode.TextDocument): boolean {
    return vscode.workspace.getConfiguration(SECTION, document).get<boolean>(SETTING, true);
  }

  function runNext(): void {
    if (disposed || active !== undefined) return;

    for (const [key, document] of queued) {
      queued.delete(key);
      if (document.isClosed || !enabled(document) ||
        !vscode.window.visibleTextEditors.some(editor => editor.document === document)) continue;

      const { version } = document;
      active = { document, version };

      function publish(hints: readonly ReactivityHint[]): void {
        if (disposed || document.isClosed || document.version !== version) return;

        results.set(key, { version, hints });
        for (const editor of vscode.window.visibleTextEditors) {
          if (editor.document === document && enabled(document)) {
            editor.setDecorations(style, hintDecorations(document, hints));
          }
        }
      }

      // Send only the latest queued version, with a single analysis running across all editors.
      void analysis.run({ source: document.getText(), path: document.uri.path }).then(publish, (error: unknown) => {
        if (!disposed) output.appendLine(`Reactivity hints failed for ${key}: ${String(error)}`);
        publish([]);
      }).finally(() => {
        active = undefined;
        runNext();
      });
      return;
    }
  }

  function paint(editor: vscode.TextEditor): void {
    const { document } = editor;
    if (document.languageId !== 'auwla') return;

    const key = document.uri.toString();
    if (!enabled(document)) {
      queued.delete(key);
      editor.setDecorations(style, []);
      return;
    }

    const cached = results.get(key);
    if (cached?.version === document.version) {
      editor.setDecorations(style, hintDecorations(document, cached.hints));
      return;
    }

    if (pending.has(key) || (active?.document === document && active.version === document.version)) return;
    queued.set(key, document);
    runNext();
  }

  function paintAll(): void {
    for (const editor of vscode.window.visibleTextEditors) paint(editor);
  }

  function repaintLater(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    queued.delete(key);
    clearTimeout(pending.get(key));
    pending.set(key, setTimeout(() => {
      pending.delete(key);
      for (const editor of vscode.window.visibleTextEditors) {
        if (editor.document === document) paint(editor);
      }
    }, DELAY));
  }

  context.subscriptions.push(
    style,
    {
      dispose() {
        disposed = true;
        analysis.dispose();
        for (const timer of pending.values()) clearTimeout(timer);
        pending.clear();
        queued.clear();
        results.clear();
      },
    },
    vscode.window.onDidChangeVisibleTextEditors((editors) => editors.forEach(paint)),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId === 'auwla') repaintLater(event.document);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(`${SECTION}.${SETTING}`)) paintAll();
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      const key = document.uri.toString();
      clearTimeout(pending.get(key));
      pending.delete(key);
      queued.delete(key);
      results.delete(key);
    }),
  );
  paintAll();
}

/** Each hint as a decoration: `: label` after the declaration, explained when it is hovered. */
export function hintDecorations(document: vscode.TextDocument, hints: readonly ReactivityHint[]): vscode.DecorationOptions[] {
  return hints.map((hint) => {
    const start = document.positionAt(hint.start);
    const end = document.positionAt(hint.offset);
    return {
      range: new vscode.Range(start.line, start.character, end.line, end.character),
      hoverMessage: new vscode.MarkdownString(hint.tooltip),
      renderOptions: { after: { contentText: `: ${hint.label}` } },
    };
  });
}
