import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext } from '@codemirror/autocomplete';
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import type { Lesson } from './examples';
import type { NewFile } from './project';

const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.operator], color: 'var(--accent)' },
  { tag: [tags.number, tags.bool, tags.attributeName], color: 'var(--lc-blue)' },
  { tag: [tags.string, tags.tagName], color: 'var(--lc-green)' },
  { tag: tags.function(tags.variableName), color: 'var(--lc-purple)' },
  { tag: tags.comment, color: 'var(--muted)', fontStyle: 'italic' },
]);

export function createEditor(parent: HTMLElement, lesson: Lesson, edit: () => void, run: () => void) {
  function imports(path: string, context: CompletionContext) {
    const match = context.matchBefore(/(?:from|import)\s+['"][.\w/-]*$/);
    if (!match) return null;
    const options = [];
    for (const other of project.docs.keys()) {
      if (other === path) continue;
      const from = path.split('/').slice(1, -1);
      const to = other.split('/').slice(1);
      while (from.length && from[0] === to[0]) {
        from.shift();
        to.shift();
      }
      options.push({ label: (from.length ? '../'.repeat(from.length) : './') + to.join('/'), type: 'text' });
    }
    return { from: match.from + match.text.search(/['"]/) + 1, options };
  }

  function state(path: string, text: string, readonly = false) {
    return EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        foldGutter(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        indentOnInput(),
        bracketMatching(),
        javascript({ jsx: !readonly && !/\.[jt]s$/.test(path), typescript: !readonly }),
        readonly ? [] : [
          closeBrackets(),
          autocompletion(),
          EditorState.languageData.of(() => [{ autocomplete: (context: CompletionContext) => imports(path, context) }]),
        ],
        syntaxHighlighting(colors),
        EditorState.readOnly.of(readonly),
        EditorView.contentAttributes.of({
          'aria-label': path.slice(2) + (readonly ? ' generated JavaScript' : ' source'),
          'aria-readonly': String(readonly),
          spellcheck: 'false',
        }),
        history(),
        keymap.of([
          { key: 'Mod-Enter', run: () => { run(); return true; } },
          ...closeBracketsKeymap,
          ...completionKeymap,
          ...searchKeymap,
          ...foldKeymap,
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of(update => {
          if (readonly) return;
          project.docs.set(path, update.state);
          if (update.docChanged) {
            project.dirty = true;
            edit();
          }
        }),
      ],
    });
  }

  function starter(example: Lesson) {
    const docs = new Map([[example.entry, state(example.entry, example.source)]]);
    for (const [path, source] of Object.entries(example.files ?? {})) {
      docs.set(path, state(path, source));
    }
    return { docs, active: example.entry, entry: example.entry, template: example.source,
      linked: new Map<string, string>(), dirty: false };
  }

  const drafts = new Map<string, ReturnType<typeof starter>>();
  let project = starter(lesson);
  const view = new EditorView({ state: project.docs.get(project.active), parent });

  function open(path: string, generated?: string) {
    project.active = path;
    const next = generated === undefined ? project.docs.get(path)! : state(path, generated, true);
    if (view.state !== next) view.setState(next);
  }

  // Only edit markup we generated. One undo restores the previous App.
  function updateStarter() {
    const entry = project.docs.get(project.entry)!;
    let imports = '';
    let children = '';
    for (const [path, tag] of project.linked) {
      imports += `import { ${tag} } from "${path}";\n`;
      children += `      <${tag} />\n`;
    }
    const at = lesson.source.lastIndexOf('    </section>');
    project.template = imports + lesson.source.slice(0, at) + children + lesson.source.slice(at);
    const changes = { from: 0, to: entry.doc.length, insert: project.template };
    project.docs.set(project.entry, entry.update({ changes, selection: { anchor: 0 } }).state);
  }

  return {
    active: () => project.active,
    paths: () => Array.from(project.docs.keys()),
    files: () => Object.fromEntries(Array.from(project.docs, ([path, doc]) => [path, doc.doc.toString()])),
    open,
    add({ path, source, component }: NewFile) {
      project.dirty = true;
      const entry = project.docs.get(project.entry)!;
      if (component) {
        if (entry.doc.toString() === project.template && !project.template.includes('import { ' + component + ' }')
          && project.template.includes('    </section>')) {
          project.linked.set(path, component);
          updateStarter();
        } else {
          source = `// In ${project.entry.slice(2)} use <${component} /> with\n// import { ${component} } from "${path}";\n\n` + source;
        }
      }
      project.docs.set(path, state(path, source));
      open(path);
    },
    remove(path: string) {
      if (path === project.entry) return;
      project.dirty = true;
      const entry = project.docs.get(project.entry)!;
      if (project.linked.delete(path) && entry.doc.toString() === project.template) {
        updateStarter();
      }
      project.docs.delete(path);
      open(project.entry);
    },
    reset() {
      project = starter(lesson);
      open(project.entry);
    },
    switchLesson(next: Lesson) {
      drafts.set(lesson.name, project);
      lesson = next;
      const saved = drafts.get(next.name);
      drafts.delete(next.name);
      project = saved ?? starter(next);
      open(project.active);
      return project.dirty;
    },
    select(start: number, end: number) {
      view.dispatch({ selection: { anchor: start, head: end }, scrollIntoView: true });
      view.focus();
    },
    locate(line: number, column: number) {
      const doc = view.state.doc;
      const row = doc.line(Math.max(1, Math.min(line, doc.lines)));
      const anchor = Math.min(row.to, row.from + Math.max(0, column - 1));
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    },
    destroy: () => view.destroy(),
  };
}
