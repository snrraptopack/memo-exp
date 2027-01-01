import type { SourceLanguage } from './core/parse/languages';

/**
 * Options of `compileModules`. One read-only object, passed to every stage that
 * needs it (`wiki/compiler/README.md`, rule 2).
 *
 * The old compiler's options arrived with the phase that needed each one
 * (`wiki/compiler/README.md`). Unknown options are ignored.
 */
export interface CompileModulesOptions {
  /**
   * Disable optional plan fast paths to retain the general implementation: `false` for all of them,
   * or `{ skip: ['route-regions'] }` for the named passes (`optimize/index.ts`), which a benchmark
   * uses to time one pass against the same output without it.
   */
  readonly optimize?: boolean | { readonly skip: readonly string[] };
  /** The runtime module the emitted code imports. Default `@auwla/runtime`. */
  readonly runtimePath?: string;
  /**
   * `client`: this build never receives data from a server, so it can leave out
   * restoring it. Default `universal`. Vite passes this (`packages/vite/src/graph/collector.ts`).
   */
  readonly dataDelivery?: 'universal' | 'client';
  /**
   * Where `$routed` preparations of this build run (`wiki/compiler/routes.md`, "Preparations").
   * `client` drops the bodies of server-backed ones and their `#server/` imports, and waits for
   * the first route's preparations before the app mounts; `server` keeps every body. Default:
   * both bodies kept, and no initial wait. Vite passes it (`packages/vite/src/graph/collector.ts`).
   */
  readonly routedEnvironment?: 'client' | 'server';
  /**
   * In a server build: every page is sent once it is complete, so each component is compiled to the
   * program that writes such a page and to no other (`core/emit/whole-pages.ts`). A page that streams,
   * and `renderToString`, then fail. `detect` asks the server code in this graph
   * (`server/whole-pages.ts`), which an application's build passes. Default false: both programs.
   */
  readonly wholePages?: boolean | 'detect';
  /**
   * The path prefix the application is served below (`/app` or `/app/`), as Vite's `base`. Route
   * links are written with it in front, and the route table mounts the router there
   * (`wiki/compiler/routes.md`, "Base path"). Default `/`: nothing is added.
   */
  readonly base?: string;
  /**
   * Server-only code, as folders (`./server`) and modules (`./server.ts`): what the application
   * declares and generates for its server (`server/application.ts`). It runs once per request or
   * once at start, never inside a render: the browser reaches it only over HTTP or through a
   * server-backed `$routed`. So it is compiled as plain code (`wiki/compiler/server.md`, "Backend
   * code"): its module bindings get no readers or versions, its edits are not observed, and its
   * modules get no source readiness unless they use the data intrinsics or hold markup. Default:
   * none.
   */
  readonly serverOnly?: readonly string[];
  /**
   * The modules whose exports code outside this graph can use, such as the app's entry.
   * Everything else is called only from modules in the graph, so the compiler can follow
   * what those calls pass (`wiki/compiler/sources.md`). Default: every module.
   */
  readonly entries?: readonly string[];
  /**
   * Maps an import specifier to the path of one of the compiled modules, when the
   * default rule (relative paths, probing extensions and index files) does not.
   * Return `false` for a module outside the compiled set, or `undefined` to use the default.
   */
  readonly resolveImport?: (specifier: string, importer: string) => string | false | undefined;
  /**
   * Whether an import the graph does not compile brings in no requests of its own: a package that
   * neither uses the data package nor depends on one that does (`wiki/compiler/sources.md`, "What a
   * package can bring"). Such an import leaves the values of the app's other code free of readiness.
   * A project answers from the installed manifests. Default: any import may bring them.
   */
  readonly makesNoSources?: (specifier: string, importer: string) => boolean;
  /** The confirmed project path of a stylesheet, when the host can name it from another module. */
  readonly resolveStylesheet?: (specifier: string, importer: string) => string | undefined;
  /**
   * Modules of `export { … } from '…'` only, whose modules set up as they load only what their
   * own exports use, such as an application's `#server-functions` (`server/application.ts`). An
   * import from one is printed as imports from the modules it re-exports, so a bundler loads only
   * what the importer names (`link/specifiers.ts`). Default: none.
   */
  readonly pureBarrels?: readonly string[];
  /**
   * Also give each module's source map, back to the text the caller gave
   * (`compileModulesDetailed`, `createProject`). Default false: printing a map costs time.
   */
  readonly sourceMaps?: boolean;
  /**
   * A dev server's browser build: each module whose exports are all components replaces its live
   * instances when it is edited, and modules tell the hot runtime when they evaluate again
   * (`wiki/compiler/project.md`, "Hot replacement"). Default false.
   */
  readonly hot?: boolean;
  /**
   * Components register their derived values, and the runtime reports one an edit the compiler
   * could not see left out of date (`wiki/compiler/stale.md`). For development: it computes each
   * value again after updates. Default: the same as `hot`.
   */
  readonly staleChecks?: boolean;
  /** The hot runtime that code built with `hot` imports. Default `@auwla/runtime/hot`. */
  readonly hotRuntimePath?: string;
  /**
   * Authoring syntaxes that become TSX before the compiler reads them, by extension
   * (`core/parse/languages.ts`): `.auwla` from `packages/jsx-plus`. Such a module keeps its
   * path, and is compiled, imported and mapped like a `.tsx` module. Default: none.
   */
  readonly languages?: readonly SourceLanguage[];
  /** Source-only stylesheet dependencies. These are resolved/read, never emitted as JS. */
  readonly assetSources?: Readonly<Record<string, string>>;
}

/** Options of `compile`, which takes one module. */
export interface CompileOptions extends CompileModulesOptions {
  /** The module's path, which also chooses its language. Default `./App.tsx`. */
  readonly moduleId?: string;
}

export const DEFAULT_RUNTIME_PATH = '@auwla/runtime';
