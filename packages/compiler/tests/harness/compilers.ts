/**
 * The ways a case runs compiler (`packages/compiler/src`): with its optimizations, without
 * them, and as a page the server rendered and the browser adopted. Each writes its output to its
 * own folder, `tests/out/<case>/<output>/`. The old compiler's way went with it (2026-11-17).
 */
import { compileModules as compileModulesNext } from '../../src';
import { createApplicationRuntime, registeredIds, resetScheduler, setActiveApplicationRuntime, setScheduler, unregisterSubtree } from '@auwla/runtime/testing';
import { adoptRoot } from '@auwla/runtime/hydrate-program';
import { renderToString } from '@auwla/server';
import { createDataRuntime, setActiveDataRuntime } from '@auwla/data';
import { installedResolver } from './installed';
import { fetchForCase } from './requests';
import { asServer, asServerAsync } from './case';

export interface CompiledApp {
  /** Remove the app and everything the runtime registered for it. */
  unmount(): void;
}

export interface Compiler {
  name: string;
  /** The folder under `tests/out/<case>/` that holds this compiler's output. */
  output: string;
  prepare(): () => void;
  /** Compile `App.tsx`. Returns the output files by name. */
  compile(source: string, modules?: Record<string, string>): Record<string, string>;
  /**
   * Mount the compiled `App` into `container`; `served` is a second copy a server renders from,
   * for a request to `url`.
   */
  mount(module: Record<string, unknown>, container: HTMLElement, served?: Record<string, unknown>, url?: string): CompiledApp;
  /** Whether `mount` takes a server render, which needs its own copy of the modules. */
  readonly serves?: boolean;
  /**
   * The server's own build of `App.tsx`, as an application compiles its server
   * (`routedEnvironment: 'server'`): every import static, since a server renders any route at once.
   */
  compileServer?(source: string, modules?: Record<string, string>): Record<string, string>;
}

/**
 * Updates run synchronously, so the DOM is current as soon as a step settles. `SCHEDULER=deferred`
 * runs them in a microtask instead, as a browser's default scheduler does; each step's settle waits
 * for them. That mode found a parent's props reaching a row component a commit late.
 */
function useCaseScheduler(): void {
  setScheduler(process.env.SCHEDULER === 'deferred' ? (run) => queueMicrotask(run) : (run) => run());
}

/** `DATA_DELIVERY=client` runs the cases as a client-only build compiles them. */
const delivery = process.env.DATA_DELIVERY === 'client' ? { dataDelivery: 'client' as const } : {};

/** Only the app's entry is used from outside, as in a real build. `ENTRIES=all` assumes every export is. */
const entries = process.env.ENTRIES === 'all' ? {} : { entries: ['./App.tsx'] };

/**
 * Compile a case with compiler, seeing into any package the case installs. By default the
 * browser's build: its first route is prepared before it mounts (`$routed`), and a component
 * imported only for its routes loads with them.
 */
function compileNext(
  source: string,
  modules: Record<string, string> | undefined,
  optimize: boolean,
  routedEnvironment: 'client' | 'server' = 'client',
): Record<string, string> {
  const files = { ...modules, './App.tsx': source };

  return compileModulesNext(files, {
    runtimePath: '@auwla/runtime/testing',
    routedEnvironment,
    resolveImport: installedResolver(Object.keys(files)),
    ...(optimize ? {} : { optimize: false }),
    ...delivery,
    ...entries,
  });
}

const nextCompiler: Compiler = {
  name: 'packages/compiler',
  output: 'next',

  prepare() {
    const runtime = createDataRuntime({ fetch: fetchForCase });
    const previous = setActiveDataRuntime(runtime);
    return () => {
      runtime.clear();
      setActiveDataRuntime(previous);
    };
  },

  compile(source, modules) {
    return compileNext(source, modules, true);
  },

  mount(module, container) {
    const App = module.App as (id: string, parent: null) => Node;
    useCaseScheduler();
    container.append(App('App', null));
    return {
      unmount() {
        clearCompiledApps();
        container.replaceChildren();
      },
    };
  },
};

const generalCompiler: Compiler = {
  ...nextCompiler,
  name: 'packages/compiler (optimizations disabled)',
  output: 'next-general',

  compile(source, modules) {
    return compileNext(source, modules, false);
  },
};

/**
 * HTML's tree with each start tag reduced to its name: what a parser rearranges (a `<tbody>` it
 * adds, a `<p>` it closes) shows, and how it writes attributes back (`disabled=""`) does not.
 */
function treeOf(html: string): string {
  return html.replace(/<([a-zA-Z][\w:-]*)(?:[^>"']|"[^"]*"|'[^']*')*>/g, '<$1>');
}

/** A fetch for the server's side, which never answers: the browser's requests are the case's. */
const neverAnswers = (() => new Promise(() => {})) as unknown as typeof fetch;

/**
 * Loads the server's copy of the modules as a server would: module effects do not run, and module
 * sources and `defer` belong to a data runtime no step reaches.
 */
export async function importAsServer<T>(load: () => Promise<T>): Promise<T> {
  const application = createApplicationRuntime('delivered-server', { effects: 'disabled', refs: 'disabled' });
  const data = createDataRuntime({ fetch: neverAnswers });
  // A module's top level runs when the import settles, outside any synchronous scope, so the
  // active runtimes are swapped around it. Cases run one at a time.
  const previousApplication = setActiveApplicationRuntime(application);
  const previousData = setActiveDataRuntime(data);
  try {
    return await asServerAsync(load);
  } finally {
    setActiveApplicationRuntime(previousApplication);
    setActiveDataRuntime(previousData);
  }
}

/**
 * The page as delivered (`wiki/compiler/delivery.md`, "How it is tested"): the server's HTML first,
 * then the client render adopting its nodes. A program the server cannot run is mounted fresh, as
 * a browser would show it.
 */
const deliveredCompiler: Compiler = {
  ...nextCompiler,
  name: 'packages/compiler (adopting server HTML)',
  output: 'next-delivered',
  serves: true,

  compileServer(source, modules) {
    return compileNext(source, modules, true, 'server');
  },

  mount(module, container, served, url) {
    const App = module.App as (id: string, parent: null) => Node;
    useCaseScheduler();
    let html: string | null = null;
    try {
      // Requests a server makes are its own, and never answered here.
      const request = url === undefined ? {} : { url: new URL(url, window.location.origin).href };
      html = asServer(() => renderToString(served!.App as never, { markers: true, text: process.env.DELIVERED !== 'views', fetch: neverAnswers, ...request }));
    } catch {
      html = null;
    }
    if (html === null) {
      container.append(App('App', null));
    } else {
      container.innerHTML = html;
      // The browser takes every node the server made (`wiki/compiler/server-html.md`): a mismatch means
      // the two programs disagree, though the page still ends right. Two pages cannot fit, and
      // rebuilding there is right: one whose tree HTML cannot hold (a `<p>` a component put in a
      // `<p>`), which the parser rearranges, so it writes back other HTML; and one with an SVG
      // `foreignObject`, whose HTML happy-dom parses as SVG where a browser's parser does not.
      const holds = treeOf(container.innerHTML) === treeOf(html) && !html.includes('<foreignObject');      const mismatches: string[] = [];
      adoptRoot(container.firstChild!, container.lastChild!, () => container.append(App('App', null)), (error) => {
        mismatches.push(error.message);
      });
      if (mismatches.length > 0 && holds) {
        throw new Error(`the browser did not take the server's nodes:\n${mismatches.join('\n')}\n${html}`);
      }
    }
    return {
      unmount() {
        clearCompiledApps();
        container.replaceChildren();
      },
    };
  },
};

/**
 * Every next comparison also exercises the independently emitted general path, and the page as
 * delivered (`DELIVERED=0` leaves that out, `DELIVERED=views` adopts the HTML of a page that streams).
 */
export function comparisonCompilers(): readonly Compiler[] {
  return process.env.DELIVERED === '0' ? [nextCompiler, generalCompiler] : [nextCompiler, generalCompiler, deliveredCompiler];
}

/** Also used after a failed mount, which cannot return its unmount callback. */
export function clearCompiledApps(): void {
  for (const id of registeredIds()) unregisterSubtree(id);
  resetScheduler();
}

/** compiler with its optimizations, the way every case runs first. */
export function selectedCompiler(): Compiler {
  return nextCompiler;
}
