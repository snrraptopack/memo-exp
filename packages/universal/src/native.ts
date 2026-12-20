import type { SourceLanguage } from '@auwla/compiler';
import { createAuwlaSource } from '@auwla/jsx-plus/language';
import { BUILT_IN_NAMES } from './components.ts';
import { resolveBuiltIns } from './resolve.ts';

/**
 * The universal built-ins for a native renderer, such as the Lynx experiment
 * (`experiments/universal-lynx`).
 *
 * Each bare built-in tag becomes its lowercase name: `View` becomes `view`, `TextInput` becomes
 * `textinput`. The compiler then treats it as an element, and the renderer's runtime creates the
 * native element for that name. Lowercasing keeps every name's width, so the JSX+ source map
 * still points at what the author wrote.
 *
 * Props stay as written. The compiler turns `onPress` into its `press` event site and
 * `onChangeText` into `changetext`, which the renderer binds to its host's events. A local
 * `<style>` marks the built-ins as it marks elements (`createAuwlaSource`), so the scope
 * attributes reach the renderer in the template.
 *
 * Nothing here depends on a native platform: the renderer owns that.
 */
export function universalNativeLanguage(): SourceLanguage {
  const source = createAuwlaSource({ hostComponents: BUILT_IN_NAMES });

  // Import collection and compilation ask for the same module: keep one result per input.
  const cache = new WeakMap<ReturnType<SourceLanguage['toTsx']>, ReturnType<SourceLanguage['toTsx']>>();

  return {
    extensions: source.extensions,
    toTsx(text, path) {
      const normalized = source.toTsx(text, path);
      const cached = cache.get(normalized);
      if (cached !== undefined) {
        return cached;
      }

      const output = { ...normalized, code: lowercaseBuiltIns(normalized.code) };
      cache.set(normalized, output);
      return output;
    },
  };
}

/** Replace each bare built-in tag's name with its lowercase form, keeping every offset. */
function lowercaseBuiltIns(code: string): string {
  const { tags } = resolveBuiltIns(code, BUILT_IN_NAMES);
  const names: { readonly start: number; readonly end: number }[] = [];

  for (const tag of tags) {
    names.push(tag.opening);
    if (tag.closing !== undefined) {
      names.push(tag.closing);
    }
  }

  names.sort((left, right) => left.start - right.start);

  const parts: string[] = [];
  let cursor = 0;
  for (const name of names) {
    parts.push(code.slice(cursor, name.start), code.slice(name.start, name.end).toLowerCase());
    cursor = name.end;
  }
  parts.push(code.slice(cursor));

  return parts.join('');
}
