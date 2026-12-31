/**
 * `auwla desktop --release`: the app as something people install on their own computer. A Windows installer on Windows, a disk
 * image on a Mac, and one file to run on Linux, as each can be made on its own system alone.
 *
 * Auwla writes what goes in it (`desktop-project.ts`), and `electron-builder` makes the rest of it, with Lynxtron in the place of
 * Electron. The project installs it, once it wants a release.
 *
 * Lynxtron has a packer of its own, `@lynx-js/lynxtron-builder`. It stops at the program's fuses, which it wants to set and which
 * no program has that Lynxtron 0.0.34 and 0.0.35 publish. They are switches that turn off what only a developer needs, such as
 * `NODE_OPTIONS` in the environment; an app packed here is as open to that as one of Electron that has not set them.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { NativeSettings } from '../build/native-config.ts';
import { checkRelease } from '../commands/release.ts';
import { buildApp, type NativeCommandOptions } from '../commands/run-app.ts';
import { writeDesktopProject, type Lynxtron } from './desktop-project.ts';

/** What is made on each system: its flag for the packer, and what to tell of it. */
const SYSTEMS: Readonly<Record<string, { readonly flag: string; readonly file: RegExp; readonly advice: readonly string[] }>> = {
  win32: {
    flag: '--win',
    file: /\.exe$/,
    advice: [
      'Send it to a PC with Windows and open it there. It installs the app and starts it.',
      'Windows warns of an app that nobody has signed: "More info", then "Run anyway". A certificate for signing code ends that.',
    ],
  },
  darwin: {
    flag: '--mac',
    file: /\.dmg$/,
    advice: [
      'Open it on a Mac, and drag the app into Applications.',
      'A Mac refuses an app from the internet that Apple has not checked. That needs an Apple developer account.',
    ],
  },
  linux: {
    flag: '--linux',
    file: /\.AppImage$/,
    advice: ['Make it a program with `chmod +x`, and open it.'],
  },
};

export async function releaseDesktop(options: NativeCommandOptions, settings: NativeSettings): Promise<number> {
  const id = checkRelease(options, settings);
  const system = SYSTEMS[process.platform];
  if (system === undefined) {
    throw new Error(`auwla: no app can be packed for ${process.platform}.`);
  }
  // Looked for first, as the app's own build takes a while.
  const tools = releaseTools(options.root);
  const server = options.serverURL ?? settings.server;
  await buildApp(options);

  // Lynxtron has no program for Windows on ARM, which runs this one too.
  const arch = process.platform === 'win32' ? 'x64' : process.arch;
  console.log('\nPacking the app. The first time, this downloads Lynxtron for it, which takes a few minutes.');
  const lynxtron = await releasedLynxtron(tools.lynxtron, arch, options.root);
  const project = writeDesktopProject({ root: options.root, settings, id, server, page: join(options.root, 'dist', 'native'), lynxtron });
  const { code, printed } = await runQuietly(process.execPath, [tools.packer, system.flag, `--${arch}`, '--publish', 'never'], project.folder);
  const made = code === 0 ? readdirSync(project.output).filter((name) => system.file.test(name)) : [];
  if (made.length === 0) {
    throw new Error(`auwla: the app could not be packed. electron-builder says:\n\n${printed}`);
  }

  const files = made.map((name) => {
    const file = join(options.root, 'dist', name);
    copyFileSync(join(project.output, name), file);
    return `${file} (${Math.round(statSync(file).size / 1_000_000)} MB)`;
  });
  console.log([
    '',
    `${settings.name} ${settings.version} is ready.`,
    '',
    ...files.map((file) => `  ${file}`),
    ...(server === undefined ? [] : [`  Its server: ${server}`]),
    '',
    ...system.advice,
  ].join('\n'));
  return 0;
}

/** The folder of the project's Lynxtron, and the packer's command line. It says how to install one that is not there. */
export function releaseTools(root: string): { readonly lynxtron: string; readonly packer: string } {
  const lynxtron = packageFolder(root, '@lynx-js/lynxtron');
  const packer = packageFolder(root, 'electron-builder');
  const missing = [...(lynxtron === undefined ? ['@lynx-js/lynxtron'] : []), ...(packer === undefined ? ['electron-builder'] : [])];
  if (lynxtron === undefined || packer === undefined) {
    throw new Error(`auwla: packing an app for the desktop needs ${missing.join(' and ')}. Install ${missing.length === 1 ? 'it' : 'them'} in the project: \`npm install -D ${missing.join(' ')}\`.`);
  }
  return { lynxtron, packer: join(packer, 'cli.js') };
}

/** Looked for in the folders themselves: a package may not let its `package.json` be asked for. */
function packageFolder(root: string, name: string): string | undefined {
  const folders = createRequire(join(root, 'package.json')).resolve.paths(name) ?? [];
  return folders.map((folder) => join(folder, name)).find((folder) => existsSync(join(folder, 'package.json')));
}

/** Lynxtron's program for an app that is released, which is another one than `auwla desktop` opens: it has no tools for developers. */
async function releasedLynxtron(folder: string, arch: string, root: string): Promise<Lynxtron> {
  const { version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { version: string };
  const { ensureTargetRuntime } = await import(pathToFileURL(join(folder, 'runtime-manager.js')).href) as {
    ensureTargetRuntime(options: { platform: string; arch: string; version: string; variant: 'release'; cwd: string }): Promise<string>;
  };
  return { version, package: folder, runtime: await ensureTargetRuntime({ platform: process.platform, arch, version, variant: 'release', cwd: root }) };
}

/** Runs a program and keeps what it prints, which is only of interest when it fails. */
function runQuietly(command: string, args: readonly string[], cwd: string): Promise<{ readonly code: number; readonly printed: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let printed = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (text: string) => {
        printed += text;
      });
    }
    child.once('error', reject);
    child.once('close', (code) => resolve({ code: code ?? 1, printed }));
  });
}
