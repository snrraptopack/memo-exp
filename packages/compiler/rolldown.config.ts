/**
 * The compiler's build: plain JavaScript in `dist/` for Node, which cannot load the TypeScript
 * sources (their imports leave out the extension). Bun keeps loading `src/` directly, through the
 * `bun` export condition (`package.json`), so tests and previews need no build.
 *
 * The browser entry bundles its portable dependencies, including Yuku's WASM, for direct ESM
 * imports from a page or a worker. Bun and Node continue to resolve Yuku normally.
 */
import { isAbsolute, resolve } from 'node:path';
import { defineConfig } from 'rolldown';

export default defineConfig([{
  input: {
    index: './src/index.ts',
    analysis: './src/analysis/index.ts',
  },
  platform: 'node',
  transform: { target: 'node24' },
  // Only bare specifiers (dependencies) are external. Resolved ids arrive as absolute paths, which
  // on Windows look like "C:/..." rather than "/...", so `isAbsolute()` decides, not a leading slash.
  external: (id) => id !== '#auwla-source-languages' && !id.startsWith('.') && !isAbsolute(id),
  output: {
    dir: './dist',
    format: 'esm',
    minify: true,
    sourcemap: true,
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js',
  },
}, {
  input: './src/browser.ts',
  platform: 'browser',
  transform: { target: 'es2022' },
  resolve: {
    // The compiler also runs in workers. Markdown entity decoding must use its DOM-free entry.
    conditionNames: ['worker'],
    alias: {
      // JSX+ and the compiler need the same CompileError and markup analysis in this bundle.
      '@auwla/compiler/analysis': resolve('src/analysis/index.ts'),
      '@auwla/jsx-plus/language': resolve('../jsx-plus/src/language.ts'),
      '@auwla/jsx-plus/document-syntax': resolve('../jsx-plus/src/document-syntax.ts'),
      '@auwla/documents': resolve('../documents/src/index.ts'),
    },
  },
  onwarn(warning, defaultHandler) {
    if (warning.code === 'UNRESOLVED_IMPORT') {
      throw new Error(warning.message);
    }

    defaultHandler(warning);
  },
  output: {
    file: './dist/browser.js',
    format: 'esm',
    codeSplitting: false,
    minify: true,
    sourcemap: true,
  },
}]);
