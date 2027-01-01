/**
 * Auwla Devtools (`wiki/devtools.md`): an Auwla application of its own, over the page, in development.
 *
 * `startDevtools` puts a host element on the page and renders the devtools into its shadow root with
 * their styles. Their runtime is a copy of their own (`scripts/bundle.ts`), so they take no part in the
 * page's updates, and the page's styles never reach them.
 */
import { createApplicationRuntime, mount, runWithApplicationRuntime } from '@auwla/runtime';
import {
  componentAt, inspectComponent, makerOf, mountedComponents, onCommit, onRender, onWrite, sitesOn, sitesUnder, sitesWithin, statesOf,
} from '@auwla/runtime/hot';
import { Devtools } from './Devtools';
import { settings, type Inspector } from './settings';
import { styles } from './theme';

export type { Inspector } from './settings';

export interface DevtoolsOptions {
  /** The page's document. Default: the global one. */
  readonly document?: Document;
  /** Default: the runtime's development records (`@auwla/runtime/hot`). */
  readonly inspector?: Inspector;
}

export interface StartedDevtools {
  /** Remove the devtools from the page. */
  dispose(): void;
}

const started = new WeakMap<Document, StartedDevtools>();

/** Start the devtools on the page: the corner button shows, and they wait to be turned on. */
export function startDevtools(options: DevtoolsOptions = {}): StartedDevtools {
  const document = options.document ?? globalThis.document;
  const existing = started.get(document);
  if (existing !== undefined) {
    return existing;
  }

  const host = document.createElement('auwla-devtools');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = styles;
  const container = document.createElement('div');
  shadow.append(style, container);
  document.documentElement.append(host);

  settings.document = document;
  settings.host = host;
  settings.inspector = options.inspector
    ?? { componentAt, inspectComponent, makerOf, mountedComponents, onCommit, onRender, onWrite, sitesOn, sitesUnder, sitesWithin, statesOf };
  // What is typed in the devtools, such as a note for the report, is not the page's: its shortcuts do not hear it.
  for (const type of ['keydown', 'keypress', 'keyup', 'input', 'beforeinput', 'paste']) {
    shadow.addEventListener(type, (event) => event.stopPropagation());
  }

  const runtime = createApplicationRuntime(undefined, { document });
  const application = runWithApplicationRuntime(runtime, () => mount(container, Devtools));
  const devtools = {
    dispose() {
      if (started.get(document) !== devtools) {
        return;
      }

      started.delete(document);
      runWithApplicationRuntime(runtime, () => application.unmount());
      runtime.dispose();
      host.remove();
    },
  };
  started.set(document, devtools);
  return devtools;
}
