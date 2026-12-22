/**
 * Declarations for a packaged native package (`package.ts`): one `.d.ts` per public import, so a
 * user's TypeScript sees the API without compiling the package's source.
 *
 * TypeScript's own `tsc` writes them, from the package's tsconfig (or `declarations.tsconfig`), into
 * `.types/` in the package. Each public import then gets a small file re-exporting its declarations:
 * `index.d.ts` for `.`, `entries/tabs.d.ts` for `./tabs`. Declarations only: type checking the
 * package stays the author's `bun check`.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parse } from 'yuku';
import type { Explanation } from '../../core/diagnostics';
import { libraryError, type LibraryConfig } from './library-config';
import type { PackagedEntry } from './package';

export function emitDeclarations(root: string, output: string, stage: string, config: LibraryConfig, entries: readonly PackagedEntry[]): void {
  const compiler = typeScriptCompiler(root);
  const declarations = config.declarations as boolean | { tsconfig: string } | undefined;
  const configFile = typeof declarations === 'object' ? resolve(root, declarations.tsconfig) : join(root, 'tsconfig.json');
  if (typeof declarations === 'object' && !existsSync(configFile)) {
    libraryError(declarationMistake(
      `The tsconfig '${declarations.tsconfig}' named by \`declarations\` doesn't exist`,
      'The package\'s type declarations are written with that tsconfig\'s settings.',
      'Correct the path, relative to the package, or write `declarations: true` to use the package\'s `tsconfig.json`.',
    ), configFile);
  }
  const tsrx = entries.find((entry) => entry.file.endsWith('.tsrx'));
  if (tsrx !== undefined) {
    libraryError(declarationMistake(
      `The public import '${tsrx.path}' is a \`.tsrx\` file, which TypeScript can't write declarations for`,
      'Type declarations are written by TypeScript, which reads only `.ts`, `.tsx`, `.js` and `.jsx` files.',
      'Set `declarations: false` in the package config and write the declarations by hand, or make the entry a `.ts` file that re-exports it.',
    ), tsrx.file);
  }

  // The JSX globals (`$fetch`, intrinsic elements), so the author needs no second configuration.
  const files = entries.map((entry) => entry.file);
  const jsxTypes = findJsxTypes(root);
  if (jsxTypes !== undefined) files.push(jsxTypesReference(stage, jsxTypes));

  const typesFolder = join(output, '.types');
  const generated = join(stage, 'declarations.json');
  const hasConfig = existsSync(configFile);
  writeFileSync(generated, JSON.stringify({
    ...(hasConfig ? { extends: configFile } : { include: [], exclude: [] }),
    files,
    compilerOptions: {
      ...(hasConfig ? {} : { target: 'ESNext', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'preserve', types: [], allowJs: true, skipLibCheck: true }),
      rootDir: root, outDir: typesFolder, declarationDir: typesFolder,
      noEmit: false, noEmitOnError: true, emitDeclarationOnly: true, declaration: true,
      declarationMap: false, sourceMap: false, inlineSourceMap: false, incremental: false, composite: false,
    },
  }));

  const emitted = runCompiler(compiler, root, ['-p', generated]);
  if (emitted.status !== 0) {
    libraryError(declarationMistake(
      'TypeScript couldn\'t write the package\'s type declarations',
      'Declarations are written only from code TypeScript accepts, so a published package never has broken types.',
      'Fix the errors TypeScript reports, below (`bun check` in the package shows them too), or set `declarations: false` '
        + `in the package config.\n\n${`${emitted.stdout}${emitted.stderr}`.trim()}`,
    ), hasConfig ? configFile : root);
  }

  // tsc does not emit authored `.d.ts` files again. Keep them, so published declarations that
  // import or reference them still find them. The stage's own files are not the author's: the JSX
  // reference names this machine's path, which exists nowhere the package is installed. An app that
  // uses the package has the JSX types already.
  const listed = runCompiler(compiler, root, ['-p', generated, '--listFilesOnly', '--pretty', 'false']);
  const authoredTypes: string[] = [];
  const staged = relative(root, resolve(stage));
  for (const line of listed.stdout.split(/\r?\n/).map((text) => text.trim())) {
    const source = resolve(root, line);
    const path = relative(root, source);
    if (line === '' || !source.endsWith('.d.ts') || path.startsWith('..') || path.split(sep).includes('node_modules')) continue;
    if (!staged.startsWith('..') && (path === staged || path.startsWith(staged + sep))) continue;
    const target = join(typesFolder, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    authoredTypes.push(target);
  }

  for (const entry of entries) {
    const declaration = join(typesFolder, relative(root, entry.file).replace(/\.(?:tsx?|jsx?)$/, '.d.ts'));
    if (!existsSync(declaration)) {
      libraryError(declarationMistake(
        `TypeScript wrote no declaration for the public import '${entry.path}'`,
        'Each public import gets a declaration file, so an app sees its types, and TypeScript skipped this file.',
        'Check that the tsconfig doesn\'t exclude the file, and that `allowJs` is set for a `.js` entry.',
      ), entry.file);
    }
    const file = join(output, `${entry.output}.d.ts`);
    const target = relativeSpecifier(file, declaration).replace(/\.d\.ts$/, '.js');
    const references = authoredTypes.map((typeFile) => `/// <reference path=${JSON.stringify(relativeSpecifier(file, typeFile))} />\n`).join('');
    const defaultExport = hasDefaultExport(readFileSync(declaration, 'utf8')) ? `export { default } from ${JSON.stringify(target)};\n` : '';
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${references}export * from ${JSON.stringify(target)};\n${defaultExport}`);
  }
}

/** The package's own TypeScript: a development dependency of the package, never a global one. */
function typeScriptCompiler(root: string): string {
  const manifest = findUp(root, join('node_modules', 'typescript', 'package.json'));
  if (manifest === undefined) {
    libraryError(declarationMistake(
      'The package has no TypeScript installed to write its type declarations',
      'Declarations are written by the package\'s own TypeScript, so they match the version it is checked with.',
      'Add `typescript` to the package\'s `devDependencies` and install it, or set `declarations: false` in the package config.',
      { before: '"devDependencies": {}', after: '"devDependencies": { "typescript": "^5.9.0" }' },
    ), join(root, 'package.json'));
  }
  return join(dirname(manifest), 'bin', 'tsc');
}

/** The package's type declarations can't be written (AW-K003). */
function declarationMistake(what: string, why: string, fix: string, example?: Explanation['example']): Explanation {
  return { what, why, fix, ...(example === undefined ? {} : { example }), code: 'AW-K003' };
}

function runCompiler(compiler: string, root: string, args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  // `node` runs tsc where Node is the runtime, and Bun runs it where Bun is.
  const result = spawnSync(process.execPath, [compiler, ...args], { cwd: root, windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? String(result.error ?? '') };
}

/**
 * The framework's JSX types (`@auwla/compiler/jsx`, `src/jsx-types.ts`), from the package's
 * installation or else the compiler's own. Found under `node_modules`, so a path keeps it there.
 */
function findJsxTypes(root: string): string | undefined {
  const path = join('node_modules', '@auwla', 'compiler', 'src', 'jsx-types.ts');
  return findUp(root, path) ?? findUp(dirname(createRequire(import.meta.url).resolve('yuku')), path);
}

/**
 * A declaration file that imports the JSX types. They are TypeScript source, which `tsc` would
 * emit, and outside `rootDir`, if they were a file of the program. Imported from `node_modules`,
 * they are a library's, which it only reads.
 */
function jsxTypesReference(stage: string, jsxTypes: string): string {
  const file = join(stage, 'jsx-types.d.ts');
  const specifier = jsxTypes.replace(/\.ts$/, '').split(sep).join('/');
  writeFileSync(file, `import type {} from ${JSON.stringify(specifier)};\n`);
  return file;
}

/** `path` under the nearest folder from `from` upwards that has it. */
function findUp(from: string, path: string): string | undefined {
  let directory = from;
  while (true) {
    const candidate = join(directory, path);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

function relativeSpecifier(from: string, to: string): string {
  const path = relative(dirname(from), to).split(sep).join('/');
  return path.startsWith('./') || path.startsWith('../') ? path : `./${path}`;
}

export function hasDefaultExport(source: string, lang: 'ts' | 'tsx' = 'ts'): boolean {
  const { program } = parse(source, { lang, sourceType: 'module' });
  type Statement = { type: string; specifiers?: { exported?: { name?: string; value?: string } }[] };
  return (program.body as unknown as Statement[]).some((statement) => {
    return statement.type === 'ExportDefaultDeclaration'
      || (statement.type === 'ExportNamedDeclaration' && (statement.specifiers ?? []).some((specifier) => {
        return specifier.exported?.name === 'default' || specifier.exported?.value === 'default';
      }));
  });
}
