import type { SourceLanguage } from '@auwla/compiler';
import { auwlaSource } from '@auwla/jsx-plus/language';
import { rewriteTags, type TagEdit } from './edits.ts';
import { resolveBuiltIns } from './resolve.ts';

/** A renderer provides ordinary TSX definitions for the built-ins it implements. */
export type ComponentDefinitions<Name extends string> = {
  readonly [Component in Name]: (alias: string) => string;
};

function availableAlias(name: string, used: Set<string>): string {
  let alias = `__AwUniversal${name}`;

  while (used.has(alias)) {
    alias += '_';
  }

  used.add(alias);
  return alias;
}

export function universalLanguage<Name extends string>(names: readonly Name[], definitions: ComponentDefinitions<Name>): SourceLanguage {
  // Import collection and compilation ask for the same module. Keep one
  // result per normalized module without retaining old versions.
  const cache = new WeakMap<ReturnType<SourceLanguage['toTsx']>, ReturnType<SourceLanguage['toTsx']>>();
  const possibleBuiltIn = new RegExp(`<(?:${names.join('|')})\\b`);

  return {
    extensions: auwlaSource.extensions,
    toTsx(text, path) {
      const normalized = auwlaSource.toTsx(text, path);
      if (!possibleBuiltIn.test(normalized.code)) {
        return normalized;
      }

      const cached = cache.get(normalized);
      if (cached !== undefined) {
        return cached;
      }

      const { tags, usedNames } = resolveBuiltIns(normalized.code, names);
      if (tags.length === 0) {
        cache.set(normalized, normalized);
        return normalized;
      }

      const aliases = new Map<Name, string>();
      const declarations: string[] = [];
      const edits: TagEdit[] = [];

      for (const tag of tags) {
        let alias = aliases.get(tag.name);
        if (alias === undefined) {
          alias = availableAlias(tag.name, usedNames);
          aliases.set(tag.name, alias);
          declarations.push(definitions[tag.name](alias));
        }

        edits.push({ ...tag.opening, alias });
        if (tag.closing !== undefined) {
          edits.push({ ...tag.closing, alias });
        }
      }

      const rewritten = rewriteTags(normalized.code, edits);
      const output = {
        ...normalized,
        code: `${rewritten.code}\n${declarations.join('\n')}\n`,
        origin: {
          original(offset: number) {
            return normalized.origin.original(rewritten.origin.original(offset));
          },
        },
      };

      cache.set(normalized, output);
      return output;
    },
  };
}
