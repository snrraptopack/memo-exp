/**
 * Printing with `yuku`'s `print`, the only caller of it in the compiler (`wiki/compiler/toolchain.md`).
 * `strip` removes TypeScript; `core/parse/` already lowered what `strip` would drop.
 */
import { print, type Node, type PrintResult, type Program } from 'yuku';
import { CompileError } from '../diagnostics';
import type { Module } from '../syntax';
import { mapToAuthored, type MappedSource, type SourceMap } from './source-map';

/** JavaScript for `node`, TypeScript removed. */
export function printJavaScript(node: Node, path: string, source: string): string {
  return checked(print(node, { strip: true }), path, source).code;
}

/**
 * JavaScript for `program`, the emitted form of `module`, with a source map back to the authored
 * text (`source-map.ts`). yuku maps only a printed file, against the file's own text, so `program`
 * stands in for the module's program for this one synchronous print, and the module's own comes
 * back after. Nothing else runs in between, so no query sees the swap.
 */
export function printWithSourceMap(program: Program, module: Module, source: MappedSource): { code: string; map: SourceMap } {
  const own = module.program;
  const kept: Program = { ...own };
  Object.assign(own, program);
  let printed: PrintResult;
  try {
    printed = print(module, { strip: true, sourceMap: true });
  } finally {
    Object.assign(own, kept);
  }
  const { code, map } = checked(printed, source.path, source.analyzed);
  return { code, map: mapToAuthored(map!.mappings, source) };
}

function checked(result: PrintResult, path: string, source: string): PrintResult {
  // `strip` reports what it cannot convert (a runtime `namespace`, `export =`).
  // Those are not lowered yet, so they are errors rather than silently dropped.
  const dropped = result.diagnostics.find((diagnostic) => diagnostic.severity === 'error')
    ?? result.diagnostics[0];
  if (dropped !== undefined) {
    throw CompileError.at(`TypeScript construct not supported yet: ${dropped.message}`, path, source, dropped.start);
  }
  return result;
}
