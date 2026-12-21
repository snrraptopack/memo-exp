/**
 * `universal: true`: the app is built for native hosts too, by `@auwla/universal`, which the
 * project installs (`options.ts`).
 *
 * This package does not depend on it: an app without `universal: true` never loads it. It is found
 * from the project's own folder, as the project's other packages are, and loaded when Vite reads
 * the config.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { SourceLanguage } from '@auwla/compiler';

/** What `@auwla/universal/vite` gives the plugin. */
export interface UniversalIntegration {
  /** The universal components for the web build (`View` as a `div`, `Text` as a `span` …). */
  readonly webLanguage: SourceLanguage;
  /** Build the app's Lynx bundle from the same files, after the web build. */
  buildNative(options: {
    readonly root: string;
    readonly clientEntry: string;
    readonly server?: { readonly entry: string; readonly folder?: string };
    readonly outDir?: string;
  }): Promise<{ readonly bundle: string }>;
}

/** Where the app is for the native commands, and how to run this command line on it. */
export interface NativeCommandOptions {
  readonly root: string;
  readonly clientEntry: string;
  readonly server?: { readonly entry: string; readonly folder?: string };
  readonly commandLine: string;
  readonly configArguments: readonly string[];
  readonly port?: number;
}

/** What `@auwla/universal/cli` gives the command line: `auwla desktop`, `phone` and `android`. */
export interface UniversalCommands {
  runDesktop(options: NativeCommandOptions): Promise<number>;
  runPhone(options: NativeCommandOptions & { readonly ip?: string; readonly logNetwork?: boolean }): Promise<void>;
  runAndroid(options: NativeCommandOptions & { readonly serverURL?: string; readonly logNetwork?: boolean; readonly release?: boolean }): Promise<number>;
  createAndroidKey(root: string): Promise<number>;
  setUpAndroid(): Promise<number>;
}

/** Load the project's `@auwla/universal`, or say how to install it. */
export function loadUniversal(root: string): Promise<UniversalIntegration> {
  return loadFromUniversal<UniversalIntegration>(root, 'vite');
}

/** Load `@auwla/universal`'s commands, for `auwla desktop`, `auwla phone` and `auwla android`. */
export function loadUniversalCommands(root: string): Promise<UniversalCommands> {
  return loadFromUniversal<UniversalCommands>(root, 'cli');
}

/** One of `@auwla/universal`'s modules, found from the project's folder. */
async function loadFromUniversal<T>(root: string, module: 'vite' | 'cli'): Promise<T> {
  const require = createRequire(join(root, 'package.json'));
  let entry: string;
  try {
    entry = require.resolve(`@auwla/universal/${module}`);
  } catch {
    throw new Error('auwla: `universal: true` builds the app with @auwla/universal, which this project does not have. Install it: `npm install @auwla/universal`.');
  }
  return await import(pathToFileURL(entry).href) as T;
}
