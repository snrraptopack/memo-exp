/**
 * A Bun plugin over an application (`wiki/compiler/project.md`, "Bun"): `Bun.build` and Bun's
 * runtime load the app compiled, its client or its server, without Vite.
 *
 * ```ts
 * await Bun.build({ entrypoints: ['./src/main.ts'], plugins: [auwla({ client: './src/main.ts' })] });
 * await Bun.build({
 *   entrypoints: ['./server.ts'], target: 'bun',
 *   plugins: [auwla({ client: './src/main.ts', server: { entry: './server.ts', folder: './server' }, target: 'server', delivery })],
 * });
 * ```
 *
 * The first module Bun loads builds the application once; every other module comes from that
 * build. `Bun.build` starts a new build each time (`onStart`). Modules that exist only in the build
 * (companion outputs, `.auwla/` generated modules) are resolved by the plugin; a module the
 * program does not reach (a package, a stylesheet) is left to Bun.
 */
import type { BunPlugin } from 'bun';
import { resolve } from 'node:path';
import { formatWarning } from '../core/diagnostics';
import { languageExtensions } from '../core/parse/languages';
import { importCandidates } from '../core/resolve/imports';
import type { CompileModulesOptions } from '../options';
import type { SourceMap } from '../core/emit/source-map';
import { createApplication, type Application, type ApplicationBuild, type ServerOptions } from '../server/application';
import { fileSystemHost, normalizeProjectPath, projectPath, type ProjectHost } from './host';
import { hostEntryModule, isVercelRuntime } from '../server/delivery';
import type { ProjectBuild } from './project';
import { initialPage } from './page';
import { SETUP_ERRORS, requireClientEntry } from './setup-errors';

export interface BunPluginOptions extends CompileModulesOptions {
  /** The browser's entry, relative to `root`. */
  readonly client: string;
  /** The server, for an application rendered on the server (`wiki/compiler/server.md`). */
  readonly server?: ServerOptions;
  /** Which program Bun is building. Default `client`. */
  readonly target?: 'client' | 'server';
  /**
   * For a server build: the source of the module that gives the page's document and its assets
   * (`document(request)`, `assets(request)`), served as `./.auwla/delivery.ts`. The command
   * line writes one for the built client (`cli.ts`).
   */
  readonly delivery?: string;
  /** The folder project paths are relative to. Default: the working directory. */
  readonly root?: string;
  /** Files or folders excluded from reactive compilation (`['src/visual', 'src/ambience.ts']`). */
  readonly plain?: readonly string[];
}

const DELIVERY = './.auwla/delivery.ts';
// Bun opens an entry's parent before running resolution hooks, so keep the virtual entry at root.
export const HOST_ENTRY = './.auwla-host-entry.ts';
export const VERCEL_ENTRY = './.auwla-vercel-entry.ts';
const SOURCE = /\.[cm]?[jt]sx?$/;
/** Program builds whose warnings were printed. */
const warned = new WeakSet<ProjectBuild>();

export function auwla(options: BunPluginOptions): BunPlugin {
  requireClientEntry(options, 'bun');
  const { target = 'client', ...shared } = options;
  // Each `Bun.build` this plugin serves compiles the app again, so a watching build sees edits.
  return auwlaApplication(shared).plugin(target, { rebuildOnStart: true });
}

/** One application for several Bun builds (`auwlaApplication`). */
export interface BunApplication {
  /** The application's build: made once, then shared by every plugin of this application. */
  build(): Promise<ApplicationBuild>;
  /**
   * Compiles the app again, for the builds that follow. Given the files that changed (paths
   * relative to `root`), it reads only those again; without them, it reads every file again.
   */
  rebuild(changed?: readonly string[]): Promise<ApplicationBuild>;
  /** A plugin serving one of the application's programs from its shared build. */
  plugin(target?: 'client' | 'server', options?: { readonly rebuildOnStart?: boolean }): BunPlugin;
}

/**
 * One application for several `Bun.build`s of the same app, compiled once: its client and its
 * server, and whatever the caller reads from the build itself (`declarations`). Each `auwla`
 * plugin builds an application of its own, both programs included, so a client build, a server
 * build and the declarations made separately compile the app three times.
 *
 * ```ts
 * const app = auwlaApplication({ client: './src/App.auwla', server, delivery, languages });
 * const { declarations } = await app.build();
 * await Bun.build({ entrypoints: ['./src/App.auwla'], plugins: [app.plugin('client')] });
 * await Bun.build({ entrypoints: ['./server.ts'], target: 'bun', plugins: [app.plugin('server')] });
 * ```
 *
 * The delivery module is the server program's alone, so one application with it serves both.
 * Its plugins never compile again by themselves; `rebuild()` does. A watching tool passes the
 * files that changed (`rebuild(['./src/App.tsx'])`), so only those are read again.
 */
export function auwlaApplication(options: Omit<BunPluginOptions, 'target'>): BunApplication {
  const client = requireClientEntry(options, 'bun');
  const { server, delivery, root = process.cwd(), ...compile } = options;
  // Modules a source language owns (`.auwla`) load from the build like `.tsx` ones (`core/parse/languages.ts`).
  const extensions = languageExtensions(compile.languages);
  const source = extensions.length === 0 ? SOURCE : new RegExp(`${SOURCE.source}|(?:${extensions.map(escapeRegExp).join('|')})$`);
  const create = (): Application => createApplication({
    ...compile,
    sourceMaps: true,
    client,
    ...(server === undefined ? {} : { server: delivery === undefined ? server : { ...server, delivery: DELIVERY } }),
    host: withDelivery(fileSystemHost(root), delivery),
  });

  // An application keeps the modules it has read and reads one again only when an update names
  // it (`project.ts`), so building it again alone would serve the old sources.
  let application = create();
  // The build, made on first use and kept until reset.
  let current: Promise<ApplicationBuild> | null = null;
  const build = (): Promise<ApplicationBuild> => (current ??= application.build());
  /** Drops the build and every module read: the next build reads the whole app again. */
  const reset = (): void => {
    application = create();
    current = null;
  };

  return {
    build,
    rebuild: (changed) => {
      if (changed === undefined) {
        reset();
        return build();
      }
      // After the build in progress, if any, so the two never read modules at the same time.
      // A failed build is reported to whoever waited on it; this one goes ahead either way.
      const previous = current ?? Promise.resolve();
      const update = (): Promise<ApplicationBuild> => application.update(changed.map(normalizeProjectPath)).then((result) => result.build);
      const next = previous.then(update, update);
      current = next;
      return next;
    },
    plugin: (target = 'client', pluginOptions = {}) => programPlugin({
      target, server, root, extensions, source, build, reset, rebuildOnStart: pluginOptions.rebuildOnStart === true,
    }),
  };
}

/** What a plugin over one program of an application needs. */
interface ProgramPluginContext {
  readonly target: 'client' | 'server';
  readonly server: ServerOptions | undefined;
  readonly root: string;
  readonly extensions: readonly string[];
  /** The modules this plugin loads: scripts, and the source languages' files. */
  readonly source: RegExp;
  readonly build: () => Promise<ApplicationBuild>;
  /** Drops the build and the modules read, so the next module loaded compiles the app again from disk. */
  readonly reset: () => void;
  /** Compile again when a `Bun.build` starts (`auwla`), rather than share one build. */
  readonly rebuildOnStart: boolean;
}

function programPlugin(context: ProgramPluginContext): BunPlugin {
  const { target, server, root, extensions, source } = context;
  return {
    name: 'auwla',
    setup(build) {
      const compiled = async (): Promise<ProjectBuild> => {
        const result = await context.build();
        const program = target === 'server' ? result.server : result.client;
        if (program === undefined) throw SETUP_ERRORS.serverBuildWithoutServer();
        // Every module loaded asks for the build; its warnings are printed once.
        if (program.ok && program.warnings !== undefined && !warned.has(program)) {
          warned.add(program);
          for (const warning of program.warnings) console.warn(formatWarning(warning));
        }
        return program;
      };

      // Runtime plugins (`Bun.plugin`) have no build to start; they build once.
      if (context.rebuildOnStart) {
        build.onStart?.(context.reset);
      }

      const runtime = server?.runtime;
      if (target === 'server' && server !== undefined && runtime !== undefined && runtime !== 'cloudflare') {
        const entries = new Set([resolve(root, HOST_ENTRY)]);
        if (isVercelRuntime(runtime)) {
          entries.add(resolve(root, VERCEL_ENTRY));
        }
        const backend = resolve(root, server.entry).replaceAll('\\', '/');
        const filter = /\.auwla-(?:host|vercel)-entry\.ts$/;
        build.onResolve({ filter }, (args) => {
          const entry = resolve(root, args.path);
          if (args.kind === 'entry-point-build' && entries.has(entry)) {
            return { path: entry };
          }
          return undefined;
        });
        build.onLoad({ filter }, (args) => {
          if (entries.has(args.path)) {
            return { loader: 'js', contents: hostEntryModule(runtime, backend) };
          }
          return undefined;
        });
      }

      // A relative import of a module that exists only in the build.
      // Probed as the compiler probes, since generated imports leave out the extension.
      build.onResolve({ filter: /^\.\.?\// }, async (args) => {
        if (args.importer === '') return undefined;
        const program = await compiled();
        if (!program.ok) return undefined;
        const candidates = importCandidates(args.path, projectPath(root, args.importer), extensions) ?? [];
        const found = candidates.find((candidate) => program.output[candidate] !== undefined || program.css?.[candidate] !== undefined);
        return found === undefined ? undefined : { path: resolve(root, found) };
      });

      // A page that cannot change ships as its HTML, with no script (`page.ts`). With a server,
      // the server renders the page.
      build.onLoad({ filter: /\.html$/ }, async (args) => {
        if (target !== 'client' || server !== undefined || args.path.includes('node_modules')) return undefined;
        const program = await compiled();
        if (!program.ok) return undefined;
        const shell = await Bun.file(args.path).text();
        const page = initialPage(shell, projectPath(root, args.path), program);
        return page === null ? undefined : { contents: page, loader: 'html' };
      });

      // Whatever the build compiled, wherever it lives: a native package's files are under
      // `node_modules`, or outside the root when linked (`packages/native.ts`). Anything else is Bun's.
      build.onLoad({ filter: source }, async (args) => {
        const program = await compiled();
        const path = projectPath(root, args.path);
        // A failed build stops at a module it reached (the entry always is), not at a package's file.
        if (!program.ok) {
          if (program.modules.includes(path)) throw program.error;
          return undefined;
        }

        const code = program.output[path];
        if (code === undefined) return undefined;
        const map = program.maps?.[path];
        return { contents: map === undefined ? code : withInlineMap(code, map), loader: 'js' };
      });

      build.onLoad({ filter: /\.css$/ }, async (args) => {
        const program = await compiled();
        const path = projectPath(root, args.path);
        if (!program.ok) {
          if (program.modules.includes(path)) throw program.error;
          return undefined;
        }
        const css = program.css?.[path];
        return css === undefined ? undefined : { contents: css, loader: 'css' };
      });
    },
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The host, with the delivery module's source as a file when one is given. */
function withDelivery(host: ProjectHost, delivery: string | undefined): ProjectHost {
  if (delivery === undefined) return host;
  return { ...host, readFile: (path) => (path === DELIVERY ? delivery : host.readFile(path)) };
}

/** The code with its map inline, which Bun and browsers read. */
function withInlineMap(code: string, map: SourceMap): string {
  const encoded = Buffer.from(JSON.stringify(map)).toString('base64');
  return `${code}\n//# sourceMappingURL=data:application/json;base64,${encoded}\n`;
}
