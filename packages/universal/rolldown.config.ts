/**
 * The package's build: plain JavaScript in `dist/` for Node, which does not run TypeScript from
 * `node_modules`. Bun keeps loading `src/` directly, through the `bun` export condition
 * (`package.json`), so the tests and the workspace's own tools need no build.
 *
 * Each source module becomes its own file at the same place under `dist/` (`preserveModules`).
 * Three modules find the package's other folders from where they are: the native build reads
 * `../lynx` (`native-build.ts`), `auwla desktop` runs `../hosts/desktop.js` (`cli.ts`), and
 * `auwla android` copies `../android` and `../android-apis` (`android.ts`). The paths hold from `src/` and from `dist/`
 * alike.
 *
 * `lynx/`, `hosts/`, `android/` and `android-apis/` are not built here. The native build bundles `lynx/` into each
 * app's Lynx bundle with Rsbuild, Lynxtron runs `hosts/` as they are, and Gradle builds `android/`.
 */
import { isAbsolute } from 'node:path';
import { defineConfig } from 'rolldown';

export default defineConfig({
  input: {
    // The universal components for the browser build, and the native renderer's language.
    web: './src/web.ts',
    native: './src/native.ts',
    // `storage`, which apps import.
    storage: './src/storage.ts',
    // `pickFiles` and `takePhoto`, which apps import.
    files: './src/files.ts',
    // `unlock` and `canUnlock`, which apps import.
    unlock: './src/unlock.ts',
    // `defineNative`, which an app's `native.config.ts` imports.
    config: './src/config.ts',
    resolve: './src/resolve.ts',
    // What `@auwla/vite` loads for `universal: true`, and for its native commands.
    vite: './src/vite.ts',
    cli: './src/cli.ts',
    // The content mapper TypeScript starts for `.auwla` files (`package.json`,
    // `typescript.contentMapper`).
    mapper: './src/mapper.ts',
  },
  platform: 'node',
  transform: { target: 'node24' },
  // Only bare specifiers (dependencies) are external. Resolved ids arrive as absolute paths, which
  // on Windows look like "C:/..." rather than "/...", so `isAbsolute()` decides.
  external: (id) => !id.startsWith('.') && !isAbsolute(id),
  output: {
    dir: './dist',
    format: 'esm',
    preserveModules: true,
    preserveModulesRoot: './src',
    minify: true,
    sourcemap: true,
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js',
  },
});
