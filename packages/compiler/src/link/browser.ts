import { parse } from 'yuku';
import { is } from 'yuku/utils';
import type { ModuleArtifacts } from '../compile-program';
import { applyEdits, type Edit } from '../core/parse/text-edits';
import { importResolver } from '../core/resolve/imports';
import { findAll } from '../core/syntax';

/**
 * Blob modules have no directory for resolving relative imports. Give each
 * local dependency a stable import-map key before the host creates blob URLs.
 * This also preserves cycles. The original output and its maps stay intact.
 */
export function mapBrowserImports(
  { output, css }: Pick<ModuleArtifacts, 'output' | 'css'>,
  key: (target: string) => string,
): Record<string, string> {
  const resolve = importResolver([...Object.keys(output), ...Object.keys(css ?? {})], {});
  const linked: Record<string, string> = {};
  for (const [path, code] of Object.entries(output)) {
    const { program } = parse(code, { sourceType: 'module' });
    const edits: Edit[] = [];
    for (const node of findAll(program, ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'])) {
      const source = node.source;
      if (!source || !is.Literal(source) || typeof source.value !== 'string') continue;
      const target = resolve(source.value, path);
      if (target) {
        edits.push({ start: source.start, end: source.end, text: JSON.stringify(key(target)) });
      }
    }
    linked[path] = applyEdits(code, edits);
  }
  return linked;
}
