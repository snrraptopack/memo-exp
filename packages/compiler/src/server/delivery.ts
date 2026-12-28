/**
 * The delivery module of a built server (`wiki/compiler/server.md`, "Delivery"): what gives the
 * server the page to render into (`document`) and the built client's files (`assets`), for the
 * runtime it runs on. The application's integration reads it (`application.ts`); the command line
 * writes one for each build (`project/cli.ts`).
 *
 * - `bun` and `node`: the files sit beside the server, in `./client/` (or `clientRoot`), read from
 *   disk.
 * - `cloudflare`: a Worker has no disk. The files are uploaded as the Worker's static assets and
 *   reached through its assets binding (`env.ASSETS`), as `wrangler.json` declares (`workerConfig`).
 *
 * The CLI and the Vite plugin both write theirs with it (`wiki/rules.md`, rule 17).
 */

type NativeServerRuntime = 'bun' | 'node' | 'cloudflare';

export type VercelRuntime = 'vercel-node' | 'vercel-bun';
export type ServerRuntime = NativeServerRuntime | VercelRuntime;

/** Seconds for the exported Vercel Function and its live stream deadline. */
export const VERCEL_MAX_DURATION = 300;

export function isVercelRuntime(runtime: ServerRuntime): runtime is VercelRuntime {
  return runtime === 'vercel-node' || runtime === 'vercel-bun';
}

export function nativeServerRuntime(runtime: VercelRuntime): 'bun' | 'node';
export function nativeServerRuntime(runtime: ServerRuntime): NativeServerRuntime;
export function nativeServerRuntime(runtime: ServerRuntime): NativeServerRuntime {
  if (runtime === 'vercel-node') {
    return 'node';
  }
  if (runtime === 'vercel-bun') {
    return 'bun';
  }
  return runtime;
}

export interface DeliveryOptions {
  readonly runtime: ServerRuntime;
  /** The built page, with `<!--ssr-outlet-->` where the app goes. */
  readonly document: string;
  /** The built client's files, relative to its folder. */
  readonly files: readonly string[];
  /** For `cloudflare`: the assets binding's name. Default `ASSETS`. */
  readonly assetsBinding?: string;
  /** The path the client is served below (a bundler's `base`, `/app/`). Default `/`. */
  readonly base?: string;
  /** The client folder's hashed-assets folder (`assets`), which is served with long caching. */
  readonly assetsDir?: string;
  /**
   * For `bun` and `node`: the client folder, relative to the module that imports this one.
   * Default `./client/`. A bundler that only knows where each chunk lands after it renders passes a
   * placeholder and replaces it then.
   */
  readonly clientRoot?: string;
  /** The stylesheets each lazily loaded route component's chunk brings, by its key (`ServerIntegration.routeStyles`). */
  readonly routeStyles?: Readonly<Record<string, readonly string[]>>;
  /** The scripts of each such chunk: its own, then those it imports (`ServerIntegration.routeScripts`). */
  readonly routeScripts?: Readonly<Record<string, readonly string[]>>;
}

export function deliveryModule(options: DeliveryOptions): string {
  const page = JSON.stringify(options.document);
  const assetOptions = JSON.stringify({
    files: options.files,
    ...(options.base === undefined ? {} : { base: options.base }),
    ...(options.assetsDir === undefined ? {} : { assetsDir: options.assetsDir }),
  });
  // The page links the styles of the lazily loaded routes it renders and preloads their scripts
  // (`route-styles.ts`), and the server takes the base off its own endpoints.
  const extras = (options.routeStyles === undefined ? '' : `\n  routeStyles: ${JSON.stringify(options.routeStyles)},`)
    + (options.routeScripts === undefined ? '' : `\n  routeScripts: ${JSON.stringify(options.routeScripts)},`)
    + serverBase(options.base);
  if (options.runtime === 'cloudflare') {
    const binding = JSON.stringify(options.assetsBinding ?? 'ASSETS');
    return `import { env } from 'cloudflare:workers';
import { createAssetHandler } from '@auwla/adapters/cloudflare';
const page = ${page};
export default {
  document: () => page,
  assets: createAssetHandler(() => env[${binding}], ${assetOptions}),${extras}
};
`;
  }
  const root = JSON.stringify(options.clientRoot ?? './client/');
  return `import { createAssetHandler } from '@auwla/adapters/${nativeServerRuntime(options.runtime)}';
const page = ${page};
export default {
  document: () => page,
  assets: createAssetHandler(new URL(${root}, import.meta.url), ${assetOptions}),${extras}
};
`;
}

/**
 * The path the application is served below (`/app`, from a `base` of `/app/`), which the server
 * takes off its own endpoints' paths (`/app/_fn/…`, FINALIZE P6). Nothing for `/`, `./` or a URL:
 * those only place assets.
 */
function serverBase(base: string | undefined): string {
  if (base === undefined || !base.startsWith('/')) return '';
  const trimmed = base.replace(/\/+$/, '');
  return trimmed === '' ? '' : `\n  base: ${JSON.stringify(trimmed)},`;
}

/**
 * The module a built server starts from on `bun` or `node`, around the app's server entry
 * (`./server.ts`), which it re-exports.
 *
 * - `bun` runs a default export with `fetch` as a server. The entry's own options (`port`,
 *   `hostname`, `tls`, …) are kept, and a request's platform reaches an application made with
 *   `serve()` as `{ platform }`, any other backend as it comes. A backend that says nothing of
 *   `idleTimeout` gets the one `serve()` gives its own: Bun's 10 seconds cut a live connection
 *   between two heartbeats.
 * - `node` has no such convention, so run directly (`node dist/server.js`) the module listens
 *   itself, on every address unless the entry says `hostname`; imported, it only gives the backend.
 *   `createNodeHost` (`@auwla/adapters`, `node-host.ts`) answers each request. Its connections are
 *   kept alive longer than a load balancer's (`NODE_LIMITS_DOC`).
 * - `vercel-node` and `vercel-bun` export an HTTP handler or a native server for upgrades.
 *   Vercel serves the static files from the build output and proxies requests to the Function.
 */
export function hostEntryModule(runtime: Exclude<ServerRuntime, 'cloudflare'>, entry: string): string {
  const source = JSON.stringify(entry);
  if (isVercelRuntime(runtime)) {
    const host = runtime === 'vercel-bun' ? 'vercelBun' : 'vercelNode';
    return `import backend from ${source};
import * as entry from ${source};
import { ${host} } from '@auwla/adapters/vercel';
${LAUNCH_OPTIONS}
const local = launch
  ? { port: Number(launchPort ?? backend.port ?? process.env.PORT ?? 3000), runtime: ${JSON.stringify(runtime)},
      dispose: () => Reflect.get(entry, 'dispose')?.() }
  : undefined;
const handler = ${host}(backend, ${VERCEL_MAX_DURATION}, local);
// The local listener is already running. Only the Vercel launcher needs the exported handler.
export default local === undefined ? handler : undefined;
`;
  }
  if (runtime === 'bun') {
    return `// Before the application, which may keep \`fetch\` or \`Request\` as it loads.
import '@auwla/adapters/node-globals';
import backend from ${source};
import * as entry from ${source};
import { createServerDrain, DEFAULT_SHUTDOWN_TIMEOUT, stopWithProcess } from '@auwla/adapters/bun';
export * from ${source};
const host = { idleTimeout: 120 };
for (const key of ['port', 'hostname', 'websocket', 'error', 'idleTimeout', 'maxRequestBodySize', 'tls', 'reusePort', 'ipv6Only']) {
  if (backend[key] !== undefined) host[key] = backend[key];
}
// Not an option of Bun.serve: how a host closes every socket the backend holds (\`ws-bun.ts\`).
if (backend.closeSockets !== undefined) host.closeSockets = () => backend.closeSockets();
${LAUNCH_OPTIONS}
if (launchPort !== undefined) {
  host.port = launchPort;
}
let server;
const ANSWER = Symbol.for('auwla.answer');
// Bun counts the requests it is still answering, so a short answer goes out as it is.
const drain = createServerDrain({ pending: () => server?.pendingRequests ?? 0, liveFunctionsOnly: backend.installIntegration !== undefined });
const handle = (request, platform, path) => {
  server ??= platform;
  // At once where the application can (\`@auwla/server\`, \`answer.ts\`); its \`fetch\` always makes a promise.
  const answer = backend.fetch[ANSWER];
  // Bun reads no larger body than this, so the application needn't measure it again.
  const options = backend.installIntegration ? { platform, hostBodyLimit: host.maxRequestBodySize, path } : platform;
  return drain.track(request, () => answer === undefined ? backend.fetch(request, options) : answer(request, options), path);
};
host.fetch = (request, platform) => handle(request, platform, undefined);
// The paths that stand for themselves are matched by Bun, before it makes the request's address
// (\`hostPaths\`, \`@auwla/server\`). What answers is the same.
const paths = backend.hostPaths?.() ?? [];
if (paths.length > 0) {
  host.routes = Object.fromEntries(paths.map((path) => [path, (request, platform) => handle(request, platform, path)]));
}
${SHUTDOWN_DOC}
const shutdown = async () => {
  server?.stop(false);
  await drain.drain(backend.shutdownTimeout ?? DEFAULT_SHUTDOWN_TIMEOUT);
  server?.stop(true);
  // Read through Reflect: a static read of an export the entry may not have warns at build.
  await Reflect.get(entry, 'dispose')?.();
};
Object.defineProperty(host, Symbol.for('auwla.shutdown'), { value: shutdown });
if (launch) {
  server = Bun.serve(host);
  console.log('Auwla (bun): ' + server.url.href);
}
if (import.meta.main) {
  stopWithProcess(shutdown);
}
export default launch ? undefined : host;
`;
  }
  return `// Before the application, which may keep \`fetch\` or \`Request\` as it loads.
import '@auwla/adapters/node-globals';
import backend from ${source};
import * as entry from ${source};
export * from ${source};
export default backend;
import { createServer } from 'node:http';
import { createNodeHost, toWebRequest, DEFAULT_SHUTDOWN_TIMEOUT, stopWithProcess } from '@auwla/adapters/node';
if (import.meta.main) {
  ${LAUNCH_OPTIONS}
  const { listener: answer, drain } = createNodeHost(backend);
  ${NODE_LIMITS_DOC}
  const options = { keepAliveTimeout: 65000, headersTimeout: 66000 };
  for (const key of ['keepAliveTimeout', 'headersTimeout', 'maxHeaderSize']) {
    if (backend[key] !== undefined) options[key] = backend[key];
  }
  const listener = createServer(options, answer);
  if (backend.handleUpgrade) {
    listener.on('upgrade', (incoming, socket, head) => {
      Promise.resolve()
        .then(() => backend.handleUpgrade(toWebRequest(incoming), incoming, socket, head))
        .catch(() => socket.destroy());
    });
  }
  // Without a hostname, Node listens on every address of the machine, IPv4 and IPv6, as Bun does:
  // a container or a proxy on another machine reaches it.
  const port = Number(launchPort ?? backend.port ?? process.env.PORT ?? 3000);
  const listening = () => {
    console.log('Auwla (node): http://' + (backend.hostname ?? '127.0.0.1') + ':' + listener.address().port);
  };
  if (backend.hostname === undefined) listener.listen(port, listening);
  else listener.listen(port, backend.hostname, listening);
  ${SHUTDOWN_DOC}
  stopWithProcess(async () => {
    listener.close();
    listener.closeIdleConnections();
    await drain.drain(backend.shutdownTimeout ?? DEFAULT_SHUTDOWN_TIMEOUT);
    listener.closeAllConnections();
    await Reflect.get(entry, 'dispose')?.();
  });
}
`;
}

/** Carry `--port` separately from the application's existing `PORT` fallback. */
const LAUNCH_OPTIONS = `const launch = import.meta.main && process.argv.includes('--auwla-start');
const portArgument = launch ? process.argv.find((arg) => arg.startsWith('--auwla-port=')) : undefined;
const launchPort = portArgument === undefined ? undefined : Number(portArgument.slice('--auwla-port='.length));`;

/**
 * The comment above the Node host's connection limits (FINALIZE P3). The rest are Node's own:
 * request line and headers at most 16 KB (431), the whole request received within 5 minutes.
 */
const NODE_LIMITS_DOC = `// A connection kept alive between requests stays open 65 s, longer than the 60 s a load balancer
  // usually keeps one: Node's own 5 s would close it while the balancer sends on it, a 502. The
  // headers must arrive within 66 s. The entry may set \`keepAliveTimeout\`, \`headersTimeout\` and
  // \`maxHeaderSize\` (16 KB, for the request line and headers together).`;

/**
 * The comment the hosts carry above their shutdown (FINALIZE P1, `@auwla/adapters` `createServerDrain`).
 */
const SHUTDOWN_DOC = `// On SIGTERM (a deploy, a scale-down) or SIGINT: refuse new requests, end the live streams so
// their browsers reconnect, wait for the running requests up to \`shutdownTimeout\` (8 s unless the
// entry sets it), close what is left, run the entry's \`dispose\`, and exit.`;

/**
 * The delivery of a server built on its own, with no client build beside it and no development
 * server (`vite build --ssr server.ts`): it gives no page and no files, so the application renders
 * into the template it is given (`installDocumentTemplate`) and serves no assets.
 */
export function standaloneDeliveryModule(): string {
  return `export default {
  document: () => undefined,
  assets: () => undefined,
};
`;
}

export interface WorkerConfigOptions {
  /** The Worker's name. */
  readonly name: string;
  /** The Worker's script, relative to the config. */
  readonly main: string;
  /** The built client's folder, relative to the config. */
  readonly assets: string;
  readonly assetsBinding?: string;
  readonly webSockets?: boolean;
  /** Workers' compatibility date. Default `COMPATIBILITY_DATE`. */
  readonly compatibilityDate?: string;
}

/**
 * The Workers behaviour the framework is tested with (`project/cli.test.ts`, in workerd). Workers
 * treat the date as a contract, so it moves with the framework, not with the clock: the day of the
 * build can be newer than a local workerd supports, which then refuses to start.
 */
export const COMPATIBILITY_DATE = '2026-10-01';
export const SOCKET_BINDING = 'AUWLA_WEBSOCKETS';
export const SOCKET_HOST = 'AuwlaWebSocketHost';
/** The live host (`@auwla/server/live-cloudflare`): every live reader of a Worker app, in one place. */
export const LIVE_BINDING = 'AUWLA_LIVE';
export const LIVE_HOST = 'AuwlaLiveHost';

interface DurableObjectsConfig {
  readonly durable_objects?: { readonly bindings?: readonly { readonly name?: string; readonly class_name?: string }[] };
  readonly migrations?: readonly { readonly new_sqlite_classes?: readonly string[]; readonly new_classes?: readonly string[] }[];
}

/**
 * What a Worker app's Wrangler config needs added for the live host (and the WebSocket host when
 * `options.webSockets` is true), given the config it has: each binding and migration only when
 * missing. The CLI's `workerConfig` and the Vite `cloudflare()` plugin, which merges into the
 * app's own `wrangler.jsonc`, both use it, so an app built either way runs its live readers and
 * socket rooms in one place (`@auwla/server/live-cloudflare`, `@auwla/server/ws-cloudflare`).
 */
export function liveHostConfig(
  config: DurableObjectsConfig,
  options: { readonly webSockets?: boolean } = {},
): {
  durable_objects?: { bindings: { name: string; class_name: string }[] };
  migrations?: { tag: string; new_sqlite_classes: string[] }[];
} {
  const existingBindings = config.durable_objects?.bindings ?? [];
  const existingClasses = new Set((config.migrations ?? []).flatMap((migration) => [
    ...migration.new_sqlite_classes ?? [],
    ...migration.new_classes ?? [],
  ]));

  const bindings: { name: string; class_name: string }[] = [];
  const migrations: { tag: string; new_sqlite_classes: string[] }[] = [];

  if (!existingBindings.some((binding) => binding.name === LIVE_BINDING)) {
    bindings.push({ name: LIVE_BINDING, class_name: LIVE_HOST });
  }
  if (!existingClasses.has(LIVE_HOST)) {
    migrations.push({ tag: 'auwla-live-v1', new_sqlite_classes: [LIVE_HOST] });
  }

  if (options.webSockets === true) {
    if (!existingBindings.some((binding) => binding.name === SOCKET_BINDING)) {
      bindings.push({ name: SOCKET_BINDING, class_name: SOCKET_HOST });
    }
    if (!existingClasses.has(SOCKET_HOST)) {
      migrations.push({ tag: 'auwla-websocket-v1', new_sqlite_classes: [SOCKET_HOST] });
    }
  }

  return {
    ...(bindings.length === 0 ? {} : { durable_objects: { bindings } }),
    ...(migrations.length === 0 ? {} : { migrations }),
  };
}

/**
 * `wrangler.json` for a built Worker: `wrangler deploy --config dist/wrangler.json`. The Worker runs
 * first for every request, so it renders pages and answers server functions; the assets binding
 * then serves the client's files when the Worker asks for one. Request context needs Node
 * compatibility (`AsyncLocalStorage`).
 *
 * Every Worker app declares the live host, used or not (a Durable Object costs nothing idle), so its
 * migration always comes first and an app that adds WebSockets later only appends one.
 */
export function workerConfig(options: WorkerConfigOptions): Record<string, unknown> {
  return {
    name: options.name,
    main: options.main,
    compatibility_date: options.compatibilityDate ?? COMPATIBILITY_DATE,
    compatibility_flags: ['nodejs_compat', 'enable_request_signal'],
    durable_objects: {
      bindings: [
        ...liveHostConfig({}).durable_objects!.bindings,
        ...(options.webSockets ? [{ name: SOCKET_BINDING, class_name: SOCKET_HOST }] : []),
      ],
    },
    migrations: [
      ...liveHostConfig({}).migrations!,
      ...(options.webSockets ? [{ tag: 'auwla-websocket-v1', new_sqlite_classes: [SOCKET_HOST] }] : []),
    ],
    assets: {
      directory: options.assets,
      binding: options.assetsBinding ?? 'ASSETS',
      run_worker_first: true,
      html_handling: 'none',
      not_found_handling: 'none',
    },
  };
}
