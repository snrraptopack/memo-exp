/**
 * Compile the shared apps for Lynx.
 *
 * Each app's `.auwla` files live with the web build (`packages/universal/tests/fixtures/<app>`),
 * and both builds compile the same files. Here they compile with the universal built-ins as native
 * elements (`@auwla/universal/native`) and with this experiment's runtime module
 * (`src/native-runtime.ts`). Rsbuild then bundles the output with the page code.
 *
 * Two kinds of app:
 *
 * - **Client apps** (the counter, the todo list, the travel list) are a few modules compiled
 *   together, as `compileModulesDetailed` does.
 * - **Full-stack apps** (Huddle) have a server too. They compile as an application, as the web
 *   build's Vite plugin compiles them (`createApplication`): the server's functions become the
 *   `#server-functions/*` modules the client imports, each a request to the app's server. Only the
 *   client is kept here; the server is the web build's, which the native app talks to.
 *
 * Output, per app, in `.auwla/<app>/` (not committed), at the paths the app's own files have:
 *
 * - `App.auwla`, ...: the compiled modules, still importing each other by these names.
 * - `App.auwla.css`, ...: each module's scoped CSS, rewritten for Lynx (`lynx-css.ts`). The
 *   compiled module imports it, so Rsbuild bundles it with the page.
 * - A client app's other files, copied as they are: modules the `.auwla` files import, and
 *   pictures. A full-stack app's own TypeScript modules are part of its compiled output.
 */
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileModulesDetailed, createApplication, fileSystemHost } from '@auwla/compiler';
import { universalNativeLanguage } from '@auwla/universal/native';
import { toLynxCss } from './lynx-css';

/** A client app: its modules, compiled together. */
interface ClientApp {
  readonly kind: 'client';
  /** The `.auwla` modules to compile. `App.auwla` is the entry and exports the `App` component. */
  readonly modules: readonly string[];
  /** Files and folders the modules import as they are: TypeScript modules, pictures. */
  readonly copied?: readonly string[];
}

/** A full-stack app: compiled as an application, with its server's functions. */
interface FullStackApp {
  readonly kind: 'full-stack';
  /** The module that exports the `App` component, as a project path: `./src/App.auwla`. */
  readonly client: string;
  /** The server's entry and its folder, as the web build's Vite config names them. */
  readonly server: { readonly entry: string; readonly folder: string };
}

const APPS: Readonly<Record<string, ClientApp | FullStackApp>> = {
  counter: { kind: 'client', modules: ['App.auwla', 'Counter.auwla'] },
  todo: { kind: 'client', modules: ['App.auwla', 'TodoRow.auwla'] },
  places: { kind: 'client', modules: ['App.auwla', 'PlaceCard.auwla'], copied: ['places.ts', 'images'] },
  huddle: {
    kind: 'full-stack',
    client: './src/App.auwla',
    server: { entry: './server.ts', folder: './server' },
  },
};

const fixtures = new URL('../../../packages/universal/tests/fixtures/', import.meta.url);
const output = new URL('../.auwla/', import.meta.url);

/**
 * The compiled modules import the runtime by this name, which the Rsbuild config points at
 * `src/native-runtime.ts` (`resolve.alias`). A name rather than a relative path, since a module's
 * folder depends on where the app keeps it.
 */
const RUNTIME_PATH = 'auwla-native-runtime';

/**
 * What an application's client entry gets for adopting the server's HTML in a browser
 * (`@auwla/compiler`, `createApplication`). A native page has no server HTML, so it is left out.
 */
const HYDRATION_IMPORT = "import '@auwla/runtime/hydrate';\n";

/** Compiled modules and their CSS, by the path each has in the app. */
interface Compiled {
  readonly output: Readonly<Record<string, string>>;
  readonly css: Readonly<Record<string, string>>;
}

async function compileClientApp(source: URL, app: ClientApp): Promise<Compiled> {
  const modules: Record<string, string> = {};
  for (const file of app.modules) {
    modules[`./${file}`] = await Bun.file(new URL(file, source)).text();
  }

  const compiled = compileModulesDetailed(modules, {
    entries: ['./App.auwla'],
    languages: [universalNativeLanguage()],
    runtimePath: RUNTIME_PATH,
  });
  return { output: compiled.output, css: compiled.css ?? {} };
}

async function compileFullStackApp(source: URL, name: string, app: FullStackApp): Promise<Compiled> {
  const application = createApplication({
    client: app.client,
    server: app.server,
    host: fileSystemHost(fileURLToPath(source)),
    languages: [universalNativeLanguage()],
    runtimePath: RUNTIME_PATH,
  });

  const build = await application.build();
  if (!build.client.ok) {
    throw new Error(`auwla: the ${name} app did not compile for Lynx.\n${JSON.stringify(build.client, null, 2)}`);
  }

  const output: Record<string, string> = {};
  for (const [path, code] of Object.entries(build.client.output)) {
    output[path] = loadPagesWithTheApp(code.replace(HYDRATION_IMPORT, ''));
  }
  return { output, css: build.client.css ?? {} };
}

/**
 * The route table loads each page's module with `import()` when the page is first shown, so a
 * browser downloads only the pages a visitor opens (the compiler's lazy route chunks,
 * `moduleLoader`), and the app's module waits with a top-level `await` for the pages the first
 * address shows (`prepareInitialRouteModules`). Neither suits a Lynx bundle: it is one file per
 * thread, which holds every page already, and Lynx's main thread can load no chunk and runs no
 * module that waits at its top level.
 *
 * So here every page loads with the app. Each `import("./Page.auwla")` becomes a static import of
 * the same module; its component is registered with the router at once, under the key the
 * route table names it by (`registerRouteComponent`), so any first address finds its page ready;
 * and each loader hands the router the component it already has.
 */
function loadPagesWithTheApp(code: string): string {
  const LOADER = /componentKey: ("[^"]+"), moduleLoader: \(\) => import\(("[^"]+")\)\.then\(\(m\) => \[m\[("[^"]+")\]\]\)/g;
  const WAIT_FOR_FIRST_PAGES = /^.*\bawait\b.*\$prepareInitialRouteModules\(\).*\n/m;

  const imports: string[] = [];
  const registrations: string[] = [];
  const rewritten = code.replace(LOADER, (_loader, key: string, specifier: string, exportName: string) => {
    const local = `__awPage${imports.length}`;
    imports.push(`import * as ${local} from ${specifier};`);
    registrations.push(`__awRegisterRoute(${key}, ${local}[${exportName}]);`);
    return `componentKey: ${key}, moduleLoader: () => Promise.resolve([${local}[${exportName}]])`;
  });

  if (/\bimport\(/.test(rewritten)) {
    throw new Error('auwla: a compiled module loads a module with import() in a way build-apps.ts does not know.');
  }
  if (imports.length === 0) {
    return code;
  }

  // Where the module waited for the first pages, it now registers every page. A module that
  // loads pages always waits for the first ones; without that line the compiler's output has
  // changed shape, and the bundle would not register its pages.
  if (!WAIT_FOR_FIRST_PAGES.test(rewritten)) {
    throw new Error('auwla: a compiled module loads its pages without waiting for the first ones, which build-apps.ts does not know.');
  }
  const registered = rewritten.replace(WAIT_FOR_FIRST_PAGES, `${registrations.join('\n')}\n`);
  return [
    ...imports,
    "import { registerRouteComponent as __awRegisterRoute } from '@auwla/router/internal';",
    registered,
  ].join('\n');
}

for (const [name, app] of Object.entries(APPS)) {
  const source = new URL(`${name}/`, fixtures);
  const target = new URL(`${name}/`, output);

  const compiled = app.kind === 'client'
    ? await compileClientApp(source, app)
    : await compileFullStackApp(source, name, app);

  // Start from an empty folder, so a removed module leaves nothing behind.
  rmSync(target, { recursive: true, force: true });

  for (const [path, code] of Object.entries(compiled.output)) {
    await Bun.write(new URL(path, target), code);
  }

  for (const [path, css] of Object.entries(compiled.css)) {
    await Bun.write(new URL(path, target), toLynxCss(css));
  }

  if (app.kind === 'client') {
    for (const file of app.copied ?? []) {
      cpSync(new URL(file, source), new URL(file, target), { recursive: true });
    }
  }

  console.log(`Compiled ${name}: ${Object.keys(compiled.output).join(', ')}`);
}
