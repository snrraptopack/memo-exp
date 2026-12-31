/**
 * What `auwla desktop --release` packs, in `.auwla/desktop/`:
 *
 *     package.json            what the app is, for Lynxtron: its name, its version and what it runs
 *     app.json                what the window has to know of `native.config.ts`
 *     desktop/, apis/         the host around the page, as this package has it: `desktop/packed.js`, and each file that it imports
 *     page/                   the page: its bundle, its fonts, and the desktop side of its plugins
 *     build/icon.png          the icon
 *     lynxtron/               the program that runs all this, as Lynxtron has it for an app that is released
 *     modules/                `@lynx-js/lynxtron`, which the host and the plugins import: one file that names what the program has
 *     electron-builder.yml    how to pack it
 *
 * It is written anew each time.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import type { NativeSettings } from '../build/native-config.ts';
import { appName } from '../commands/run-app.ts';
import { IOS_ICON, packageFile } from '../package-folders.ts';
import { windowOf } from './window-settings.ts';

/** What the packed app starts with, by its place in this package. */
const MAIN = 'desktop/packed.js';

/** Lynxtron, as it is on this computer. */
export interface Lynxtron {
  readonly version: string;
  /** The folder of the package `@lynx-js/lynxtron`. */
  readonly package: string;
  /** The folder with the program for a released app. */
  readonly runtime: string;
}

export interface DesktopProject {
  readonly folder: string;
  /** Where the packer puts what it makes. */
  readonly output: string;
}

export function writeDesktopProject({ root, settings, id, server, page, lynxtron }: {
  readonly root: string;
  readonly settings: NativeSettings;
  readonly id: string;
  /** The app's deployed server. */
  readonly server: string | undefined;
  /** The folder with the page's bundle and what lies beside it. */
  readonly page: string;
  readonly lynxtron: Lynxtron;
}): DesktopProject {
  const folder = join(root, '.auwla', 'desktop');
  const name = appName(root);
  rmSync(folder, { recursive: true, force: true });

  for (const path of hostFiles()) {
    write(join(folder, path), readFileSync(packageFile(path)));
  }
  cpSync(page, join(folder, 'page'), { recursive: true });
  write(join(folder, 'build', 'icon.png'), readFileSync(settings.icon ?? IOS_ICON));
  copyLynxtron(lynxtron, folder);

  const { author, description, license } = ownPackage(root);
  writeJson(join(folder, 'package.json'), {
    name: name.toLowerCase(),
    productName: settings.name,
    version: settings.version,
    description: description ?? settings.name,
    // It stands beside the app where Windows lists what is installed.
    author: author ?? settings.name,
    ...(license === undefined ? {} : { license }),
    type: 'module',
    main: MAIN,
  });
  writeJson(join(folder, 'app.json'), {
    name,
    ...windowOf(settings),
    ...(server === undefined ? {} : { server }),
  });
  // JSON is YAML too.
  writeJson(join(folder, 'electron-builder.yml'), builderSettings({ name, id, settings, version: lynxtron.version }));
  return { folder, output: join(folder, 'out') };
}

/**
 * The program, without what only somebody who builds Lynxtron needs and the page it shows when it is given no app; and the
 * file that an `import` of it finds.
 */
function copyLynxtron(lynxtron: Lynxtron, folder: string): void {
  const runtime = join(folder, 'lynxtron');
  cpSync(lynxtron.runtime, runtime, {
    recursive: true,
    // A Mac's frameworks are held together by links.
    verbatimSymlinks: true,
    filter: (path) => !path.endsWith('.lib') && basename(path) !== 'default_app.asar',
  });
  // The packer puts an app's files where Electron looks for them only if the program is named `electron`, and gives it the
  // app's name afterwards. On a Mac it goes by the folder `Lynxtron.app`, which its settings name.
  for (const [program, renamed] of [['lynxtron.exe', 'electron.exe'], ['lynxtron', 'electron']] as const) {
    if (existsSync(join(runtime, program))) {
      renameSync(join(runtime, program), join(runtime, renamed));
    }
  }

  const inside = join(folder, 'modules', '@lynx-js', 'lynxtron');
  write(join(inside, 'lynxtron.js'), readFileSync(join(lynxtron.package, 'lynxtron.js')));
  writeJson(join(inside, 'package.json'), { name: '@lynx-js/lynxtron', version: lynxtron.version, type: 'module', exports: './lynxtron.js' });
}

/** https://www.electron.build/configuration */
export function builderSettings({ name, id, settings, version }: {
  readonly name: string;
  readonly id: string;
  readonly settings: Pick<NativeSettings, 'name'>;
  /** Lynxtron's. */
  readonly version: string;
}): Record<string, unknown> {
  return {
    appId: id,
    productName: settings.name,
    directories: { output: 'out', buildResources: 'build' },
    files: ['package.json', 'app.json', 'desktop/**', 'apis/**', 'page/**'],
    // Node looks for a package in each folder above the file that imports it, and this one is above `app/`.
    extraResources: [{ from: 'modules', to: 'node_modules' }],
    electronDist: 'lynxtron',
    electronVersion: version,
    electronBranding: { productName: 'Lynxtron' },
    // Lynx opens the page's files by itself, and knows nothing of an archive.
    asar: false,
    // There is nothing to compile: a plugin's code is JavaScript in one file.
    npmRebuild: false,
    artifactName: `${name}-\${version}-\${arch}.\${ext}`,
    win: { target: ['nsis'], icon: 'build/icon.png' },
    mac: { target: ['dmg'], icon: 'build/icon.png' },
    linux: { target: ['AppImage'], icon: 'build/icon.png' },
  };
}

/** The files of this package that the packed app runs: the first one, and each that one of them imports. */
export function hostFiles(): string[] {
  const found = new Set([MAIN]);
  for (const path of found) {
    for (const [, from] of readFileSync(packageFile(path), 'utf8').matchAll(/^(?:import|export)\b[^;]*?\bfrom\s+'(\.[^']+)'/gm)) {
      found.add(posix.join(posix.dirname(path), from!));
    }
  }
  return [...found];
}

/** What the app's own `package.json` says of it. */
function ownPackage(root: string): { readonly author?: unknown; readonly description?: unknown; readonly license?: unknown } {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function writeJson(file: string, content: unknown): void {
  write(file, `${JSON.stringify(content, null, 2)}\n`);
}

function write(file: string, content: string | Buffer): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}
