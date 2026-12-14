import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching, syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { tags } from '@lezer/highlight';

const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.operator], color: 'var(--accent)' },
  { tag: [tags.number, tags.bool, tags.attributeName], color: 'var(--lc-blue)' },
  { tag: [tags.string, tags.tagName], color: 'var(--lc-green)' },
  { tag: tags.function(tags.variableName), color: 'var(--lc-purple)' },
  { tag: tags.comment, color: 'var(--muted)', fontStyle: 'italic' },
]);

export function createEditor(parent: HTMLElement, source: string, edit: () => void, run: () => void) {
  function state(text: string, readonly: boolean) {
    return EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        EditorView.lineWrapping,
        highlightActiveLine(),
        bracketMatching(),
        javascript({ jsx: true, typescript: true }),
        syntaxHighlighting(colors),
        EditorState.readOnly.of(readonly),
        EditorView.contentAttributes.of({
          'aria-label': readonly ? 'Compiled JavaScript' : 'App.tsx source',
          'aria-readonly': String(readonly),
          spellcheck: 'false',
        }),
        history(),
        keymap.of([
          { key: 'Mod-Enter', run: () => { run(); return true; } },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of(update => {
          if (update.docChanged) {
            edit();
          }
        }),
      ],
    });
  }

  let authored = state(source, false);
  let generated = false;
  const view = new EditorView({ state: authored, parent });

  function showSource() {
    if (generated) {
      generated = false;
      view.setState(authored);
    }
  }

  return {
    source: () => (generated ? authored : view.state).doc.toString(),
    showSource,
    showCode(code: string) {
      if (!generated) {
        authored = view.state;
      }
      generated = true;
      view.setState(state(code, true));
    },
    reset(text: string) {
      generated = false;
      authored = state(text, false);
      view.setState(authored);
    },
    select(start: number, end: number) {
      showSource();
      view.dispatch({ selection: { anchor: start, head: end }, scrollIntoView: true });
      view.focus();
    },
    destroy: () => view.destroy(),
  };
}
