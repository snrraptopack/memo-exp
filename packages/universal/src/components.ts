/**
 * Auwla's built-in universal components. Every renderer implements all of them, so an app that
 * uses them builds for the web and for a native host without changes (`wiki7/elements.md`).
 *
 * | Name         | What the author gets                                  |
 * | ------------ | ----------------------------------------------------- |
 * | `View`       | A container.                                          |
 * | `Text`       | A label holding one string or number.                 |
 * | `Pressable`  | Something to press: `onPress`, `disabled`.            |
 * | `TextInput`  | One line of text: `value`, `onChangeText`, `onSubmit`. |
 * | `ScrollView` | A container whose content scrolls.                    |
 *
 * Each also takes `class`, which a component's `<style>` selects as it selects any element's.
 */
export const BUILT_IN_NAMES = ['View', 'Text', 'Pressable', 'TextInput', 'ScrollView'] as const;

export type BuiltInName = typeof BUILT_IN_NAMES[number];

/**
 * The scope attributes a component's `<style>` puts on its markup start with this prefix
 * (`jsx-plus/src/styles/scopes/markers.ts`). A renderer carries them to the element it makes.
 */
export const SCOPE_ATTRIBUTE_PREFIX = 'data-aw-s-';
