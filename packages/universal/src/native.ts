import type { SourceLanguage } from '@auwla/compiler';
import { createAuwlaSource } from '@auwla/jsx-plus/language';
import { BUILT_IN_NAMES, HEAD_BUILT_IN_NAMES } from './language/components.ts';
import { lowercaseTags } from './language/lowercase.ts';

/** Every built-in a native build lowercases: the shown ones, and the window menu's. */
const LOWERCASED: readonly string[] = [...BUILT_IN_NAMES, ...HEAD_BUILT_IN_NAMES];

/**
 * The universal built-ins for a native renderer, such as this package's Lynx target
 * (`lynx/`, built by `native-build.ts`).
 *
 * Each bare built-in tag becomes its lowercase name: `View` becomes `view`, `TextInput` becomes
 * `textinput`, and a `<head>`'s `Menu` and `MenuItem` become the `menu` and `menuitem` its window
 * menus are. The compiler then treats it as an element, and the renderer's runtime creates the
 * native element for that name. Lowercasing keeps every name's width, so the JSX+ source map
 * still points at what the author wrote.
 *
 * Props stay as written. The compiler turns `onClick` into its `click` event site and
 * `onChangeText` into `changetext`, which the renderer binds to its host's events: a tap is a
 * `click` on a native host, as a mouse click is in a browser. A local
 * `<style>` marks the built-ins as it marks elements (`createAuwlaSource`), so the scope
 * attributes reach the renderer in the template.
 *
 * Nothing here depends on a native platform: the renderer owns that.
 */
export function universalNativeLanguage(): SourceLanguage {
  const source = createAuwlaSource({ hostComponents: BUILT_IN_NAMES, elementComponents: HEAD_BUILT_IN_NAMES });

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

      const output = { ...normalized, code: lowercaseTags(normalized.code, LOWERCASED) };
      cache.set(normalized, output);
      return output;
    },
  };
}
