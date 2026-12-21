/**
 * The Vite plugin's options. Everything else an app needs is the compiler's, the same under
 * every tool (`wiki/rules.md`, rule 17).
 */
import type { BuildBudget, ServerRuntime, SourceLanguage } from '@auwla/compiler';

export interface AuwlaViteOptions {
  /** The browser's entry: the module that mounts the app (`src/main.ts`, or an `.auwla` with `mount`). */
  clientEntry: string;
  /** The server's entry (`server.ts`). Omit for a browser-only application. */
  serverEntry?: string;
  /**
   * The server-only folder (`server`): `#server/*` resolves into it, its `define.ts` registers the
   * server's types and its `functions` folder holds server functions. No folder is server-only by
   * its name, so without it there are no server functions (`wiki/compiler/server.md`).
   */
  server?: string;
  /** Where the built server runs, and the CLI's dev target. Default `bun`. */
  runtime?: ServerRuntime;
  /**
   * Authoring syntaxes beyond the built-in `.auwla` that become TSX before compiling
   * (`compiler/src/core/parse/languages.ts`). Their files are compiled, imported,
   * hot-updated and mapped like `.tsx` files.
   */
  languages?: readonly SourceLanguage[];
  /**
   * Build the app for native hosts too: the desktop (`auwla desktop`) and phones (`auwla phone`).
   * The app's `.auwla` files use the universal components (`View`, `Text`, `TextInput` …), which
   * this sets up for the web as well, and `vite build` writes the app's Lynx bundle to
   * `dist/native/app.bundle` beside the web build. Needs `@auwla/universal` installed.
   */
  universal?: boolean;
  /** Where compiled modules import the runtime from. Default `@auwla/runtime`. */
  runtimePath?: string;
  /**
   * Files or folders compiled as plain JavaScript/TypeScript, outside Auwla's reactive graph
   * (`plain: ['src/visual', 'src/ambience.ts']`). Imports pointing inside them stay untouched for
   * the bundler, just like ordinary external packages.
   */
  plain?: readonly string[];
  /**
   * How much JavaScript the browser build may load, gzipped: `{ initial: '60 kB', route: '80 kB' }`.
   * A build that loads more fails, after printing its report (`compiler/src/project/report.ts`).
   */
  budget?: BuildBudget;
}
