import WorkerCompiler from './compiler.worker.ts?worker';
import type { Compilation } from './compiler.worker';
import { createEditor } from './editor';
import type { Lesson } from './examples';
import { newFile } from './project';
import { enableResize } from './resize';
import { drawGraph, type Output } from './graph';
import preview from './preview.html.txt?raw';
import runtime from '../../.auwla/preview-runtime.js?raw';

type Panels = {
  source: HTMLElement;
  graph: HTMLElement;
  output: HTMLElement;
  workspace: HTMLElement;
  revealSource: () => void;
  revealResults: () => void;
};
type Update = {
  status: string; generated: boolean; hasCode: boolean; report: string; error: string;
  paths: string[]; active: string;
};

export function connect(panels: Panels, initial: Lesson, notify: (update: Update) => void) {
  let status = '';
  let generated = false;
  let code: Record<string, string> | undefined;
  let report = '';
  let error = '';
  let revision = 0;
  let channel: MessageChannel | undefined;
  let timer: number | undefined;
  let worker: Worker | undefined;
  const editor = createEditor(panels.source, initial, edited, run);
  const removeResize = enableResize(panels.workspace);

  function publish() {
    notify({ status, generated, hasCode: Boolean(code), report, error,
      paths: editor.paths(), active: editor.active() });
  }

  function clear() {
    revision++;
    clearTimeout(timer);
    channel?.port1.close();
    channel?.port2.close();
    panels.output.replaceChildren();
    panels.graph.replaceChildren();
    report = '';
    error = '';
    code = undefined;
  }

  function edited(force = false) {
    if (!force && status === 'Edited') return;
    clear();
    generated = false;
    status = 'Edited';
    publish();
  }

  function show(generatedTab: boolean, path = editor.active()) {
    generated = generatedTab && Boolean(code);
    editor.open(path, generated ? code?.[path] : undefined);
    publish();
  }

  function fail(message: string) {
    panels.revealSource();
    clearTimeout(timer);
    status = 'Error';
    error = message;
    publish();
  }

  function compiled({ data }: MessageEvent<Compilation & { id: number }>) {
    if (data.id !== revision) return;
    if (data.code === undefined) {
      const location = data.line ? 'Line ' + data.line + ', column ' + data.column + ' · ' : '';
      if (data.path && editor.paths().includes(data.path)) {
        editor.open(data.path);
        // Set the cursor before announcing the error. A deferred selection
        // could overwrite the user's next selection or edit.
        if (data.line) editor.locate(data.line, data.column ?? 1);
      }
      fail((data.path ? data.path.slice(2) + ' · ' : '') + location + data.error);
      return;
    }
    code = data.code;
    const paint = drawGraph(panels.graph, data.bindings, (path, start, end) => {
      panels.revealSource();
      show(false, path);
      // Source may be hidden while a graph fills the window. Wait until
      // Auwla has restored the editor before CodeMirror measures and focuses.
      requestAnimationFrame(() => {
        if (data.id === revision && path === editor.active() && !generated) editor.select(start, end);
      });
    });
    const frame = document.createElement('iframe');
    frame.title = 'Running Auwla example';
    frame.sandbox.add('allow-scripts');
    const ports = new MessageChannel();
    channel = ports;
    ports.port1.onmessage = event => {
      if (data.id !== revision) return;
      clearTimeout(timer);
      if (event.data.error) {
        fail(event.data.error);
        return;
      }
      const values: Output[] = event.data.values;
      paint(values);
      const changed = values.filter(value => value.changed).length;
      report = changed ? changed + (changed === 1 ? ' output updated' : ' outputs updated') : '';
      status = 'Ready';
      publish();
    };
    frame.addEventListener('load', () => {
      if (data.id === revision) {
        frame.contentWindow?.postMessage({
          runtime, modules: data.modules, css: data.css, entry: initial.entry,
        }, '*', [ports.port2]);
      }
    }, { once: true });
    frame.srcdoc = preview;
    panels.output.replaceChildren(frame);
    publish();
  }

  function restart(message: string) {
    worker?.terminate();
    worker = undefined;
    clear();
    fail(message);
  }

  function run() {
    panels.revealResults();
    compile();
  }

  function compile() {
    clear();
    generated = false;
    editor.open(editor.active());
    status = 'Compiling…';
    publish();
    if (!worker) {
      worker = new WorkerCompiler();
      worker.onmessage = compiled;
      worker.onerror = () => restart('Could not load the compiler. Check your connection and run again.');
    }
    timer = window.setTimeout(() => restart('The example timed out. Reset the source or run again.'), 20000);
    worker.postMessage({ id: revision, files: editor.files() });
  }

  function reset() {
    panels.revealSource();
    editor.reset();
    compile();
  }

  compile();
  return {
    run,
    show,
    reset,
    create(name: string, component: boolean) {
      const file = newFile(name, component, editor.paths());
      if (typeof file === 'string') return file;
      editor.add(file);
      edited(true);
      return '';
    },
    remove(path: string) {
      editor.remove(path);
      edited(true);
    },
    selectLesson(lesson: Lesson) {
      if (lesson.name === initial.name) return;
      initial = lesson;
      panels.revealSource();
      // Restoring a draft must never implicitly execute edited code.
      if (editor.switchLesson(lesson)) edited(true);
      else compile();
    },
    destroy() {
      clear();
      removeResize();
      worker?.terminate();
      editor.destroy();
    },
  };
}
