/**
 * Compile the shared apps for Lynx.
 *
 * Each app's `.auwla` files live with the web build (`packages/universal/tests/fixtures/<app>`),
 * and both builds compile the same files. Here they compile with the universal built-ins as native
 * elements (`@auwla/universal/native`) and with this experiment's runtime module
 * (`src/native-runtime.ts`). Rsbuild then bundles the output with the page code.
 *
 * Output, per app, in `.auwla/<app>/` (not committed):
 *
 * - `App.auwla`, ...: the compiled modules, still importing each other by these names.
 * - `App.auwla.css`, ...: each module's scoped CSS, rewritten for Lynx (`lynx-css.ts`). The
 *   compiled module imports it, so Rsbuild bundles it with the page.
 */
import { rmSync } from 'node:fs';
import { compileModulesDetailed } from '@auwla/compiler';
import { universalNativeLanguage } from '@auwla/universal/native';
import { toLynxCss } from './lynx-css';

/** Each app's source files. `App.auwla` is the entry and exports the `App` component. */
const APPS: Readonly<Record<string, readonly string[]>> = {
  counter: ['App.auwla', 'Counter.auwla'],
  todo: ['App.auwla', 'TodoRow.auwla'],
};

const fixtures = new URL('../../../packages/universal/tests/fixtures/', import.meta.url);
const output = new URL('../.auwla/', import.meta.url);

// The compiled modules import the runtime from here, relative to `.auwla/<app>/`.
const RUNTIME_PATH = '../../src/native-runtime';

for (const [app, files] of Object.entries(APPS)) {
  const source = new URL(`${app}/`, fixtures);
  const target = new URL(`${app}/`, output);

  const modules: Record<string, string> = {};
  for (const file of files) {
    modules[`./${file}`] = await Bun.file(new URL(file, source)).text();
  }

  const compiled = compileModulesDetailed(modules, {
    entries: ['./App.auwla'],
    languages: [universalNativeLanguage()],
    runtimePath: RUNTIME_PATH,
  });

  // Start from an empty folder, so a removed module leaves nothing behind.
  rmSync(target, { recursive: true, force: true });

  for (const [path, code] of Object.entries(compiled.output)) {
    await Bun.write(new URL(path, target), code);
  }

  for (const [path, css] of Object.entries(compiled.css ?? {})) {
    await Bun.write(new URL(path, target), toLynxCss(css));
  }

  console.log(`Compiled ${app}: ${Object.keys(compiled.output).join(', ')}`);
}
