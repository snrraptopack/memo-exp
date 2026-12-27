/**
 * An application: the client build and, with a server entry, the server build of one project
 * (`wiki/compiler/server.md`, "Application"). Any tool gets SSR from it: Vite, the Bun plugin and
 * the command line only bundle what it gives.
 *
 * Both builds read the same files through one host, each through its own view of it:
 *
 * - `#server-functions` is a generated barrel of facades (`./.auwla/server-functions.ts`), which
 *   call each endpoint over HTTP, in both builds. A component rendered on the server calls them
 *   as the browser does.
 * - In the client build, `#server/*` is never followed: those modules are server-only. A
 *   server-backed `$routed` body that reads one is dropped there (`features/routes/`); any other
 *   `#server/` import left in client output is an error. The entry also installs the hydration
 *   runtime, so it adopts the server's markup.
 * - In the server build, `#server/*` resolves into the server folder the application is given
 *   (`server.folder`; no folder is server-only by its name), and the entry's
 *   `@auwla/server` import resolves to a generated module whose `serve()` installs the
 *   server function routes (`./.auwla/server-functions.server.ts`) and the tool's delivery
 *   module (the page's document and its assets, which depend on where the app runs).
 */
import { parse, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { CompileError, formatReason, type CompileWarning, type Explanation } from '../core/diagnostics';
import { languageExtensions, moduleText, type SourceLanguage } from '../core/parse/languages';
import { importCandidates, relativeModule } from '../core/resolve/imports';
import type { CompileModulesOptions } from '../options';
import { isSourcePath } from '../project/collect';
import { normalizeProjectPath, type ProjectHost } from '../project/host';
import { createProject, type ProjectBuild } from '../project/project';
import { analyzeServerFunctions, type ServerFunctionModule } from './functions';
import { LIVE_BINDING, LIVE_HOST, nativeServerRuntime, SOCKET_BINDING, SOCKET_HOST, type ServerRuntime } from './delivery';
import { serverFunctionClient, serverFunctionDeclarations } from './generate';
import { routeDeclarations } from '../features/routes/declarations';
import { SERVER_CONFIG_DECLARATIONS, serverConfigDeclarations } from './config-declarations';
import { SERVER_APPLICATION } from './whole-pages';
import { modulePages, PAGE_HYDRATION, PAGES, pageTable, type ModulePages } from './page-build';
import {
  checkServices, isMiddlewareFile, serverFunctionBarrel, serverFunctionRegistry, serverServices,
  type DiscoveredFunctions, type ServerService,
} from './registry';

export interface ApplicationOptions extends CompileModulesOptions {
  /** The browser's entry (`./src/main.ts`). */
  readonly client: string;
  /** The server, for an application rendered on the server. */
  readonly server?: ServerOptions;
  readonly host: ProjectHost;
  /**
   * Files or folders excluded from reactive compilation (`['src/visual', 'src/ambience.ts']`).
   * Imports pointing inside them stay plain JavaScript/TypeScript for the bundler.
   */
  readonly plain?: readonly string[];
}

/**
 * Where the server's code is. Nothing is server-only because of its name: the application is
 * told which folder is (the user's direction, 2026-11-12).
 */
export interface ServerOptions {
  /** The server's entry (`./server.ts`). */
  readonly entry: string;
  /**
   * The server-only folder (`./server`): `#server/*` resolves into it, and client code never
   * reaches it. Without one, nothing is server-only, and a `#server/` import is an error.
   */
  readonly folder?: string;
  /** Where server functions are (`docs/12-server-functions.md`). Default: `functions` in `folder`. */
  readonly functions?: string;
  /**
   * The module the server build imports for the page's document and its assets: a default export
   * with `document(request)` and `assets(request)` (`@auwla/server`, `ServerIntegration`),
   * and optionally `routeStyles` and `routeScripts`, the stylesheets each lazily loaded route
   * component's chunk brings and its scripts, by the client build's `routeComponents` keys. The tool supplies it. Default
   * `virtual:auwla/delivery`.
   */
  readonly delivery?: string;
  /**
   * Where the built server runs. On `cloudflare`, a Worker calls the exported application as
   * `fetch(request, env, ctx)`; the application reads its bindings as `platform.env` and
   * `platform.executionCtx`, as on every runtime, so the wrapper passes them on. Default `bun`.
   */
  readonly runtime?: ServerRuntime;
}

export interface ApplicationBuild {
  readonly client: ProjectBuild;
  /** Present with a server entry. */
  readonly server?: ProjectBuild;
  readonly functions: readonly ServerFunctionModule[];
  /** The flat `#server-functions` declarations a tool writes for TypeScript; null without functions or when names clash across modules. */
  readonly declarations: string | null;
  /**
   * Per-module `#server-functions/<path>` declarations under `./.auwla/functions/*.d.ts`.
   * Null removes a file whose source module was deleted or no longer exports server functions.
   */
  readonly functionDeclarations: Readonly<Record<string, string | null>>;
  /**
   * `.auwla/routes.d.ts`, which types the app's route patterns for `route-to` and `navigate`
   * (`features/routes/declarations.ts`). Null when the app has no routes; undefined when the client
   * failed to build, so a tool keeps the file it has.
   */
  readonly routeDeclarations?: string | null;
  /**
   * `.auwla/server-config.d.ts`, which types each request's `state`, `platform` and `services`
   * from the server folder's `define` module and services (`config-declarations.ts`). Null
   * without a `define` module.
   */
  readonly serverConfigDeclarations: string | null;
}

/**
 * The declaration files an application build makes for TypeScript, by project path: each tool
 * writes them the same way (`wiki/rules.md`, rule 17). Null removes a file; a file not listed is
 * left as it is (route types, while the client fails to build).
 */
export function declarationFiles(build: ApplicationBuild): Record<string, string | null> {
  return {
    ...build.functionDeclarations,
    './.auwla/server-functions.d.ts': build.declarations,
    [SERVER_CONFIG_DECLARATIONS]: build.serverConfigDeclarations,
    ...(build.routeDeclarations === undefined ? {} : { './.auwla/routes.d.ts': build.routeDeclarations }),
  };
}

export interface ApplicationUpdate {
  readonly build: ApplicationBuild;
  readonly client: { readonly changed: readonly string[]; readonly removed: readonly string[] };
  readonly server?: { readonly changed: readonly string[]; readonly removed: readonly string[] };
}

/** The browser's half of an update, before the server's program is compiled. */
export interface ClientUpdate {
  readonly build: ProjectBuild;
  readonly changed: readonly string[];
  readonly removed: readonly string[];
  /**
   * Compiles the server's half and gives the whole update, once however often it is asked for.
   * Its server changes cover every edit the server's program had not compiled yet, and each is
   * told once: an edit made in between leaves nothing for the one before it to tell.
   */
  complete(): Promise<ApplicationUpdate>;
}

export interface Application {
  build(): Promise<ApplicationBuild>;
  update(paths: readonly string[]): Promise<ApplicationUpdate>;
  /**
   * An update that gives the browser's program first. A dev server sends it to the page at once,
   * and compiles the server's before the next request that needs it (`wiki/compiler/project.md`,
   * "Hot replacement").
   */
  updateClient(paths: readonly string[]): Promise<ClientUpdate>;
}

const NOTHING_CHANGED = { changed: [], removed: [] } as const;

/** Where generated modules live, as project paths. */
export const GENERATED = {
  barrel: './.auwla/server-functions.ts',
  registry: './.auwla/server-functions.server.ts',
  server: SERVER_APPLICATION,
  /** On Cloudflare: the Durable Objects, the live host and the WebSocket host when there are sockets. */
  durableObjects: './.auwla/durable-objects.ts',
  facades: './.auwla/functions/',
} as const;

const HYDRATE = "\nimport '@auwla/runtime/hydrate';\n";

export function createApplication(options: ApplicationOptions): Application {
  const { client, server, host, ...compile } = options;
  // Modules a source language owns (`.auwla`) are server code like `.ts` ones: functions,
  // services, `#server/` modules (`core/parse/languages.ts`).
  const { languages } = compile;
  const clientEntry = normalizeProjectPath(client);
  const serverEntry = server === undefined ? undefined : normalizeProjectPath(server.entry);
  const delivery = server?.delivery ?? 'virtual:auwla/delivery';
  /** The declared server-only folder, or null: then nothing is server-only. */
  const root = server?.folder === undefined ? null : folderPath(server.folder);
  const functionsFolder = server?.functions !== undefined ? folderPath(server.functions) : root === null ? null : `${root}/functions`;
  /** The folders client code never reaches: the server folder, and the functions folder outside it. */
  const serverOnlyFolders = [...new Set([root, functionsFolder].filter((folder) => folder !== null))];

  /** The server folder's functions and services, found again by each build. */
  let generated: Generated = {
    modules: [],
    services: [],
    define: null,
    facades: { client: new Map(), server: new Map() },
    barrelCollision: null,
    pages: [],
    texts: { client: new Map(), server: new Map() },
  };
  /** Per-module `.d.ts` paths written by the previous successful discovery, so deletions remove them. */
  let previousFunctionDeclarations = new Set<string>();

  async function discover(): Promise<Generated> {
    const modules: DiscoveredFunctions[] = [];
    const services: ServerService[] = [];
    const clientFacades = new Map<string, string>();
    const serverFacades = new Map<string, string>();
    const pages: ModulePages[] = [];
    const pageContext = { host, languages, serverModule: (rest: string) => root === null ? Promise.resolve(false as const) : serverModule(root, rest, host, languages) };
    const folders = [...new Set([root, functionsFolder].filter((folder) => folder !== null))];
    const paths = new Set<string>();
    for (const folder of folders) for (const path of (await host.list?.(folder)) ?? []) paths.add(path);
    for (const path of [...paths].sort()) {
      if (!isSourcePath(path, languages)) continue;
      const text = await host.readFile(path);
      if (text === undefined) continue;
      services.push(...serverServices(path, text, languages));
      if (functionsFolder === null || !path.startsWith(`${functionsFolder}/`)) continue;
      const module = analyzeServerFunctions(path, text, functionsFolder, languages);
      modules.push({ path, module });
      if (!isMiddlewareFile(path) && module.functions.length > 0) {
        const target = facadePath(functionsFolder, path, languages);
        // A dev server's build (`hot`) checks each call's arguments: JSON drops a file unannounced.
        clientFacades.set(target, serverFunctionClient(module, undefined, { checkArguments: compile.hot === true, base: compile.base, side: 'client' }));
        // Server builds use snapshot-only streaming & closed socket stubs so browser SSE/WS code never enters Workers.
        serverFacades.set(target, serverFunctionClient(module, undefined, { checkArguments: false, base: compile.base, side: 'server' }));
      }
      // Server pages (`page-build.ts`): only a module that returns markup or names `page`.
      const hasMarkup = module.functions.some((fn) => fn.page === true);
      if (!isMiddlewareFile(path) && (hasMarkup || /\bpage\b/.test(text))) {
        const found = await modulePages(pageContext, path, text, functionBase(functionsFolder, path, languages), hasMarkup);
        if (found !== null) pages.push(found);
      }
    }
    checkServices(services);
    // The module whose `define` types every request (`config-declarations.ts`).
    const define = root === null ? false : await serverModule(root, 'define', host, languages);
    const barrelCollision = findBarrelCollision(modules.filter((entry) => !isMiddlewareFile(entry.path)).map((entry) => entry.module));
    return {
      modules,
      services,
      define: define === false ? null : define,
      facades: { client: clientFacades, server: serverFacades },
      barrelCollision,
      pages,
      texts: pageTexts(pages),
    };
  }

  /** `#server-functions`: each module's functions, re-exported from its facade. */
  function barrel(source: Generated = generated): string {
    if (source.barrelCollision !== null) return '';
    const facades = source.modules
      .map((entry) => ({ ...entry, path: facadePath(functionsFolder ?? '', entry.path, languages) }))
      .filter((entry) => source.facades.client.has(entry.path));
    return serverFunctionBarrel(GENERATED.barrel, facades);
  }

  /** The host as a build sees it: generated modules, and the imports only that build resolves. */
  function view(side: 'client' | 'server'): ProjectHost {
    function socketPaths(): string[] {
      return generated.modules.flatMap(({ module }) => module.functions
        .filter((fn) => fn.method === 'WEBSOCKET')
        .map((fn) => fn.path));
    }

    function hasLiveFunctions(): boolean {
      return generated.modules.some(({ module }) => module.functions.some((fn) => fn.live === true));
    }

    return {
      readFile(path) {
        const facade = generated.facades[side].get(path);
        if (facade !== undefined) return facade;
        // Server pages: the page modules, the browser's table, and the server's copy of a handler.
        const page = generated.texts[side].get(path);
        if (page !== undefined) return page;
        if (path === GENERATED.barrel) return barrel();
        if (side === 'server' && path === GENERATED.registry) {
          return serverFunctionRegistry(GENERATED.registry, functionsFolder ?? '', generated.modules, generated.services);
        }
        if (side === 'server' && path === GENERATED.server) {
          // A relative delivery module is relative to the project, and the wrapper is in `.auwla/`.
          const specifier = delivery.startsWith('.') ? relativeModule(GENERATED.server, normalizeProjectPath(delivery), true) : delivery;
          return serverApplication(specifier, nativeServerRuntime(server?.runtime ?? 'bun'), socketPaths(), hasLiveFunctions());
        }
        if (side === 'server' && path === GENERATED.durableObjects && serverEntry !== undefined) {
          return durableObjectsModule(serverEntry, socketPaths());
        }
        const text = host.readFile(path);
        // A Worker's Durable Object classes are exports of its main module.
        if (side === 'server' && path === serverEntry && server?.runtime === 'cloudflare') {
          const source = relativeModule(serverEntry, GENERATED.durableObjects, true);
          const classes = [LIVE_HOST, ...(socketPaths().length > 0 ? [SOCKET_HOST] : [])];
          return Promise.resolve(text).then(value => value === undefined ? undefined
            : `${value}\nexport { ${classes.join(', ')} } from ${JSON.stringify(source)};\n`);
        }
        // Appended, so the entry's authored offsets stay in place for its source map.
        if (side === 'client' && path === clientEntry && serverEntry !== undefined) {
          // Pages the server rendered into the document are bound before the entry mounts.
          const pages = generated.texts.client.has(PAGES.hydration)
            ? `import ${JSON.stringify(relativeModule(clientEntry, PAGES.hydration))};\n`
            : '';
          return Promise.resolve(text).then(async (value) => {
            if (value === undefined) {
              return undefined;
            }

            return value + HYDRATE + pages;
          });
        }
        return text;
      },
      async resolve(specifier, importer) {
        if (specifier === '#server-functions') return GENERATED.barrel;
        if (specifier.startsWith('#server-functions/')) {
          return resolveFacade(specifier.slice('#server-functions/'.length), generated.facades[side]);
        }
        if (specifier === 'virtual:auwla/page-bindings') return PAGES.table;
        if (specifier.startsWith('#server/')) {
          // Left unresolved, it stays in the output, where `checkServerOnly` reports it.
          if (side === 'client' || root === null) return false;
          return serverModule(root, specifier.slice('#server/'.length), host, languages);
        }
        if (side === 'server') {
          if (specifier === 'virtual:auwla/server-functions') return GENERATED.registry;
          if (specifier === '@auwla/server' && importer !== GENERATED.server && await importsServe(host, importer, languages)) {
            return GENERATED.server;
          }
        }
        return host.resolve?.(specifier, importer);
      },
      ...(host.list === undefined ? {} : { list: host.list.bind(host) }),
      ...(host.makesNoSources === undefined ? {} : { makesNoSources: host.makesNoSources.bind(host) }),
    };
  }

  const clientProject = createProject({
    ...compile,
    entries: [clientEntry],
    host: view('client'),
    routedEnvironment: 'client',
    dataDelivery: serverEntry === undefined ? 'client' : 'universal',
    // A route loads the facades it imports, not every one (`link/specifiers.ts`).
    pureBarrels: [GENERATED.barrel],
  });
  const serverProject = serverEntry === undefined ? null : createProject({
    ...compile,
    entries: [serverEntry],
    host: view('server'),
    routedEnvironment: 'server',
    dataDelivery: 'universal',
    wholePages: 'detect',
    pureBarrels: [GENERATED.barrel],
    // Backend code, compiled as plain code (`options.ts`, `serverOnly`): the server folder, the
    // entry, and the generated routes and `serve()` wrapper. Not the facades: components call them.
    serverOnly: [...(root === null ? [] : [root]), serverEntry, GENERATED.registry, GENERATED.server, GENERATED.durableObjects],
    // Hot replacement is the browser's: a server loads each module again for the next request.
    hot: false,
  });

  /** The modules each program read in its last build, which a failure before building keeps. */
  let lastModules: { client: readonly string[]; server: readonly string[] } = { client: [], server: [] };
  /** Each program's last build, compiled or not. An update of the browser's leaves the server's behind. */
  let latestClient: ProjectBuild | undefined;
  let latestServer: ProjectBuild | undefined;
  /** Edits made while finding server functions failed, before either program could read them. */
  let missed: string[] = [];
  /** Edits the browser's program compiled and the server's has not yet (`updateClient`). */
  let serverBehind: string[] = [];

  /** A build also waits for the update or build before it: both read and replace the same modules. */
  function build(): Promise<ApplicationBuild> {
    const result = running.then(buildNow, buildNow);
    running = result;
    return result;
  }

  async function buildNow(): Promise<ApplicationBuild> {
    // Edits a program has not compiled yet are an update's to read.
    if (missed.length > 0 || serverBehind.length > 0) return (await updateNow([])).build;

    const discovered = await discoverSafely();
    if (discovered instanceof CompileError) return failed(discovered);
    generated = discovered;
    latestClient = await checkBuild(await clientProject.build(), 'client');
    latestServer = serverProject === null ? undefined : await checkBuild(await serverProject.build(), 'server');
    return finish(latestClient, latestServer);
  }

  /** Verifies server-only boundaries, unresolved `#server-functions/*` imports, and barrel collisions. */
  async function checkBuild(build: ProjectBuild, side: 'client' | 'server'): Promise<ProjectBuild> {
    if (generated.barrelCollision !== null && build.modules.includes(GENERATED.barrel)) {
      return { ok: false, error: generated.barrelCollision, modules: build.modules };
    }
    return checkServerOnly(build, side, serverOnlyFolders, functionsFolder, browserComponents(), languages, host);
  }

  /**
   * The components the browser loads for interactive server pages, wherever they are, except in
   * the functions folder: a handler's module holds markup too, and stays on the server.
   */
  function browserComponents(): ReadonlySet<string> {
    return new Set(generated.pages.flatMap((page) => page.browserComponents)
      .filter((path) => functionsFolder === null || !path.startsWith(`${functionsFolder}/`)));
  }

  /**
   * Updates run one at a time, and edits that arrive while one waits join it
   * (`wiki/compiler/project.md`, "Hot replacement"). Saves made while a build runs then cost one
   * more build together, not one each, and two updates never read and compile at the same time.
   * Everyone who joined gets the same result, whose changes cover all their edits.
   */
  let running: Promise<unknown> = Promise.resolve();
  let waiting: { readonly paths: string[]; readonly result: Promise<ApplicationUpdate> } | null = null;

  function update(paths: readonly string[]): Promise<ApplicationUpdate> {
    if (waiting !== null) {
      waiting.paths.push(...paths);
      return waiting.result;
    }
    const batch = [...paths];
    const start = (): Promise<ApplicationUpdate> => {
      // From here on, a new edit waits for the next update: this one has started reading.
      waiting = null;
      return updateNow(batch);
    };
    // After the one before, whether it compiled, failed or threw.
    const result = running.then(start, start);
    waiting = { paths: batch, result };
    running = result;
    return result;
  }

  async function updateNow(paths: readonly string[]): Promise<ApplicationUpdate> {
    return completeNow(await updateClientNow(paths));
  }

  async function updateClient(paths: readonly string[]): Promise<ClientUpdate> {
    const start = (): Promise<ClientHalf> => updateClientNow([...paths]);
    const half = running.then(start, start);
    running = half;
    const client = await half;
    let completed: Promise<ApplicationUpdate> | undefined;
    const complete = (): Promise<ApplicationUpdate> => {
      if (completed !== undefined) return completed;
      const next = (): Promise<ApplicationUpdate> => completeNow(client);
      completed = running.then(next, next);
      running = completed;
      return completed;
    };
    return { ...client.update, build: client.build, complete };
  }

  interface ClientHalf {
    readonly build: ProjectBuild;
    readonly update: { readonly changed: readonly string[]; readonly removed: readonly string[] };
    /** The whole result, when an error before either program compiled leaves nothing to complete. */
    readonly failed?: ApplicationBuild;
  }

  async function updateClientNow(newPaths: readonly string[]): Promise<ClientHalf> {
    const paths = [...missed, ...newPaths];
    const discovered = await discoverSafely();
    if (discovered instanceof CompileError) {
      // Neither program reads these edits now. The one that fixes this error brings them along:
      // an edit to another file, made while a server function was broken, was lost (2026-12-26).
      missed = paths;
      const build = failed(discovered);
      return { build: build.client, update: NOTHING_CHANGED, failed: build };
    }
    missed = [];
    // A generated module changes with the folder it comes from.
    const folders = [root, functionsFolder].filter((folder) => folder !== null);
    const touchesServer = paths.some((path) => folders.some((folder) => normalizeProjectPath(path).startsWith(`${folder}/`)));
    const generatedPaths: string[] = [];
    if (touchesServer) {
      if (barrel(generated) !== barrel(discovered)) generatedPaths.push(GENERATED.barrel);
      generatedPaths.push(GENERATED.registry, GENERATED.server, ...changedTexts(generated.facades, discovered.facades));
      if (server?.runtime === 'cloudflare' && serverEntry !== undefined) {
        generatedPaths.push(GENERATED.durableObjects, serverEntry);
      }
    }
    // A page's generated modules change with any module it reaches, inside the server folder or not.
    generatedPaths.push(...changedTexts(generated.texts, discovered.texts));
    if (generated.texts.client.has(PAGES.hydration) !== discovered.texts.client.has(PAGES.hydration)) generatedPaths.push(clientEntry);
    generated = discovered;

    const edited = [...paths, ...generatedPaths];
    if (serverProject !== null) serverBehind.push(...edited);
    const clientUpdate = await clientProject.update(edited);
    const build = await checkBuild(clientUpdate.build, 'client');
    latestClient = build;
    lastModules = { ...lastModules, client: build.modules };
    return { build, update: build.ok ? { changed: clientUpdate.changed, removed: clientUpdate.removed } : NOTHING_CHANGED };
  }

  /**
   * The server's half of an update. An edit in between was compiled for the browser already, so
   * this compiles both edits for the server, and the later one's own half finds nothing to do.
   */
  async function completeNow({ build, update: client, failed: failure }: ClientHalf): Promise<ApplicationUpdate> {
    if (failure !== undefined) {
      return { build: failure, client, ...(serverProject === null ? {} : { server: NOTHING_CHANGED }) };
    }
    if (serverProject === null) return { build: finish(build, undefined), client };

    let server: ApplicationUpdate['server'] = NOTHING_CHANGED;
    if (serverBehind.length > 0 || latestServer === undefined) {
      const edited = serverBehind;
      serverBehind = [];
      const { changed, removed, build: compiled } = await serverProject.update(edited);
      latestServer = await checkBuild(compiled, 'server');
      server = { changed, removed };
    }
    return { build: finish(latestClient ?? build, latestServer), client, server };
  }

  async function discoverSafely(): Promise<Generated | CompileError> {
    try {
      return await discover();
    } catch (error) {
      if (error instanceof CompileError) return error;
      throw error;
    }
  }

  /**
   * A failure found before either program builds (finding server functions). Its modules are
   * the last build's: a tool decides from them which edits concern the application, and the
   * edit that fixes this error must count.
   */
  function failed(error: CompileError): ApplicationBuild {
    const client: ProjectBuild = { ok: false, error, modules: lastModules.client };
    const server: ProjectBuild = { ok: false, error, modules: lastModules.server };
    // The declarations of the last discovery that worked, so the editor's types stay while the
    // folder is fixed: a tool would remove a file whose text is null.
    return {
      client,
      ...(serverProject === null ? {} : { server }),
      functions: [],
      ...folderDeclarations(serverFunctionsOf(generated), false),
    };
  }

  function finish(clientBuild: ProjectBuild, serverBuild: ProjectBuild | undefined): ApplicationBuild {
    lastModules = { client: clientBuild.modules, server: serverBuild?.modules ?? [] };
    const functions = serverFunctionsOf(generated);
    const routeTypes = clientBuild.ok ? { routeDeclarations: routeDeclarations(clientBuild.routes ?? []) } : {};
    // The server's program carries the build's warnings, which every tool prints (`CompiledProject`).
    const warnings = [...(serverBuild?.ok === true ? serverBuild.warnings ?? [] : []), ...pageWarnings()];
    const server = serverBuild?.ok === true && warnings.length > 0 ? { ...serverBuild, warnings } : serverBuild;
    return {
      client: clientBuild,
      ...(server === undefined ? {} : { server }),
      functions,
      ...folderDeclarations(functions, true),
      ...routeTypes,
    };
  }

  /**
   * A package that a component in the server folder imports, when an interactive page runs that
   * component in the browser: the package goes there too, which a module kept in the server folder
   * may not mean. Not an error, since a package can be UI the page needs.
   */
  function pageWarnings(): CompileWarning[] {
    const components = browserComponents();
    return generated.pages.flatMap((page) => page.browserPackages)
      .filter((found) => root !== null && found.path.startsWith(`${root}/`) && components.has(found.path))
      .map((found): CompileWarning => {
        const explanation: Explanation = {
          what: `\`${found.specifier}\` will be sent to the browser`,
          why: `${found.path} is a component of an interactive server page, which runs in the browser too, with everything it imports.`,
          fix: 'If the package is meant for the server only, use it in the server function that renders the page, and pass the page its result as a prop. '
            + 'If it is UI the page needs, nothing needs changing.',
          code: 'AW-W002',
        };
        return {
          explanation,
          message: formatReason(explanation),
          path: found.path,
          line: found.line,
          column: found.column,
          ...(found.frame === undefined ? {} : { frame: found.frame }),
        };
      });
  }

  /** The types of `#server-functions/*`, legacy `#server-functions`, and each request, from discovery. */
  function folderDeclarations(
    functions: readonly ServerFunctionModule[],
    pruneRemoved: boolean,
  ): Pick<ApplicationBuild, 'declarations' | 'functionDeclarations' | 'serverConfigDeclarations'> {
    const functionDeclarations: Record<string, string | null> = {};
    const currentPaths = new Set<string>();
    if (functionsFolder !== null) {
      for (const module of functions) {
        if (module.functions.length === 0) continue;
        const declarationPath = facadeDeclarationPath(functionsFolder, module.moduleId, languages);
        currentPaths.add(declarationPath);
        functionDeclarations[declarationPath] = serverFunctionDeclarations(
          [module],
          (moduleId) => implementationSpecifier(moduleId, declarationPath),
        );
      }
    }
    if (pruneRemoved) {
      for (const removed of previousFunctionDeclarations) {
        if (!currentPaths.has(removed)) functionDeclarations[removed] = null;
      }
      previousFunctionDeclarations = currentPaths;
    }
    const declarations = generated.barrelCollision === null && functions.some((module) => module.functions.length > 0)
      ? serverFunctionDeclarations(functions, (moduleId) => implementationSpecifier(moduleId, './.auwla/server-functions.d.ts'))
      : null;
    return { declarations, functionDeclarations, serverConfigDeclarations: serverConfigDeclarations(generated.define, generated.services) };
  }

  return { build, update, updateClient };
}

/** The server function modules a discovery found, without the middleware files. */
function serverFunctionsOf(generated: Generated): ServerFunctionModule[] {
  return generated.modules.filter((entry) => !isMiddlewareFile(entry.path)).map((entry) => entry.module);
}

interface Generated {
  readonly modules: readonly DiscoveredFunctions[];
  readonly services: readonly ServerService[];
  /** The server folder's `define` module, or null without one. */
  readonly define: string | null;
  /** Facade text by its project path, split by build side so server builds omit browser SSE/WS transports. */
  readonly facades: { readonly client: ReadonlyMap<string, string>; readonly server: ReadonlyMap<string, string> };
  /** Duplicate exported function name across modules, reported only if something imports the flat `#server-functions` barrel. */
  readonly barrelCollision: CompileError | null;
  readonly pages: readonly ModulePages[];
  /** The server pages' generated texts each build reads, by project path (`page-build.ts`). */
  readonly texts: { readonly client: ReadonlyMap<string, string>; readonly server: ReadonlyMap<string, string> };
}

/**
 * What each build reads for the server pages: both read the page modules and a table (the
 * server's loads nothing); the browser reads the bindings modules, the server the rewritten
 * handlers.
 */
function pageTexts(pages: readonly ModulePages[]): Generated['texts'] {
  const client = new Map<string, string>([[PAGES.table, pageTable(pages, 'client')]]);
  const server = new Map<string, string>([[PAGES.table, pageTable(pages, 'server')]]);
  for (const page of pages) {
    client.set(page.modulePath, page.clientModule);
    server.set(page.modulePath, page.module);
    server.set(page.handlerPath, page.handler);
    if (page.bindingsPath !== undefined && page.bindings !== undefined) client.set(page.bindingsPath, page.bindings);
  }
  if (pages.some((page) => page.bindingsPath !== undefined)) client.set(PAGES.hydration, PAGE_HYDRATION);
  return { client, server };
}

/** The generated paths whose text differs between two discoveries, on either side. */
function changedTexts(before: Generated['texts'], after: Generated['texts']): string[] {
  const changed = new Set<string>();
  for (const side of ['client', 'server'] as const) {
    for (const path of new Set([...before[side].keys(), ...after[side].keys()])) {
      if (before[side].get(path) !== after[side].get(path)) changed.add(path);
    }
  }
  return [...changed];
}

/**
 * A module's path inside the functions folder, without its extension:
 * `./server/functions/users.tsx` → `users`. A language's extension (`.auwla`) goes too.
 */
function functionBase(functionsFolder: string, path: string, languages: readonly SourceLanguage[] | undefined): string {
  const inside = path.slice(functionsFolder.length + 1);
  const language = languageExtensions(languages).find((extension) => inside.endsWith(extension));
  return language !== undefined ? inside.slice(0, -language.length) : inside.replace(/\.[cm]?[jt]sx?$/, '');
}

/** `./server/functions/users.tsx` → `./.auwla/functions/users.ts`: a facade has no markup. */
function facadePath(functionsFolder: string, path: string, languages: readonly SourceLanguage[] | undefined): string {
  return `${GENERATED.facades}${functionBase(functionsFolder, path, languages)}.ts`;
}

/** `./server/functions/admin/users.tsx` → `./.auwla/functions/admin/users.d.ts`. */
function facadeDeclarationPath(functionsFolder: string, path: string, languages: readonly SourceLanguage[] | undefined): string {
  return `${GENERATED.facades}${functionBase(functionsFolder, path, languages)}.d.ts`;
}

/** Resolves `#server-functions/<rest>` to its generated facade (direct file or folder `index`). */
function resolveFacade(rest: string, facades: ReadonlyMap<string, string>): string | false {
  const clean = rest.replace(/^\/+|\/+$/g, '');
  if (clean === '' || clean.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    return false;
  }
  const direct = `${GENERATED.facades}${clean}.ts`;
  if (facades.has(direct)) return direct;
  const index = `${GENERATED.facades}${clean}/index.ts`;
  if (facades.has(index)) return index;
  return false;
}

/** Finds the first name exported by two server function modules, if any (blocks only the flat barrel). */
function findBarrelCollision(modules: readonly ServerFunctionModule[]): CompileError | null {
  const owners = new Map<string, string>();
  for (const module of modules) {
    for (const fn of module.functions) {
      const owner = owners.get(fn.exported);
      if (owner !== undefined) {
        return new CompileError({
          what: `Two server functions are named \`${fn.exported}\`: in '${owner}' and in '${module.moduleId}'`,
          why: 'Browser code importing from the flat \'#server-functions\' barrel would clash between two functions with the same name.',
          fix: 'Import each module from \'#server-functions/<path>\' (for example \'#server-functions/notes\'), or rename one of them.',
          code: 'AW-S012',
        }, module.moduleId);
      }
      owners.set(fn.exported, module.moduleId);
    }
  }
  return null;
}

/** The project path `#server/<rest>` names, probing extensions as a relative import does. */
async function serverModule(
  root: string, rest: string, host: ProjectHost, languages: readonly SourceLanguage[] | undefined,
): Promise<string | false> {
  for (const candidate of importCandidates(`./${rest}`, `${root}/index.ts`, languageExtensions(languages)) ?? []) {
    if (isSourcePath(candidate, languages) && await host.readFile(candidate) !== undefined) return candidate;
  }
  return false;
}

/**
 * The module the server entry's `@auwla/server` import becomes: everything the package
 * exports, with `serve()` installing the application's routes and the tool's delivery.
 *
 * On Cloudflare, the exported application may be the Worker itself, which the runtime calls as
 * `fetch(request, env, ctx)`. That call becomes `{ platform: { env, executionCtx } }`. A call with
 * two arguments (`app.fetch(request, { platform })`, from a Hono backend) passes through as it is.
 */
function serverApplication(delivery: string, runtime: 'bun' | 'node' | 'cloudflare', sockets: readonly string[], live: boolean): string {
  const attachNativeSockets = runtime !== 'cloudflare' && (sockets.length > 0 || live);
  const socketImport = (sockets.length > 0 || attachNativeSockets ? socketHostImport(runtime, sockets) : '') + (runtime === 'cloudflare'
    ? `import { env as __aw_env } from 'cloudflare:workers';
import { cloudflareBus as __aw_cloudflareBus, forwardLiveRequest as __aw_forwardLive, isLiveRequest as __aw_isLive } from '@auwla/server/live-cloudflare';
`
    : '');
  const application = '__aw_integrate(__aw_serve(options), __aw_integration)';
  const attach = attachNativeSockets ? `__aw_sockets(${application}, ${JSON.stringify(sockets)})` : application;
  // On Cloudflare the live host is the bus, and the Worker sends it every live request
  // (`@auwla/server/live-cloudflare`). The live host calls the app with two arguments, so what it
  // dispatches is answered there and never sent on again.
  const serve = runtime === 'cloudflare'
    ? `export function serve(options) {
  const bus = options.bus ?? __aw_cloudflareBus(__aw_env, ${JSON.stringify(LIVE_BINDING)}, options.live);
  const application = __aw_integrate(__aw_serve(bus === undefined ? options : { ...options, bus }), __aw_integration);
  const dispatch = application.fetch;
  application.fetch = (request, options2, executionCtx) => {
    if (executionCtx !== undefined) {
      ${sockets.length === 0 ? '' : `if (__aw_isSocket(request)) return __aw_forwardSocket(request, options2, ${JSON.stringify(SOCKET_BINDING)}, options.live, (incoming) => dispatch(incoming, { platform: { env: options2, executionCtx } }));
      `}if (__aw_isLive(request)) {
        const forwarded = __aw_forwardLive(request, options2, ${JSON.stringify(LIVE_BINDING)}, options.live);
        if (forwarded !== null) return forwarded;
      }
    }
    return dispatch(request, executionCtx === undefined ? options2 : { platform: { env: options2, executionCtx } });
  };
  return application;
}`
    : `export function serve(options) {
  return ${attach};
}`;
  return `export * from '@auwla/server';
import { serve as __aw_serve, integrateApplication as __aw_integrate } from '@auwla/server';
import { serverFunctionRoutes as __aw_routes } from ${JSON.stringify(`./${GENERATED.registry.slice('./.auwla/'.length)}`)};
import __aw_delivery from ${JSON.stringify(delivery)};
${socketImport}const __aw_integration = {
  routes: __aw_routes,
  document: (request) => __aw_delivery.document?.(request),
  assets: (request, platform) => __aw_delivery.assets?.(request, platform),
  routeStyles: __aw_delivery.routeStyles,
  routeScripts: __aw_delivery.routeScripts,
  base: __aw_delivery.base,
};
${serve}
`;
}

function socketHostImport(runtime: 'bun' | 'node' | 'cloudflare', sockets: readonly string[]): string {
  if (runtime === 'cloudflare') {
    return `import { forwardCloudflareSocket as __aw_forwardSocket, matchesCloudflareSocket as __aw_matchesSocket } from '@auwla/server/ws-cloudflare';
const __aw_socketPaths = new Set(${JSON.stringify(sockets)});
const __aw_isSocket = (request) => __aw_matchesSocket(request, __aw_socketPaths);
`;
  }
  const attach = runtime === 'bun' ? 'attachBunSockets' : 'attachNodeSockets';
  return `import { ${attach} as __aw_sockets } from '@auwla/server/ws-${runtime}';\n`;
}

/**
 * A Worker's Durable Objects: the live host always, and the WebSocket host when the app has sockets.
 * Each calls the app with two arguments, so it answers what it is sent and never sends it on.
 */
function durableObjectsModule(entry: string, sockets: readonly string[]): string {
  // Read the default backend only on dispatch, after the entry's exports initialize.
  const live = `import { DurableObject } from 'cloudflare:workers';
import backend from ${JSON.stringify(relativeModule(GENERATED.durableObjects, entry, true))};
import { cloudflareLiveHost } from '@auwla/server/live-cloudflare';
export const ${LIVE_HOST} = cloudflareLiveHost(DurableObject, (request, platform) => backend.fetch(request, { platform }));
`;
  if (sockets.length === 0) return live;
  return `${live}import { cloudflareSocketHost } from '@auwla/server/ws-cloudflare';
export const ${SOCKET_HOST} = cloudflareSocketHost((request, platform) =>
  backend.fetch(request, { platform }), ${JSON.stringify(sockets)});
`;
}

/** From a generated declaration file, the real module of a function, by its output name. */
function implementationSpecifier(moduleId: string, fromDeclaration: string): string {
  return relativeModule(fromDeclaration, moduleId, true).replace(/\.[cm]?[jt]sx?$/, '.js');
}

/**
 * A `#server/` import left in output: in a client build it would ship server-only code; in a
 * server build it names a folder no one declared. A client build also may not reach a server-only
 * folder by a relative path (`serverFolderImport`), except for the components of interactive server
 * pages (`page-build.ts`, `browserComponents`): the browser runs those too. An unresolved
 * `#server-functions/<path>` import left in output means no server function module matched it.
 */
async function checkServerOnly(
  build: ProjectBuild,
  side: 'client' | 'server',
  serverOnlyFolders: readonly string[],
  functionsFolder: string | null,
  browserComponents: ReadonlySet<string>,
  languages: readonly SourceLanguage[] | undefined,
  host: ProjectHost,
): Promise<ProjectBuild> {
  if (!build.ok) return build;
  for (const folder of side === 'client' ? serverOnlyFolders : []) {
    const reached = serverFolderImport(build.output, folder, browserComponents, languages);
    if (reached !== null) {
      const module = authoredModule(reached.module);
      const explain = (specifier: string): Explanation => browserComponents.has(reached.importer)
        ? {
          what: `${authoredModule(reached.importer)} imports '${specifier}', which is in the server-only folder '${folder}'`,
          why: `${authoredModule(reached.importer)} is a component of an interactive server page, which runs in the browser too, `
            + `so ${module} would be sent to the browser with it.`,
          fix: 'Read what the page needs in the server function that renders it, and pass it to the page as props.',
          code: 'AW-S001',
        }
        : {
          what: `Browser code imports '${specifier}', which is in the server-only folder '${folder}'`,
          why: `Code in '${folder}' runs only on the server and may hold secrets, so importing it here would send it to the browser.`,
          fix: 'Call it through a server function imported from \'#server-functions\', which runs it on the server and sends back the result.',
          example: { before: "import { getOrders } from '../server/orders';", after: "import { getOrders } from '#server-functions';" },
          code: 'AW-S001',
        };
      return { ok: false, error: await importError(explain, host, authoredModule(reached.importer), reached.specifier), modules: build.modules };
    }
  }
  for (const [path, code] of Object.entries(build.output)) {
    const match = /from\s+["'](#server\/[^"']+)["']|import\s+["'](#server\/[^"']+)["']/.exec(code);
    if (match === null) continue;
    const specifier = match[1] ?? match[2]!;
    const explain = (written: string): Explanation => side === 'client'
      ? {
        what: `Browser code imports '${written}'`,
        why: '`#server/` modules run only on the server and may hold secrets, so importing one here would send it to the browser. '
          + 'The one exception is a `$routed` preparation that runs on the server.',
        fix: 'Call the code through a server function imported from \'#server-functions\', or read it in a `$routed` preparation that runs on the server.',
        example: { before: "import { db } from '#server/database';", after: "import { getOrders } from '#server-functions';" },
        code: 'AW-S002',
      }
      : {
        what: `'${written}' is imported, but the app has no server folder`,
        why: '`#server/` names a module of the server folder, and none is declared, so the import has nowhere to go.',
        fix: 'Name your server folder in the build options: `server` in the Vite plugin\'s options.',
        example: { before: "auwla({ serverEntry: 'server.ts' })", after: "auwla({ serverEntry: 'server.ts', server: 'server' })" },
        code: 'AW-S002',
      };
    return { ok: false, error: await importError(explain, host, authoredModule(path), specifier), modules: build.modules };
  }
  for (const [path, code] of Object.entries(build.output)) {
    const match = /from\s+["'](#server-functions\/[^"']+)["']|import\s+["'](#server-functions\/[^"']+)["']/.exec(code);
    if (match === null) continue;
    const specifier = match[1] ?? match[2]!;
    const folder = functionsFolder ?? './server/functions';
    const explain = (written: string): Explanation => ({
      what: `No server function module matches '${written}'`,
      why: `\`#server-functions/<path>\` resolves to a module inside '${folder}' that exports at least one \`define.function(...)\` (excluding \`_middleware\` files).`,
      fix: `Check that '${written.slice('#server-functions/'.length)}' exists in '${folder}' and exports a \`define.function(...)\`.`,
      code: 'AW-S016',
    });
    return { ok: false, error: await importError(explain, host, authoredModule(path), specifier), modules: build.modules };
  }
  return build;
}

/**
 * An error at the import of `specifier` in `path`'s authored text, or at the file when it isn't
 * found there. `specifier` is read from output, which may name a companion (`../db.aw.ts`) or add an
 * extension; the import as written (`../db`) is found and quoted instead.
 */
async function importError(
  explain: (specifier: string) => Explanation,
  host: ProjectHost,
  path: string,
  specifier: string,
): Promise<CompileError> {
  const authored = await host.readFile(path);
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const bare = specifier.replace(/\.[cm]?[jt]sx?$/, '').replace(/\.aw$/, '');
  const found = authored === undefined
    ? null
    : new RegExp(`["'](${escape(specifier)}|${escape(bare)}(?:\\.aw)?(?:\\.[cm]?[jt]sx?)?)["']`).exec(authored);
  if (authored === undefined || found === null) return new CompileError(explain(specifier), path);
  return CompileError.at(explain(found[1]!), path, authored, found.index, found[0].length);
}

/**
 * A client module that imports a module of the server folder by its path (`../server/db`), which
 * `#server/` would have refused: the import and the module making it. When only the folder's
 * module itself is found (an import the scan does not read), it is reported on its own. The
 * components of interactive server pages may be there; what they import may not, unless it is
 * another such component.
 */
function serverFolderImport(
  output: Readonly<Record<string, string>>,
  folder: string,
  browserComponents: ReadonlySet<string>,
  languages: readonly SourceLanguage[] | undefined,
): { importer: string; specifier: string; module: string } | null {
  // A component's companion output goes with it.
  const inFolder = new Set(Object.keys(output).filter((path) => path.startsWith(`${folder}/`) && !browserComponents.has(authoredModule(path))));
  if (inFolder.size === 0) return null;

  const extensions = languageExtensions(languages);
  for (const [path, code] of Object.entries(output)) {
    if (inFolder.has(path)) continue;
    for (const match of code.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)) {
      const specifier = match[1]!;
      const module = (importCandidates(specifier, path, extensions) ?? []).find((candidate) => inFolder.has(candidate));
      if (module !== undefined) return { importer: path, specifier, module };
    }
  }
  const first = [...inFolder][0]!;
  return { importer: first, specifier: first, module: first };
}

/**
 * The authored module of an output path: a companion output (`./db.aw.ts`, which holds the
 * module's state; `wiki/compiler/project.md`) is its module's (`./db.ts`).
 */
function authoredModule(path: string): string {
  return path.replace(/\.aw(\.[cm]?[jt]sx?)$/, '$1');
}

/**
 * Whether a module takes `serve` from `@auwla/server` (by name, as a namespace, or by
 * re-exporting it). Only those get the generated `serve()`: a module taking `createDefine` from
 * the package, such as the app's `define.ts`, keeps the package itself, since the generated module
 * imports every server function, and server functions import `define`; sending `define.ts` there
 * would make a cycle in which a function reads `define` before it is set. The old Vite plugin
 * decided the same way (`packages/vite/src/fullstack.ts`, `integratedServerImports`).
 */
async function importsServe(host: ProjectHost, importer: string, languages: readonly SourceLanguage[] | undefined): Promise<boolean> {
  const authored = await host.readFile(importer);
  if (authored === undefined) return false;
  const { text, lang } = moduleText(importer, authored, languages);
  const { program } = parse(text, { lang, sourceType: 'module' });
  for (const statement of program.body as Node[]) {
    if (is.ExportAllDeclaration(statement) && statement.source.value === '@auwla/server') return true;
    if ((is.ImportDeclaration(statement) || is.ExportNamedDeclaration(statement)) && statement.source?.value === '@auwla/server') {
      for (const specifier of statement.specifiers) {
        if (is.ImportNamespaceSpecifier(specifier)) return true;
        const name = is.ImportSpecifier(specifier) ? specifier.imported : is.ExportSpecifier(specifier) ? specifier.local : null;
        if (name !== null && (is.Identifier(name) ? name.name : String(name.value)) === 'serve') return true;
      }
    }
  }
  return false;
}

/** A folder as a project path, without a trailing slash. */
function folderPath(folder: string): string {
  return normalizeProjectPath(folder).replace(/\/+$/, '');
}
