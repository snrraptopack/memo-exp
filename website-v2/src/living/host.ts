import WorkerCompiler from './compiler.worker.ts?worker';
import type { Compilation } from './compiler.worker';
import { createEditor } from './editor';
import { drawGraph, type Output } from './graph';
import preview from './preview.html.txt?raw';
import runtime from '../../.auwla/preview-runtime.js?raw';

type Panels = { source: HTMLElement; graph: HTMLElement; output: HTMLElement };
type Update = { status: string; generated: boolean; hasCode: boolean; report: string; error: string };

export function connect(panels: Panels, initial: string, notify: (update: Update) => void) {
  let status = '';
  let generated = false;
  let code = '';
  let report = '';
  let error = '';
  let revision = 0;
  let channel: MessageChannel | undefined;
  let timer: number | undefined;
  let worker: Worker | undefined;
  const editor = createEditor(panels.source, initial, edited, run);

  function publish() {
    notify({ status, generated, hasCode: Boolean(code), report, error });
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
    code = '';
  }

  function edited() {
    if (status === 'Edited') return;
    clear();
    status = 'Edited';
    publish();
  }

  function show(generatedTab: boolean) {
    generated = generatedTab;
    if (generated) {
      editor.showCode(code);
    } else {
      editor.showSource();
    }
    publish();
  }

  function fail(message: string) {
    clearTimeout(timer);
    status = 'Error';
    error = message;
    publish();
  }

  function compiled({ data }: MessageEvent<Compilation & { id: number }>) {
    if (data.id !== revision) return;
    if (data.code === undefined) {
      const location = data.line ? 'Line ' + data.line + ', column ' + data.column + ' · ' : '';
      fail(location + data.error);
      return;
    }
    code = data.code;
    const paint = drawGraph(panels.graph, data.bindings, (start, end) => {
      show(false);
      editor.select(start, end);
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
        frame.contentWindow?.postMessage({ runtime, code }, '*', [ports.port2]);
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
    clear();
    generated = false;
    editor.showSource();
    status = 'Compiling…';
    publish();
    if (!worker) {
      worker = new WorkerCompiler();
      worker.onmessage = compiled;
      worker.onerror = () => restart('Could not load the compiler. Check your connection and run again.');
    }
    timer = window.setTimeout(() => restart('The example timed out. Reset the source or run again.'), 20000);
    worker.postMessage({ id: revision, source: editor.source() });
  }

  run();
  return {
    run,
    show,
    reset() {
      editor.reset(initial);
      run();
    },
    destroy() {
      clear();
      worker?.terminate();
      editor.destroy();
    },
  };
}
