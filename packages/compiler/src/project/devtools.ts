import { fileURLToPath } from 'node:url';
import { relativeModule } from '../core/resolve/imports';
import type { ProjectHost } from './host';
import { nativePackageResolver } from './packages/native';

export const DEVTOOLS_PACKAGE = '@auwla/devtools';

/** The inspector installed beside the compiler when the app has no direct dependency on it. */
export function compilerDevtoolsSource(): string | undefined {
  return nativePackageResolver().resolve(DEVTOOLS_PACKAGE, fileURLToPath(import.meta.url));
}

/**
 * Load the inspector in the browser through the same module graph as the app, and start it after
 * the entry has run. A static import, not `import()`: any module imported dynamically puts each
 * module whose state other modules read behind a facade (`./label.ts` re-exporting
 * `./label.aw.ts`, `link/modules.ts`), and in development an edit to such a module then reloaded
 * the page instead of updating it.
 */
export async function devtoolsBootstrap(host: ProjectHost, entry: string): Promise<string> {
  const module = await host.resolve?.(DEVTOOLS_PACKAGE, entry);
  if (typeof module !== 'string') {
    return '';
  }

  const specifier = relativeModule(entry, module, true);
  return `\nimport { startDevtools as __auwlaStartDevtools } from ${JSON.stringify(specifier)};\n__auwlaStartDevtools();\n`;
}
