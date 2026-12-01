/**
 * JSX+'s build: plain JavaScript in `dist/` for Node, which cannot load the TypeScript sources
 * (their imports leave out the extension). Bun keeps loading `src/` directly, through the `bun`
 * export condition (`package.json`), so tests, previews and the editor need no build.
 *
 * The root, `./language`, and `./document-syntax` share one copy of the JSX+ readers.
 * The editor and checking entries are bundled by the editor extension itself.
 *
 * `mapper` is the content mapper TypeScript starts for `.auwla` files (`package.json`,
 * `typescript.contentMapper`): in the editor and for `tsc --runExternalCode`. It runs under Node,
 * which `tsc` itself needs, so a project without Bun checks `.auwla` too. Its checker stays a
 * separate chunk loaded after `initialize`, as in the source (`src/mapper/server.ts`).
 */
import { isAbsolute } from 'node:path';
import { defineConfig } from 'rolldown';

export default defineConfig({
  input: {
    index: './src/index.ts',
    language: './src/language.ts',
    'document-syntax': './src/document-syntax.ts',
    'mapper-transport': './src/mapper/transport.ts',
    mapper: './src/mapper/server.ts',
  },
  platform: 'node',
  transform: { target: 'node24' },
  // Only bare specifiers (dependencies) are external. Resolved ids arrive as absolute paths, which
  // on Windows look like "C:/..." rather than "/...", so `isAbsolute()` decides, not a leading slash.
  external: (id) => !id.startsWith('.') && !isAbsolute(id),
  output: {
    dir: './dist',
    format: 'esm',
    minify: true,
    sourcemap: true,
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js',
  },
});
