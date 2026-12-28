/**
 * The Vite plugin over the compiler's applications (`wiki/compiler/project.md`, "Vite"). It only
 * connects the compiler's results to Vite (`wiki/rules.md`, rule 17).
 *
 * Vite only serves and bundles what the application gives: the client program to the `client`
 * environment, the server program to `ssr`. Collecting modules, `#server` boundaries, server
 * functions, the server entry's `serve()` and hydration are the application's
 * (`wiki/compiler/server.md`), so the Bun plugin and the command line do the same.
 *
 * - **Loading:** each module the program compiled is loaded from its output, with its source map;
 *   modules that exist only in the build (`./.auwla/…`, companion outputs) are resolved by
 *   probing a relative import as the compiler does.
 * - **Edits:** `hotUpdate` gives the edited file to the application, once per change for both
 *   environments, and invalidates exactly the outputs that changed in each. The page gets the
 *   browser's as soon as they compiled, and the server's program follows (`programs.ts`). A dev
 *   build is compiled with `hot`, so a module exporting only components replaces its live instances.
 * - **Errors** go to Vite with their file, line and column, and the edit that fixes them sends an
 *   update even when the output is the one before the error.
 * - **Delivery:** the server's document and files come from `virtual:auwla/integration`:
 *   Vite's transformed `index.html` and its middleware in development (`fullstack.ts`), and
 *   the compiler's delivery module for the built client after a build. The production server
 *   entry is the compiler's `hostEntryModule`; the native dev launcher is `dev.ts`, through `api`.
 */
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { loadUniversal, type UniversalIntegration } from './universal';
import { normalizePath, searchForWorkspaceRoot } from 'vite';
import { sendNodeResponse, toWebRequest } from '@auwla/adapters/node';
import type { BuildEnvironment, DevEnvironment, EnvironmentModuleNode, Plugin, ResolvedConfig, ViteBuilder, ViteDevServer } from 'vite';
import {
  BUILD_REPORT_FILE, buildReport, checkBudget, clearBuiltServer, createApplication, declarationFiles, deliveryModule, formatReport, formatWarning, hasWranglerConfig, hostEntryModule, importCandidates,
  initialPage, isSourcePath, isVercelRuntime, languageExtensions, nativePackages, normalizeProjectPath, pageFiles, projectPath, requireClientEntry,
  standaloneDeliveryModule, VERCEL_HANDLER, writeBuiltServer, writeCloudflareStaticOutput, writeLinkedTypes, writeVercelOutput, writeVercelStaticOutput,
  type ApplicationBuild, type ApplicationUpdate, type BundleFile, type ClientUpdate, type CompileError, type DeliveryOptions, type ProjectBuild,
  type SourceLanguage,
} from '@auwla/compiler';
import type { AuwlaViteOptions } from './options';
import {
  clientRootPlaceholder, configureDevelopmentDelivery, developmentIntegrationModule,
  integrationVirtualId, resolvedIntegrationVirtualId, productionEntryVirtualId, resolvedProductionEntryVirtualId,
  relocateClientRoot, type FullstackPluginApi,
} from './fullstack';
import { registerClientStyles } from './dev-assets';
import { longPath } from './paths';
import { viteHost, type ViteResolver } from './host';
import { openEditor, openEditorEndpoint } from './open-editor';
import { createPrograms, type Edit, type Programs } from './programs';
import { createServerFiles, hideServerFiles, refuseServerFile, type ServerFiles } from './server-files';

/** Packages whose subpaths share state: prebundling them would give the app a second copy. */
const STATEFUL_PACKAGES = ['@auwla/runtime', '@auwla/data', '@auwla/router', '@auwla/devtools', '@auwla/server'];

/**
 * What a built server imports from the framework, left as imports: installed where it runs, one copy
 * each. Vite bundles a linked package (a workspace's), so without naming them a build in this
 * repository ran on its own while a project installed from npm needed `node_modules`, and the
 * templates' tests could not see what deploying needs. Only these: a project's own linked packages
 * stay bundled, as Vite intends. The host adapters are bundled on purpose (`noExternal`).
 */
const FRAMEWORK_SERVER_PACKAGES = ['@auwla/runtime', '@auwla/data', '@auwla/router', '@auwla/server'];

/**
 * What `.auwla` files import without the author writing it (`@click.debounce(300)`). A browser gets
 * it as it is: found only when a page first uses a modifier, prebundling it would reload that page.
 * A server bundles it, so nothing the author never installed has to be there where it runs.
 */
const EVENTS_PACKAGE = '@auwla/events';

type Side = 'client' | 'server';

/** Where a budget error says the budget was written. */
const VITE_CONFIG_FILE = 'vite.config.ts';

export function auwla(options: AuwlaViteOptions): Plugin {
  const clientEntry = requireClientEntry(options, 'vite');
  const { serverEntry, server: serverFolder, runtime = 'bun' } = options;
  const vercel = isVercelRuntime(runtime);
  /**
   * The authoring syntaxes beyond `.auwla`: the options' own, and with `universal: true` the
   * universal components' (`@auwla/universal`), which `config` loads from the project.
   */
  let languages = options.languages;
  // Files a source language owns (`.auwla`) are compiled, resolved and hot-updated like `.tsx` ones.
  let extensions = languageExtensions(languages);
  /** `@auwla/universal`'s part of the build, with `universal: true` (`universal.ts`). */
  let universal: UniversalIntegration | undefined;

  let config: ResolvedConfig | undefined;
  let devServer: ViteDevServer | undefined;
  /** What the dev server keeps to itself, when the app has a server. */
  let serverFiles: ServerFiles | undefined;
  /** How the host resolves aliases: set by the hook that starts a build or an update. */
  let resolver: ViteResolver | null = null;
  /** What the dev server compiled last, and the edits since. */
  let programs: Programs | undefined;
  /** Each watcher event's edit, shared by the client and SSR hooks, and whether the page got it first. */
  const updates = new Map<string, { readonly edit: Edit; sentFirst: boolean }>();
  /** Environments whose last update failed: their next one must send an update. */
  const failedEnvironments = new Set<string>();
  /** The built client's delivery, set between the client and server builds of `buildApp`. */
  let productionDelivery: DeliveryOptions | undefined;
  /** The client's output folder relative to the server's, which each server chunk is pointed at. */
  let clientFolder = 'client';
  /** The stylesheets each lazily loaded route component's client chunk brings, and its scripts, by its key. */
  let clientRouteFiles: { readonly styles: Record<string, string[]>; readonly scripts: Record<string, string[]> } | undefined;
  /** The native packages the app depends on, found when Vite reads the config. */
  let nativeNames: readonly string[] = [];

  const api: FullstackPluginApi = {
    clientEntry,
    universal: options.universal === true,
    runtime,
    serverFolder,
    get languages() {
      return languages;
    },
    get serverEntry() {
      return serverEntry === undefined || config === undefined ? serverEntry : resolve(config.root, serverEntry);
    },
    nativeDevelopment: false,
    serverBehind: () => programs?.catchUp(),
    // The compiler builds on the first request; `types` asks for the build, whose declarations
    // `withDeclarations` writes.
    writeDeclarations: async () => {
      await built();
    },
  };

  function rootOf(): string {
    if (config === undefined) throw new Error('auwla: used before Vite resolved its config');
    return config.root;
  }

  /** The project path of a Vite id, whichever way its path was spelled. */
  function pathOf(id: string): string {
    return projectPath(rootOf(), longPath(cleanId(id)));
  }

  /** The file a project path names, as Vite writes ids. */
  function fileOf(path: string): string {
    return normalizePath(resolve(rootOf(), path));
  }

  function built(): Promise<ApplicationBuild> {
    return programsOf().built();
  }

  function programsOf(): Programs {
    if (programs === undefined) throw new Error('auwla: used before Vite resolved its config');
    return programs;
  }

  function programOf(environment: string): Promise<ProjectBuild | undefined> {
    return programsOf().program(sideOf(environment));
  }

  /** What follows each build or update: its warnings, its declarations, and the dev server's page styles. */
  async function afterBuild(build: ApplicationBuild): Promise<ApplicationBuild> {
    printWarnings(build);
    registerDevelopmentStyles(build);
    return withDeclarations(build);
  }

  /** The warnings printed for the last build, so an edit prints only those it brought. */
  let printedWarnings = new Set<string>();

  /** Compiler warnings from the client and server programs (`CompiledModules.warnings`). */
  function printWarnings(build: ApplicationBuild): void {
    const warnings = [
      ...(build.client.ok ? build.client.warnings ?? [] : []),
      ...(build.server?.ok ? build.server.warnings ?? [] : []),
    ];
    if (warnings.length === 0) {
      printedWarnings = new Set();
      return;
    }
    const lines = new Set(warnings.map(formatWarning));
    for (const line of lines) {
      if (!printedWarnings.has(line)) config?.logger.warn(line);
    }
    printedWarnings = lines;
  }

  /**
   * In development, a page the server renders links the client's stylesheets in its head, so it is
   * styled before any script runs (`dev-assets.ts`): the eager ones on every page, a route's own on
   * the pages of that route. The compiler lists them; a failed build keeps the last lists.
   */
  function registerDevelopmentStyles(build: ApplicationBuild): void {
    if (devServer === undefined || !build.client.ok) return;
    const routes = Object.entries(build.client.routeStylesheets ?? {})
      .map(([key, paths]) => [key, paths.map((path) => fileOf(path))] as const);
    registerClientStyles(devServer, build.client.stylesheets.map((path) => fileOf(path)), Object.fromEntries(routes));
  }

  /**
   * Writes the declarations the compiler made (`declarationFiles`): the per-module
   * `#server-functions/*` types, legacy `#server-functions`, route patterns, and request config.
   */
  async function withDeclarations(build: ApplicationBuild): Promise<ApplicationBuild> {
    const files = declarationFiles(build);
    for (const [path, text] of Object.entries(files)) {
      await writeGenerated(fileOf(path), text);
    }
    if (build.client.ok || build.server?.ok) {
      const keep = new Set(
        Object.entries(files)
          .filter(([, text]) => text !== null)
          .map(([path]) => normalizePath(fileOf(path))),
      );
      await pruneFunctionDeclarations(fileOf('./.auwla/functions'), keep);
    }
    return build;
  }

  /** Removes stale `.d.ts` files left under `.auwla/functions/` from modules deleted between runs. */
  async function pruneFunctionDeclarations(directory: string, keep: ReadonlySet<string>): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => null);
    if (entries === null) return;
    for (const entry of entries) {
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        await pruneFunctionDeclarations(full, keep);
      } else if (entry.name.endsWith('.d.ts') && !keep.has(normalizePath(full))) {
        await rm(full, { force: true });
      }
    }
  }

  /**
   * Writes a file the compiler generated, only when its text changed so watchers are not woken
   * for nothing; null removes it.
   */
  async function writeGenerated(file: string, text: string | null): Promise<void> {
    const previous = await readFile(file, 'utf8').catch(() => null);
    if (previous === text) return;
    if (text === null) {
      await rm(file, { force: true });
      return;
    }
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }

  /** Resolution through a hook's plugin context, past this plugin. */
  function contextResolver(context: { resolve: (id: string, importer?: string, options?: { skipSelf?: boolean }) => Promise<{ id: string } | null> }): ViteResolver {
    return async (specifier, importer) => (await context.resolve(specifier, importer, { skipSelf: true }))?.id ?? null;
  }

  /** Resolution through an environment, for `hotUpdate`, which has no plugin context to resolve with. */
  function environmentResolver(environment: DevEnvironment): ViteResolver {
    return async (specifier, importer) => {
      const self = config?.plugins.filter((plugin) => plugin.name === 'auwla') ?? [];
      const resolved = await environment.pluginContainer.resolveId(specifier, importer, {
        skipCalls: self.map((plugin) => ({ id: specifier, importer, plugin })),
      });
      return resolved?.id ?? null;
    };
  }

  /** The modules of each edited output, invalidated, for Vite to send or reload. */
  function invalidate(environment: DevEnvironment, paths: Iterable<string>, timestamp: number): EnvironmentModuleNode[] {
    const seen = new Set<EnvironmentModuleNode>();
    const modules: EnvironmentModuleNode[] = [];
    for (const path of paths) {
      for (const module of environment.moduleGraph.getModulesByFile(fileOf(path)) ?? []) {
        environment.moduleGraph.invalidateModule(module, seen, timestamp, true);
        modules.push(module);
      }
    }
    return modules;
  }

  /** Whether an edit to this project path can change the application. */
  async function concerns(path: string, type: 'create' | 'update' | 'delete'): Promise<boolean> {
    if (!isSourcePath(path, languages) || path.includes('/node_modules/')) return false;
    // A new or deleted file can change where any import points.
    if (type !== 'update') return true;
    if (serverFolder !== undefined && path.startsWith(`${normalizeProjectPath(serverFolder)}/`)) return true;
    return programsOf().reads(path);
  }

  /**
   * Whether the page may have this edit before the server's program is compiled (`programs.ts`):
   * the browser's program changed and compiled, the dev server runs the server itself and can be
   * told later, and no error is on the page that the server's half may keep there.
   */
  function goesFirst(update: ClientUpdate, type: 'create' | 'update' | 'delete'): boolean {
    return api.serverChanged !== undefined && type === 'update' && failedEnvironments.size === 0
      && update.build.ok && update.changed.length > 0;
  }

  /** The server's half of an edit the page already has. */
  function serverCompiled(update: ApplicationUpdate, timestamp: number): void {
    const server = update.build.server;
    if (server === undefined || devServer === undefined) return;
    const { client, ssr } = devServer.environments;
    tellServerBuild(server);
    if (!server.ok) {
      failedEnvironments.add('ssr');
      showServerError(client, server.error);
      return;
    }
    // An error this half brought, corrected by a later edit the page also had first. An update
    // without modules only takes Vite's overlay away.
    if (failedEnvironments.size > 0) {
      failedEnvironments.clear();
      client.hot.send({ type: 'update', updates: [] });
    }
    const changed = [...update.server?.changed ?? [], ...update.server?.removed ?? []];
    if (changed.length > 0 && ssr !== undefined) api.serverChanged?.(invalidate(ssr, changed, timestamp), timestamp);
  }

  function tellServerBuild(server: ProjectBuild | undefined): void {
    api.serverBuildFailed?.(server?.ok === false ? viteError(server.error, fileOf(server.error.path)) : undefined);
  }

  /**
   * A server-only file broke (a server function, a page it renders): the browser's own build is
   * fine, but the overlay is where the developer looks. The open page keeps working; the fix
   * reloads it, through the recovery in `hotUpdate`.
   */
  function showServerError(client: DevEnvironment, error: CompileError): void {
    failedEnvironments.add(client.name);
    const failure = viteError(error, fileOf(error.path));
    client.hot.send({ type: 'error', err: {
      message: failure.message, stack: '', id: failure.id, plugin: 'auwla',
      ...(failure.loc === undefined ? {} : { loc: failure.loc }),
    } });
  }

  /**
   * The web build: the client, then the server with the built client's delivery, and the host's
   * output (Vercel's, Cloudflare's static files, or the built server's).
   */
  async function buildWeb(builder: ViteBuilder, client: BuildEnvironment): Promise<void> {
    await clearBuiltServer(client.config.root);
    await builder.build(client);
    const clientDirectory = resolve(client.config.root, client.config.build.outDir);
    if (serverEntry === undefined) {
      if (vercel) {
        const output = await writeVercelStaticOutput({
          root: client.config.root,
          clientDirectory,
          base: client.config.base,
        });
        client.config.logger.info(`auwla: wrote ${output}`);
      } else if (runtime === 'cloudflare' && !hasWranglerConfig(client.config.root)) {
        const output = await writeCloudflareStaticOutput({
          root: client.config.root,
          clientDirectory,
        });
        client.config.logger.info(`auwla: wrote ${output}`);
      }
      return;
    }
    const ssr = builder.environments.ssr;
    if (ssr === undefined) throw new Error('auwla: missing server build environment');
    const serverDirectory = resolve(ssr.config.root, ssr.config.build.outDir);
    clientFolder = relative(serverDirectory, clientDirectory).replaceAll('\\', '/');
    productionDelivery = {
      runtime,
      document: await readFile(join(clientDirectory, 'index.html'), 'utf8'),
      files: await filesUnder(clientDirectory),
      base: client.config.base,
      assetsDir: client.config.build.assetsDir,
      // Where each server chunk lands is known only when it renders (`renderChunk`).
      clientRoot: clientRootPlaceholder,
      ...(api.cloudflareAssetsBinding === undefined ? {} : { assetsBinding: api.cloudflareAssetsBinding }),
      ...(clientRouteFiles === undefined ? {} : { routeStyles: clientRouteFiles.styles, routeScripts: clientRouteFiles.scripts }),
    };
    await builder.build(ssr);
    if (vercel) {
      const output = await writeVercelOutput({
        root: ssr.config.root,
        runtime,
        clientDirectory,
        serverDirectory,
        base: client.config.base,
      });
      ssr.config.logger.info(`auwla: wrote ${output}`);
    } else if (runtime !== 'cloudflare') {
      await writeBuiltServer(ssr.config.root, runtime, join(serverDirectory, 'server.js'));
    }
  }

  const plugin: Plugin = {
    name: 'auwla',
    enforce: 'pre',
    api,

    async config(userConfig, { command }) {
      const fullstack = serverEntry !== undefined && userConfig.build?.ssr === undefined;
      // The project compiles native packages as its own source (the compiler, `packages/native.ts`).
      // Prebundling one would give the app a second copy of its state, and a server external would
      // run its uncompiled source; a linked one may live outside the root, which the dev server
      // must be allowed to serve. TypeScript finds a linked one's imports through files written here.
      const root = resolve(userConfig.root ?? process.cwd());
      // `universal: true`: the universal components join the app's languages, from the project's
      // own `@auwla/universal`.
      if (options.universal === true && universal === undefined) {
        universal = await loadUniversal(root);
        languages = [...(options.languages ?? []), universal.webLanguage];
        extensions = languageExtensions(languages);
      }
      const native = nativePackages(root);
      const linkedDirectories = [...native.linkedDirectories];
      nativeNames = native.names;
      writeLinkedTypes(native.linkedImports);
      return {
        server: {
          ...(linkedDirectories.length === 0 ? {} : {
            fs: { allow: [searchForWorkspaceRoot(root), ...linkedDirectories] },
          }),
          // What the native builds write, which the app does not read, so the dev server does not
          // watch it: `.auwla/android/` holds thousands of Gradle's files, and `auwla android
          // --watch` empties the others for each build, which Windows refuses for a watched folder.
          //
          // Each pattern names the folder as well as what is in it: `native*/**` alone leaves the
          // folder itself watched. A build deletes that folder, and Windows then reports a change of
          // the deleted folder without end, which kept a processor core busy until the server ended.
          ...(options.universal === true ? {
            watch: { ignored: ['**/.auwla/android{,/**}', '**/.auwla/native*{,/**}', '**/dist/native*{,/**}'] },
          } : {}),
        },
        ...(nativeNames.length === 0 ? {} : { ssr: { noExternal: [...nativeNames] } }),
        ...(serverEntry === undefined ? {} : { appType: 'custom' as const }),
        ...(!fullstack ? {} : {
          builder: { sharedPlugins: true, ...(runtime === 'cloudflare' ? { buildApp: async () => {} } : {}) },
          environments: {
            client: { build: { outDir: 'dist/client' } },
            ...(runtime === 'cloudflare' ? {} : {
              ssr: {
                resolve: vercel && command === 'build' ? { noExternal: true } : {
                  noExternal: ['@auwla/adapters', EVENTS_PACKAGE],
                  // A native package is compiled as source, so it is never an import.
                  external: FRAMEWORK_SERVER_PACKAGES.filter(name => !nativeNames.includes(name)),
                },
                build: {
                  outDir: vercel ? 'dist/vercel' : 'dist',
                  ssr: true,
                  copyPublicDir: false,
                  emptyOutDir: vercel,
                  rollupOptions: {
                    input: productionEntryVirtualId,
                    output: vercel
                      ? { entryFileNames: VERCEL_HANDLER, chunkFileNames: '[name]-[hash].mjs' }
                      : { entryFileNames: 'server.js' },
                  },
                },
              },
            }),
          },
        }),
        optimizeDeps: { exclude: [...STATEFUL_PACKAGES, EVENTS_PACKAGE, ...nativeNames] },
      };
    },

    configEnvironment(name) {
      if (name !== 'client' && name !== 'ssr') return;
      // Scan authored JSX without a React runtime import: this plugin compiles it.
      return { optimizeDeps: { exclude: [...STATEFUL_PACKAGES, EVENTS_PACKAGE, ...nativeNames], rolldownOptions: { transform: { jsx: 'preserve' as const } } } };
    },

    applyToEnvironment(environment) {
      return environment.name === 'client' || environment.name === 'ssr';
    },

    configResolved(resolved) {
      config = resolved;
      const application = createApplication({
        ...compileOptions(options),
        ...(languages === undefined ? {} : { languages }),
        // Vite's `base`, when it is a path: the router reads routes below it and links carry it.
        // A full URL (a CDN) or `./` only places assets.
        ...(resolved.base.startsWith('/') && resolved.base !== '/' ? { base: resolved.base } : {}),
        sourceMaps: true,
        hot: resolved.command === 'serve',
        client: normalizeProjectPath(clientEntry),
        ...(serverEntry === undefined ? {} : {
          server: {
            entry: normalizeProjectPath(serverEntry),
            ...(serverFolder === undefined ? {} : { folder: normalizeProjectPath(serverFolder) }),
            delivery: integrationVirtualId,
            runtime,
          },
        }),
        host: viteHost(resolved.root, () => resolver, languages, resolved.cacheDir),
      });
      programs = createPrograms(application, {
        afterBuild,
        serverCompiled,
        failed: (error) => resolved.logger.error(`auwla: the server's program could not be compiled: ${String(error)}`),
      });
    },

    configureServer(server) {
      devServer = server;
      api.openEditor = openEditor({
        root: server.config.root,
        async modules() {
          const client = await programOf('client');
          return new Set(client?.ok ? Object.keys(client.authoredLengths) : []);
        },
        launcher() {
          const url = server.resolvedUrls?.local[0];
          return url === undefined ? undefined : new URL('./__open-in-editor', url);
        },
      });
      if (serverEntry !== undefined) {
        const { root, environments } = server.config;
        serverFiles = createServerFiles(server, {
          entry: resolve(root, serverEntry),
          folders: [
            ...(serverFolder === undefined ? [] : [resolve(root, serverFolder)]),
            // The last build's server, which holds the same code.
            resolve(root, environments.ssr!.build.outDir),
            resolve(root, '.vercel'),
          ],
          builtClient: resolve(root, environments.client!.build.outDir),
          async browserFiles() {
            const client = await programOf('client');
            return new Set(client?.ok ? Object.keys(client.authoredLengths).map(fileOf) : []);
          },
        });
        server.middlewares.use(hideServerFiles(server, serverFiles));
      }
      const handleEditor = api.openEditor;
      server.middlewares.use(openEditorEndpoint, async (request, response, next) => {
        try {
          await sendNodeResponse(await handleEditor(toWebRequest(request)), response);
        } catch (error) {
          next(error);
        }
      });
      if (serverEntry !== undefined) configureDevelopmentDelivery(server);
    },

    async buildApp(builder) {
      const client = builder.environments.client;
      if (client === undefined) throw new Error('auwla: missing client build environment');
      await buildWeb(builder, client);
      // With `universal: true`, the app's Lynx bundle comes after the web build, from the same
      // files (`@auwla/universal`, `native-build.ts`).
      if (universal !== undefined) {
        const native = await universal.buildNative({
          root: client.config.root,
          clientEntry,
          ...(serverEntry === undefined ? {} : {
            server: { entry: serverEntry, ...(serverFolder === undefined ? {} : { folder: serverFolder }) },
          }),
          outDir: 'dist/native',
        });
        client.config.logger.info(`auwla: wrote ${relative(client.config.root, native.bundle).replaceAll('\\', '/')}`);
      }
    },

    buildStart() {
      // Each environment's `vite build`, and each dev server, compiles anew, resolving through
      // its own context.
      programs?.restart();
      resolver = contextResolver(this);
    },

    async resolveId(id, importer, resolveOptions) {
      // The dependency scan reads authored files. Waiting for the build here would deadlock: the
      // build resolves packages, which waits for the scan. (Vite passes `scan` to plugins without
      // typing it.)
      if ((resolveOptions as { scan?: boolean }).scan === true) return null;
      if (id === integrationVirtualId && serverEntry !== undefined) return resolvedIntegrationVirtualId;
      if (id === productionEntryVirtualId && serverEntry !== undefined) return resolvedProductionEntryVirtualId;
      const filename = cleanId(id);
      if (config?.command === 'serve' && filename.endsWith('.css') && isAbsolute(filename)) {
        // Direct SSR stylesheet links can arrive before Vite has seen their JS importer.
        resolver ??= contextResolver(this);
        const program = await programOf(this.environment.name);
        if (!program?.ok) return null;
        const candidates = [pathOf(filename)];
        if (filename.startsWith('/')) candidates.push(pathOf(fileOf('.' + filename)));
        const found = candidates.find(path => program.css?.[path] !== undefined);
        return found === undefined ? null : fileOf(found) + id.slice(filename.length);
      }
      if (importer === undefined || !id.startsWith('.') || importer.startsWith('\0')) return null;

      // A relative import from a compiled module may name one that exists only in the build.
      resolver ??= contextResolver(this);
      const program = await programOf(this.environment.name);
      if (program === undefined || !program.ok) return null;
      const from = pathOf(importer);
      // A static page links its CSS directly from HTML after its script is removed.
      // That importer is not a compiled module, but its generated CSS still is ours.
      const found = (importCandidates(id, from, extensions) ?? []).find((candidate) => {
        if (program.css?.[candidate] !== undefined) return true;
        return program.output[from] !== undefined && program.output[candidate] !== undefined;
      });
      return found === undefined ? null : fileOf(found);
    },

    async load(id) {
      if (id === resolvedIntegrationVirtualId) {
        let code: string;
        if (productionDelivery !== undefined) code = deliveryModule(productionDelivery);
        else if (devServer !== undefined) code = developmentIntegrationModule(devServer, runtime, api.cloudflareAssetsBinding);
        // A server built on its own: the compiler's delivery with no page and no files.
        else code = standaloneDeliveryModule();
        return { code, map: { mappings: '' } };
      }
      if (id === resolvedProductionEntryVirtualId) {
        // The Cloudflare plugin uses the application entry directly.
        if (runtime === 'cloudflare') return null;
        return { code: hostEntryModule(runtime, api.serverEntry!), map: { mappings: '' } };
      }
      // Vitest runs tests of the browser's code in this environment, and those may import the server's.
      const forBrowser = config?.command === 'serve' && this.environment.name === 'client' && process.env.VITEST === undefined;
      if (serverFiles !== undefined && forBrowser && !id.startsWith('\0')) {
        const file = cleanId(id);
        if (await serverFiles.withheld(file)) throw refuseServerFile(file);
      }
      const cssAsset = cleanId(id).endsWith('.css');
      if (id.startsWith('\0') || (!cssAsset && (id.includes('?') || !isSourcePath(id, languages)))) return null;

      resolver ??= contextResolver(this);
      const program = await programOf(this.environment.name);
      if (program === undefined) return null;
      const path = pathOf(id);
      if (!program.ok) {
        // A program that reached no module (its entry has no file) owns every module asked for:
        // passing one on would leave it to Vite's own JSX transform, which asks for React.
        if (program.modules.includes(path) || program.modules.length === 0) {
          this.error(viteError(program.error, fileOf(program.error.path)));
        }
        return null;
      }
      if (cssAsset) {
        const css = program.css?.[path];
        if (css !== undefined) {
          for (const dependency of program.modules) {
            if (program.output[dependency] === undefined) {
              this.addWatchFile(fileOf(dependency));
            }
          }
        }
        return css === undefined ? null : { code: css, map: { mappings: '' } };
      }
      const code = program.output[path];
      if (code === undefined) return null;
      const map = program.maps?.[path];
      // A linked companion is virtual. Watch the authored files from the compiler's map.
      for (const source of map?.sources ?? [path]) {
        if (source.startsWith('../') && program.modules.includes(source)) {
          this.addWatchFile(fileOf(source));
        }
      }
      if (map === undefined) return { code, map: null };
      // The compiler names sources by project path; Vite expects files, which it makes relative to
      // the module, so the browser finds each beside the module's URL. Its map type has mutable arrays.
      return {
        code,
        map: { ...map, sources: map.sources.map((source) => fileOf(source)), names: [...map.names], sourcesContent: [...(map.sourcesContent ?? [])] },
      };
    },

    transformIndexHtml: {
      order: 'pre',
      async handler(html, context) {
        // A page that cannot change ships as its HTML, with no script (`project/page.ts`). Only
        // in a build: a dev server keeps the program, for hot updates. With a server, the server
        // renders the page.
        if (config?.command !== 'build' || serverEntry !== undefined) return html;
        const build = await built();
        if (!build.client.ok) return html;
        return initialPage(html, pathOf(context.filename), build.client) ?? html;
      },
    },

    /**
     * A route component that loads with its route has a chunk of its own, which brings its
     * stylesheets only when it runs, and which the browser asks for only then. The server links
     * both on a page it renders (`@auwla/server`, `route-styles.ts`): here each chunk's files are
     * found, with those of the chunks it imports, under the key the compiler gave the component.
     */
    async generateBundle(_options, bundle) {
      if (this.environment.name !== 'client' || serverEntry === undefined) return;
      const build = await built();
      const components = build.client.ok ? build.client.routeComponents : undefined;
      if (components === undefined) return;

      const chunks = Object.values(bundle).filter((output) => output.type === 'chunk');
      const styles: Record<string, string[]> = {};
      const scripts: Record<string, string[]> = {};
      for (const [key, module] of Object.entries(components)) {
        const file = fileOf(module);
        const chunk = chunks.find((candidate) => candidate.facadeModuleId !== null && normalizePath(candidate.facadeModuleId) === file);
        if (chunk === undefined) continue;
        const files = chunkFiles(chunk, chunks);
        const hrefs = (names: readonly string[]): string[] => names.map((fileName) => `${config!.base}${fileName}`);
        scripts[key] = hrefs(files.scripts);
        if (files.styles.length > 0) styles[key] = hrefs(files.styles);
      }
      clientRouteFiles = { styles, scripts };
    },

    /**
     * The build report of the browser build (`@auwla/compiler`, `project/report.ts`): printed,
     * written to `.auwla/build-report.json`, and checked against `budget`. After writing, when the
     * bundle holds the page too. Vite says what each chunk imports and holds; the compiler does
     * the rest, as for every tool.
     */
    async writeBundle(_options, bundle) {
      if (this.environment.name !== 'client' || config?.command !== 'build') return;
      const build = await built();
      const program = build.client;
      if (!program.ok) return;

      const idOf = (id: string): string => {
        if (id.startsWith('\0')) return id;
        const path = pathOf(id);
        return program.output[path] !== undefined ? path : longPath(cleanId(id));
      };
      const files: BundleFile[] = Object.values(bundle).map((output) => output.type === 'asset'
        ? { file: output.fileName, contents: output.source }
        : {
          file: output.fileName,
          contents: output.code,
          imports: output.imports,
          dynamicImports: output.dynamicImports,
          css: [...(output as BundleChunk).viteMetadata?.importedCss ?? []],
          modules: Object.entries(output.modules).map(([id, module]) => ({ id: idOf(id), bytes: module.renderedLength })),
        });
      const page = Object.values(bundle).find((output) => output.type === 'asset' && output.fileName.endsWith('.html'));
      const initial = page?.type === 'asset'
        // `base` may be a CDN's full address: the page names the build's files under it.
        ? pageFiles(String(page.source), config.base)
        : Object.values(bundle).filter((output) => output.type === 'chunk' && output.isEntry).map((output) => output.fileName);

      const report = buildReport({ files, initial, project: program });
      for (const line of formatReport(report)) config.logger.info(line);
      const file = resolve(config.root, BUILD_REPORT_FILE);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);

      const over = options.budget === undefined ? null : checkBudget(report, options.budget, VITE_CONFIG_FILE);
      if (over !== null) this.error(over.message);
    },

    renderChunk(code, chunk) {
      if (productionDelivery === undefined || this.environment.name !== 'ssr') return null;
      return relocateClientRoot(code, chunk.fileName, clientFolder) ?? null;
    },

    async hotUpdate(update) {
      if (programs === undefined || !programs.started) return;
      const environment = this.environment.name;
      const path = pathOf(update.file);
      const key = `${update.timestamp}\0${path}`;
      let shared = updates.get(key);
      if (shared === undefined) {
        // A build that threw left nothing to update: the next request builds.
        if (!await concerns(path, update.type).catch(() => false)) return;
        resolver = environmentResolver(this.environment);
        shared = { edit: programs.edit([path]), sentFirst: false };
        updates.set(key, shared);
      }

      // Vite runs the client hook before SSR for each change, but another save can run
      // between them. The compiler only reports each output diff once.
      if (environment === 'ssr') updates.delete(key);
      const { edit } = shared;
      if (sideOf(environment) === 'client') {
        const client = await edit.client;
        if (goesFirst(client, update.type)) {
          shared.sentFirst = true;
          programs.sendFirst(edit, update.timestamp);
          return invalidate(this.environment, [...client.changed, ...client.removed], update.timestamp);
        }
      }
      // The server's program tells its own changes once it is compiled (`serverCompiled`).
      if (shared.sentFirst) return [];

      const result = await programs.complete(edit);
      const serverProgram = result.build.server;
      // Before either environment reacts: a page that reloads after a fix must not meet the
      // error the server build just cleared.
      tellServerBuild(serverProgram);
      const program = sideOf(environment) === 'server' ? serverProgram : result.build.client;
      if (program === undefined) return [];
      if (!program.ok) {
        failedEnvironments.add(environment);
        throw viteError(program.error, fileOf(program.error.path));
      }
      if (sideOf(environment) === 'client' && serverProgram?.ok === false) {
        showServerError(this.environment, serverProgram.error);
        return [];
      }

      const side = sideOf(environment) === 'server' ? result.server : result.client;
      const changed = new Set(side?.changed ?? []);
      // A module the build no longer reaches, or a deleted file, must not keep its last transform:
      // the next import of an importer would still find it there and succeed.
      for (const module of side?.removed ?? []) changed.add(module);
      if (update.type === 'delete') changed.add(path);
      // The fix can compile to the output before the error, which still must clear Vite's overlay.
      if (failedEnvironments.delete(environment)) {
        const styleOnly = program.modules.includes(path) && program.output[path] === undefined;
        let recovered: readonly string[];
        if (styleOnly) {
          recovered = Object.keys(program.css ?? {});
        } else if (program.output[path] !== undefined) {
          recovered = [path];
        } else {
          recovered = Object.keys(program.output);
        }
        for (const module of recovered) {
          changed.add(module);
        }
      }
      return invalidate(this.environment, changed, update.timestamp);
    },
  };
  return plugin;
}

type BundleChunk = { readonly fileName: string; readonly imports: readonly string[]; readonly viteMetadata?: { readonly importedCss: ReadonlySet<string> } };

/** A chunk's script and CSS files, and those of the chunks it imports statically, once each. */
function chunkFiles(chunk: BundleChunk, chunks: readonly BundleChunk[]): { readonly scripts: readonly string[]; readonly styles: readonly string[] } {
  const styles: string[] = [];
  const seen = new Set<string>();
  const visit = (current: BundleChunk): void => {
    if (seen.has(current.fileName)) return;
    seen.add(current.fileName);
    for (const css of current.viteMetadata?.importedCss ?? []) {
      if (!styles.includes(css)) styles.push(css);
    }
    for (const imported of current.imports) {
      const next = chunks.find((candidate) => candidate.fileName === imported);
      if (next !== undefined) visit(next);
    }
  };
  visit(chunk);
  return { scripts: [...seen], styles };
}

function sideOf(environment: string): Side {
  return environment === 'ssr' ? 'server' : 'client';
}

/** The compiler options the Vite options carry; the compiler ignores the old compiler's others. */
function compileOptions(options: AuwlaViteOptions): {
  runtimePath?: string;
  languages?: readonly SourceLanguage[];
  plain?: readonly string[];
} {
  return {
    ...(options.runtimePath === undefined ? {} : { runtimePath: options.runtimePath }),
    ...(options.languages === undefined ? {} : { languages: options.languages }),
    ...(options.plain === undefined ? {} : { plain: options.plain }),
  };
}

function cleanId(id: string): string {
  return id.replace(/[?#].*$/, '');
}

/**
 * A compile error as Vite reports one: its message, file, line and column. The mistake is in the
 * author's file, which Vite shows with its code frame, so the stack names none of the plugin's own
 * frames (`at load (…/vite/dist/index.js)`), which say nothing about it.
 */
/**
 * Vite's overlay shows `message`, and under it a `frame` when there is one. The compiler's message
 * already quotes the line with the spot marked (`CompileError`), so no `frame` is given: it would
 * show the same line twice.
 */
function viteError(error: CompileError, file: string): Error & { id: string; loc?: { file: string; line: number; column: number } } {
  const reported = new Error(error.message);
  reported.stack = `Error: ${error.message}`;
  return Object.assign(reported, {
    id: file,
    ...(error.line === undefined ? {} : { loc: { file, line: error.line, column: error.column ?? 0 } }),
  });
}

async function filesUnder(directory: string, prefix = ''): Promise<string[]> {
  const files: string[] = [];
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const name = prefix + item.name;
    if (item.isDirectory()) files.push(...await filesUnder(join(directory, item.name), `${name}/`));
    else if (item.isFile()) files.push(name);
  }
  return files;
}
