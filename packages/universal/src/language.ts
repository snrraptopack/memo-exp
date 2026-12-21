import type { SourceLanguage } from '@auwla/compiler';
import { createAuwlaSource } from '@auwla/jsx-plus/language';
import { HEAD_BUILT_IN_NAMES, SCOPE_ATTRIBUTE_PREFIX } from './components.ts';
import { insertText, type Insertion } from './edits.ts';
import { lowercaseTags } from './lowercase.ts';
import { resolveBuiltIns, type TagRange } from './resolve.ts';

/**
 * A renderer provides ordinary TSX definitions for the built-ins it implements.
 *
 * `alias` is the name the definition must declare. `scopes` are the scope attributes the module's
 * `<style>` blocks put on that built-in's tags (`data-aw-s-…`, see `components.ts`), sorted. The
 * definition accepts each as a prop and puts it on the element it renders, so the module's
 * scoped CSS selects that element.
 */
export type ComponentDefinitions<Name extends string> = {
  readonly [Component in Name]: (alias: string, scopes: readonly string[]) => string;
};

/** The built-ins a renderer defines, and how to add their definitions to a module. */
export interface ComponentSet {
  readonly names: readonly string[];
  /** The insertions that prefix each built-in tag and append the definitions it uses. */
  insert(code: string): Insertion[];
}

const PREFIX = '__AwUniversal';

function availablePrefix(name: string, used: Set<string>): string {
  let prefix = PREFIX;

  while (used.has(prefix + name)) {
    prefix += '_';
  }

  used.add(prefix + name);
  return prefix;
}

export function componentInsertions<Name extends string>(
  names: readonly Name[],
  definitions: ComponentDefinitions<Name>,
): ComponentSet {
  const possibleBuiltIn = new RegExp(`<(?:${names.join('|')})\\b`);

  function insert(code: string): Insertion[] {
    if (!possibleBuiltIn.test(code)) {
      return [];
    }

    const { tags, usedNames } = resolveBuiltIns(code, names);
    const prefixes = new Map<Name, string>();
    // Every scope attribute each built-in's tags carry in this module, for its definition.
    const scopes = new Map<Name, Set<string>>();
    const insertions: Insertion[] = [];

    function prefixTag(range: TagRange, prefix: string): void {
      insertions.push({ at: range.start, text: prefix });
    }

    for (const tag of tags) {
      let prefix = prefixes.get(tag.name);
      if (prefix === undefined) {
        prefix = availablePrefix(tag.name, usedNames);
        prefixes.set(tag.name, prefix);
        scopes.set(tag.name, new Set());
      }

      for (const attribute of tag.attributes) {
        if (attribute.name.startsWith(SCOPE_ATTRIBUTE_PREFIX)) {
          scopes.get(tag.name)!.add(attribute.name);
        }
      }

      prefixTag(tag.opening, prefix);
      if (tag.closing !== undefined) {
        prefixTag(tag.closing, prefix);
      }
    }

    // One definition per built-in the module uses, written once all its scopes are known.
    const declarations: string[] = [];
    for (const [name, prefix] of prefixes) {
      const sorted = [...scopes.get(name)!].sort();
      declarations.push(definitions[name](prefix + name, sorted));
    }

    if (declarations.length > 0) {
      insertions.push({ at: code.length, text: `\n${declarations.join('\n')}\n` });
    }

    return insertions;
  }

  return { names, insert };
}

/**
 * The `.auwla` language with a renderer's built-ins. The module is normalized with the shown
 * built-ins' names as host components (`createAuwlaSource`), so a local `<style>` marks a `<View>`
 * as it marks a `<div>`. A `<head>`'s `Menu` and `MenuItem` are lowercased to the `menu` and
 * `menuitem` its window menus are (`components.ts`, `HEAD_BUILT_IN_NAMES`). Then the renderer's
 * definitions are added for the rest.
 *
 * The definitions for `Menu` and `MenuItem` are only ever added for type checking
 * (`checking.ts`): here no such tag is left by then.
 */
export function universalLanguage(components: ComponentSet): SourceLanguage {
  const headNames: readonly string[] = HEAD_BUILT_IN_NAMES;
  const shown = components.names.filter((name) => !headNames.includes(name));
  const source = createAuwlaSource({ hostComponents: shown, elementComponents: headNames });

  // Import collection and compilation ask for the same module. Keep one
  // result per normalized module without retaining old versions.
  const cache = new WeakMap<ReturnType<SourceLanguage['toTsx']>, ReturnType<SourceLanguage['toTsx']>>();
  return {
    extensions: source.extensions,
    toTsx(text, path) {
      const normalized = source.toTsx(text, path);
      const cached = cache.get(normalized);
      if (cached !== undefined) {
        return cached;
      }

      // Same width, so every offset stays where it was.
      const lowered = lowercaseTags(normalized.code, headNames);
      const insertions = components.insert(lowered);
      if (insertions.length === 0) {
        const output = lowered === normalized.code ? normalized : { ...normalized, code: lowered };
        cache.set(normalized, output);
        return output;
      }

      const rewritten = insertText(lowered, insertions);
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
