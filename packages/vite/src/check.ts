/**
 * `auwla check` with Vite: looks at the types, builds the app, starts it, and hands it to the compiler's check
 * (`@auwla/compiler/check`), which opens its pages.
 */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { createBuilder, type InlineConfig, type Plugin } from 'vite';
import { BUILD_REPORT_FILE, type BuildReport } from '@auwla/compiler';
import { checkApp, findBrowser, formatCheck, type BuiltFile } from '@auwla/compiler/check';
import { generateProjectTypes } from './typegen';

export interface CheckProjectOptions {
  readonly config: InlineConfig;
  readonly root: string;
  /** This command line, run again to start the built app (`auwla start`), and what it needs to find the config. */
  readonly commandLine: string;
  readonly configArguments: readonly string[];
  /** The addresses to open. Empty: the app's routes. */
  readonly paths: readonly string[];
}

const STARTS_WITHIN_MS = 60_000;

/** Looks at the types with the project's own TypeScript. `null`: it has none. */
function checkTypes(root: string): Promise<boolean> | null {
  const require = createRequire(join(root, 'package.json'));
  let compiler: string;
  let version: string;
  try {
    const manifest = require.resolve('typescript/package.json');
    compiler = join(dirname(manifest), 'bin/tsc');
    ({ version } = require(manifest) as { version: string });
  } catch {
    return null;
  }

  // The flag that lets TypeScript read `.auwla` files came with version 7. Older ones check projects of `.tsx` files.
  const flags = Number.parseInt(version, 10) >= 7 ? ['--runExternalCode', '--noEmit'] : ['--noEmit'];

  return new Promise((done, reject) => {
    const child = spawn(process.execPath, [compiler, ...flags], { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code) => done(code === 0));
  });
}

/** Keeps the browser build's source maps for the check, and leaves `dist/` as `auwla build` does. */
function collectMaps(files: BuiltFile[]): Plugin {
  let onlyForCheck = false;
  return {
    name: 'auwla:check-maps',
    apply: 'build',
    enforce: 'post',
    configEnvironment(name, options) {
      if (name !== 'client') return;
      onlyForCheck = (options.build?.sourcemap ?? false) === false;
      if (onlyForCheck) return { build: { sourcemap: 'hidden' } };
    },
    generateBundle: {
      order: 'post',
      handler(options, bundle) {
        if (this.environment.name !== 'client') return;
        for (const output of Object.values(bundle)) {
          if (output.type !== 'chunk' || output.map === null) continue;
          const folder = dirname(resolve(options.dir ?? '.', output.fileName));
          files.push({ file: output.fileName, folder, map: JSON.stringify(output.map) });
          if (onlyForCheck) delete bundle[`${output.fileName}.map`];
        }
      },
    },
  };
}

function freePort(): Promise<number> {
  return new Promise((done, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
}

interface StartedApp {
  readonly origin: string;
  close(): Promise<void>;
}

/** The built app, as `auwla start` runs it, in a process of its own. */
async function startApp({ root, commandLine, configArguments }: CheckProjectOptions): Promise<StartedApp> {
  const port = await freePort();
  // By name: an app without a server is served at `::1` on some computers, and one with a server at `127.0.0.1`.
  const origin = `http://localhost:${port}`;
  const child = spawn(process.execPath, [commandLine, 'start', '--port', String(port), ...configArguments], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
  });

  // What it says is of interest only when it does not start.
  let said = '';
  const listen = (chunk: Buffer) => { said = (said + chunk.toString()).slice(-4000); };
  child.stdout!.on('data', listen);
  child.stderr!.on('data', listen);

  let ended = false;
  const exited = new Promise<void>((done) => child.once('exit', () => {
    ended = true;
    done();
  }));
  const close = async () => {
    if (child.connected) child.disconnect();
    const timer = setTimeout(() => child.kill(), 5000);
    await exited;
    clearTimeout(timer);
  };

  for (const end = Date.now() + STARTS_WITHIN_MS; Date.now() < end && !ended;) {
    const answers = await fetch(origin, { redirect: 'manual' }).then(async (response) => {
      await response.body?.cancel();
      return true;
    }, () => false);
    if (answers) return { origin, close };
    await new Promise((done) => setTimeout(done, 100));
  }

  await close();
  throw new Error(`auwla: the built app did not start.\n${said}`);
}

/** Checks the project and prints what it found. Gives the exit code: 1 where a type or a page is broken. */
export async function checkProject(options: CheckProjectOptions): Promise<number> {
  const { root, paths } = options;

  await generateProjectTypes(options.config);
  const types = checkTypes(root);
  const typesAreRight = types === null || await types;
  if (types === null) console.log('Types: not looked at, as the project has no `typescript`.');
  else console.log(typesAreRight ? 'Types: no mistakes.' : 'Types: see the mistakes above.');

  const files: BuiltFile[] = [];
  await (await createBuilder({ ...options.config, plugins: [...options.config.plugins ?? [], collectMaps(files)] })).buildApp();

  const browser = findBrowser();
  if (browser === null) {
    console.error('auwla: no Chrome, Edge, Brave or Chromium was found to open the pages with. Install one, or say where it is in AUWLA_CHROME_PATH.');
    return 1;
  }

  const report = JSON.parse(await readFile(resolve(root, BUILD_REPORT_FILE), 'utf8')) as BuildReport;
  const app = await startApp(options);

  try {
    const result = await checkApp({
      root, origin: app.origin, browser, files,
      routes: report.routes.map(({ pattern }) => pattern),
      ...(paths.length === 0 ? {} : { paths }),
      onPage: (path) => console.log(`Opening ${path}`),
    });
    console.log(`\n${formatCheck(result).join('\n')}`);
    const isBroken = result.findings.some(({ kind }) => kind === 'broken');
    return typesAreRight && !isBroken ? 0 : 1;
  } finally {
    await app.close();
  }
}
