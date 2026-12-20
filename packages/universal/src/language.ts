import type { SourceLanguage } from '@auwla/compiler';
import { auwlaSource } from '@auwla/jsx-plus/language';
import { insertText, type Insertion } from './edits.ts';
import { resolveBuiltIns, type TagRange } from './resolve.ts';

/** A renderer provides ordinary TSX definitions for the built-ins it implements. */
export type ComponentDefinitions<Name extends string> = {
  readonly [Component in Name]: (alias: string) => string;
};

const PREFIX = '__AwUniversal';

function availablePrefix(name: string, used: Set<string>): string {
  let prefix = PREFIX;

  while (used.has(prefix + name)) {
    prefix += '_';
  }

  used.add(prefix + name);
  return prefix;
}

export function componentInsertions<Name extends string>(names: readonly Name[], definitions: ComponentDefinitions<Name>) {
  const possibleBuiltIn = new RegExp(`<(?:${names.join('|')})\\b`);

  return function insertComponents(code: string): Insertion[] {
    if (!possibleBuiltIn.test(code)) {
      return [];
    }

    const { tags, usedNames } = resolveBuiltIns(code, names);
    const prefixes = new Map<Name, string>();
    const declarations: string[] = [];
    const insertions: Insertion[] = [];

    function prefixTag(range: TagRange, prefix: string): void {
      insertions.push({ at: range.start, text: prefix });
    }

    for (const tag of tags) {
      let prefix = prefixes.get(tag.name);
      if (prefix === undefined) {
        prefix = availablePrefix(tag.name, usedNames);
        prefixes.set(tag.name, prefix);
        declarations.push(definitions[tag.name](prefix + tag.name));
      }

      prefixTag(tag.opening, prefix);
      if (tag.closing !== undefined) {
        prefixTag(tag.closing, prefix);
      }
    }

    if (declarations.length > 0) {
      insertions.push({ at: code.length, text: `\n${declarations.join('\n')}\n` });
    }

    return insertions;
  };
}

export function universalLanguage(insertComponents: (code: string) => Insertion[]): SourceLanguage {
  // Import collection and compilation ask for the same module. Keep one
  // result per normalized module without retaining old versions.
  const cache = new WeakMap<ReturnType<SourceLanguage['toTsx']>, ReturnType<SourceLanguage['toTsx']>>();
  return {
    extensions: auwlaSource.extensions,
    toTsx(text, path) {
      const normalized = auwlaSource.toTsx(text, path);
      const cached = cache.get(normalized);
      if (cached !== undefined) {
        return cached;
      }

      const insertions = insertComponents(normalized.code);
      if (insertions.length === 0) {
        cache.set(normalized, normalized);
        return normalized;
      }

      const rewritten = insertText(normalized.code, insertions);
      const output = {
        ...normalized,
        code: rewritten.code,
        origin: {
          original(offset: number) {
            return normalized.origin.original(rewritten.original(offset));
          },
        },
      };

      cache.set(normalized, output);
      return output;
    },
  };
}
