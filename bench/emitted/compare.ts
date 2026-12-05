/**
 * Compare the code two checkouts of the compiler emit for the same sources.
 *
 * A change that is meant to leave a program's output alone can be checked without timing it:
 * if every emitted module is identical, no benchmark of those modules can move. Where the
 * output differs, the counts of runtime observations show which way it moved
 * (`wiki3/measurements.md`).
 *
 *   bun bench/emitted/compare.ts <baseline checkout> [files…]
 *
 * With no files, every `.tsx` source under `bench/` and `examples/` is compared. Each file is
 * compiled with the program files it imports by relative path, as its application would
 * compile them: compiled alone, an imported helper would look like foreign code. A file that
 * still does not compile (an import through an alias or a package) is counted as such.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { Glob } from 'bun';

const [baselineArgument, ...fileArguments] = process.argv.slice(2);
if (baselineArgument === undefined) {
  throw new Error('usage: bun bench/emitted/compare.ts <baseline checkout> [files…]');
}

const root = resolve(import.meta.dir, '../..');
const baseline = await import(resolve(baselineArgument, 'packages/compiler/src/index.ts'));
const current = await import(resolve(root, 'packages/compiler/src/index.ts'));

function sourceFiles(): string[] {
  if (fileArguments.length > 0) {
    return fileArguments;
  }
  const found: string[] = [];
  for (const pattern of ['bench/**/*.tsx', 'examples/**/*.tsx']) {
    for (const file of new Glob(pattern).scanSync(root)) {
      // Other frameworks' adapters and the pinned upstream suite are not auwla sources.
      if (file.includes('node_modules') || file.includes('/upstream/') || file.includes('/dist/')) {
        continue;
      }
      if (/\/adapters\/(?!auwla)/.test(file)) {
        continue;
      }
      found.push(file);
    }
  }
  return found.sort();
}

const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

/** The file a relative specifier names, trying the extensions a bundler would. */
function resolveImport(importer: string, specifier: string): string | null {
  const base = resolve(dirname(importer), specifier);
  for (const extension of EXTENSIONS) {
    const candidate = base + extension;
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/** `file` and every program file it reaches through relative imports, keyed `./path`. */
function program(file: string): Record<string, string> {
  const modules: Record<string, string> = {};
  const pending = [resolve(root, file)];

  while (pending.length > 0) {
    const path = pending.pop()!;
    const id = `./${relative(root, path).replaceAll('\\', '/')}`;
    if (id in modules) {
      continue;
    }

    const source = readFileSync(path, 'utf8');
    modules[id] = source;

    for (const match of source.matchAll(/(?:import|export)[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = resolveImport(path, match[1]!);
      // Stylesheets and other assets are not program modules.
      if (target !== null && /\.(tsx?|jsx?)$/.test(target)) {
        pending.push(target);
      }
    }
  }
  return modules;
}

function emit(compiler: { compileModules: Function }, modules: Record<string, string>, id: string): string {
  const output = compiler.compileModules(modules, { runtimePath: '@auwla/runtime' });
  return output[id] as string;
}

function count(code: string, call: string): number {
  return code.split(`${call}(`).length - 1;
}

let identical = 0;
let notAlone = 0;
const changed: string[] = [];

for (const file of sourceFiles()) {
  const modules = program(file);
  const id = `./${file.replaceAll('\\', '/')}`;

  let before: string;
  let after: string;
  try {
    before = emit(baseline, modules, id);
    after = emit(current, modules, id);
  } catch {
    notAlone++;
    continue;
  }

  if (before === after) {
    identical++;
    continue;
  }

  const snapshots = `${count(before, 'observeMutation')} -> ${count(after, 'observeMutation')}`;
  changed.push(`${file}: snapshots ${snapshots}, observeCompiled ${count(after, 'observeCompiled')}`);
}

for (const line of changed) {
  console.log(line);
}
console.log(`identical ${identical}, different ${changed.length}, not compilable alone ${notAlone}`);
