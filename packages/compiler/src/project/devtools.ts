import { fileURLToPath } from 'node:url';
import { relativeModule } from '../core/resolve/imports';
import type { ProjectHost } from './host';
import { nativePackageResolver } from './packages/native';

export const DEVTOOLS_PACKAGE = '@auwla/devtools';

/** The event the Vite dev server sends the server's live work in (`vite/src/dev-recovery.ts`). */
export const SERVER_DIAGNOSTIC_EVENT = 'auwla:server-diagnostic';

/** The inspector installed beside the compiler when the app has no direct dependency on it. */
export function compilerDevtoolsSource(): string | undefined {
  return nativePackageResolver().resolve(DEVTOOLS_PACKAGE, fileURLToPath(import.meta.url));
}

/** Load the inspector in the browser through the same module graph as the app. */
export async function devtoolsBootstrap(host: ProjectHost, entry: string): Promise<string> {
  const module = await host.resolve?.(DEVTOOLS_PACKAGE, entry);
  if (typeof module !== 'string') {
    return '';
  }

  const specifier = relativeModule(entry, module, true);
  // The dev server passes on the server's own live work (`vite/src/dev-recovery.ts`,
  // `forwardServerDiagnostics`); the devtools receive it through the diagnostics sink.
  return `\nvoid import(${JSON.stringify(specifier)}).then(({ startDevtools }) => {\n  startDevtools();\n});\n`
    + `if (import.meta.hot) import.meta.hot.on(${JSON.stringify(SERVER_DIAGNOSTIC_EVENT)}, (message) => {\n`
    + `  try { globalThis[Symbol.for("auwla:diagnostics:v1")]?.emit?.("live-server", message.event, message.details); } catch {}\n`
    + `});\n`;
}
