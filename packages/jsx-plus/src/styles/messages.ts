/**
 * Every `<style>` error, in the compiler's shape (`Explanation`; `../messages.ts` has the markup's).
 * Codes: CSS1001–CSS1003 the `<style>` tag and its place, CSS2001 conditions (`@.class:`, `@700:`
 * and `@700 { }`), CSS3001 `@use` and named styles, CSS3002 local styles. Codes and ranges are in
 * `wiki/language/spec/styles.md` and its companions; the wording is not pinned there.
 */
import type { Explanation } from '../diagnostics';

/** `class` or `viewport`: which kind of condition a message is about, and how it is written. */
type ConditionKind = 'class' | 'viewport';

function written(kind: ConditionKind): string {
  return kind === 'class' ? '`@.name:`' : '`@700:`';
}

export const CSS_MESSAGES = {
  // The `<style>` tag (CSS1001–CSS1003).
  nestedStyle: (): Explanation => ({
    what: 'This `<style>` is inside markup or a nested function',
    why: 'Styles are read when the app is built, so a `<style>` block stands on its own, at the top of the module or directly in a component\'s body.',
    fix: 'Move the `<style>` block to the component\'s body, before its `return`, or to the top of the module.',
    example: { before: 'return <div>\n  <style>…</style>\n</div>', after: '<style>…</style>\nreturn <div>…</div>' },
    code: 'CSS1003',
  }),
  styleTag: (): Explanation => ({
    what: 'This `<style>` tag has attributes it doesn\'t accept',
    why: 'A style block is local to its component, global with `global`, or a named style others reuse with `id="…"`; nothing else changes how it applies.',
    fix: 'Write `<style>`, `<style global>`, or `<style id="name">` at the top of the module.',
    example: { before: '<style scoped>', after: '<style>' },
    code: 'CSS1001',
  }),
  namedStyle: (id: string, empty: boolean): Explanation => ({
    what: empty ? 'This named `<style>` has an empty `id`' : `The named style "${id}" is declared inside a component`,
    why: 'Other modules reuse a named style by its `id` with `@use`, so it needs a name and lives at the top of the module, where it can be found.',
    fix: empty ? 'Give the style a name.' : 'Move it to the top of the module, outside the component.',
    example: { before: '<style id="">', after: '<style id="card-look">' },
    code: 'CSS1001',
  }),
  unclosedStyle: (): Explanation => ({
    what: 'This `<style>` block has no `</style>`',
    why: 'The CSS runs to its `</style>`, so without one the rest of the file would be read as CSS.',
    fix: 'Add `</style>` after the last rule.',
    example: { before: '<style>\n  .card { padding: 8px; }', after: '<style>\n  .card { padding: 8px; }\n</style>' },
    code: 'CSS1002',
  }),

  // Conditions (CSS2001).
  conditionSpacing: (kind: ConditionKind): Explanation => ({
    what: `This ${kind} condition is joined to the value before it`,
    why: `A ${written(kind)} condition starts a new value, so it is set apart from the one before it.`,
    fix: 'Put a space or a comment before the `@`.',
    example: { before: 'color: black@.dark:white;', after: 'color: black @.dark:white;' },
    code: 'CSS2001',
  }),
  className: (): Explanation => ({
    what: '`@.` has no class name after it',
    why: 'A class condition applies its value while the element has that class, so it names the class right after `@.`.',
    fix: 'Write the class name directly after `@.`, with no space.',
    example: { before: 'color: black @. dark:white;', after: 'color: black @.dark:white;' },
    code: 'CSS2001',
  }),
  viewportWidth: (): Explanation => ({
    what: 'This viewport width isn\'t a plain number of pixels, `em` or `rem`',
    why: 'A viewport condition applies from that width up, so it needs a width that doesn\'t depend on the element: a number with no unit (pixels), `px`, `em` or `rem`.',
    fix: 'Write the width as a number, such as `@700`, or with `px`, `em` or `rem`.',
    example: { before: 'padding: 8px @50%:16px;', after: 'padding: 8px @700:16px;' },
    code: 'CSS2001',
  }),
  conditionColon: (kind: ConditionKind): Explanation => ({
    what: `This ${kind} condition has no \`:\` before its value`,
    why: `A ${written(kind)} condition is followed by \`:\` and the value it applies.`,
    fix: 'Add `:` right after the condition.',
    example: kind === 'class'
      ? { before: 'color: black @.dark white;', after: 'color: black @.dark:white;' }
      : { before: 'padding: 8px @700 16px;', after: 'padding: 8px @700:16px;' },
    code: 'CSS2001',
  }),
  groupBrace: (): Explanation => ({
    what: 'This viewport group has no `{` after its width',
    why: 'A viewport group `@700 { … }` holds the declarations that apply from that width up, between braces.',
    fix: 'Add `{` after the width, and `}` after the declarations.',
    example: { before: '@700 padding: 24px;', after: '@700 { padding: 24px; }' },
    code: 'CSS2001',
  }),
  groupPlace: (): Explanation => ({
    what: 'This viewport group is inside `@keyframes`, `@font-face` or another rule that only holds descriptors',
    why: 'A viewport group becomes a `@media` rule around style rules, and those rules can\'t hold one.',
    fix: 'Move the group into a style rule, or use `@media` around the whole rule.',
    code: 'CSS2001',
  }),
  groupDeclaration: (): Explanation => ({
    what: 'This declaration in a viewport group has no selector it applies to',
    why: 'A declaration in `@700 { … }` applies to the elements of the style rule around the group, and there is none.',
    fix: 'Put the group inside a style rule.',
    example: { before: '@700 { padding: 24px; }', after: '.card {\n  @700 { padding: 24px; }\n}' },
    code: 'CSS2001',
  }),
  conditionalImportant: (): Explanation => ({
    what: 'This conditional declaration has a `!` that isn\'t a final `!important`',
    why: 'Each condition becomes its own declaration, and only `!important` at the end can be copied to each of them.',
    fix: 'Write `!important` at the end of the declaration, or remove it.',
    code: 'CSS2001',
  }),
  conditionValue: (kind: ConditionKind): Explanation => ({
    what: `This ${kind} condition has no value after its \`:\``,
    why: `A ${written(kind)} condition applies the value written after it, and there is none.`,
    fix: 'Write the value after the `:`, or remove the condition.',
    example: { before: 'color: black @.dark:;', after: 'color: black @.dark:white;' },
    code: 'CSS2001',
  }),
  baseValue: (): Explanation => ({
    what: 'This conditional declaration has no value before its first condition',
    why: 'The value before the conditions applies when none of them does, so the declaration needs one.',
    fix: 'Write the usual value first, then the conditions.',
    example: { before: 'color: @.dark:white;', after: 'color: black @.dark:white;' },
    code: 'CSS2001',
  }),
  conditionPlace: (): Explanation => ({
    what: 'These conditions aren\'t in a style rule',
    why: 'Each condition is added to the selector of the rule around it, and here there is no such rule (or it is `@keyframes` or `@font-face`).',
    fix: 'Write the declaration inside a style rule such as `.card { … }`.',
    code: 'CSS2001',
  }),
  incompleteCondition: (): Explanation => ({
    what: 'This condition isn\'t part of a complete property declaration',
    why: 'A condition is one value of a property, written `property: value @.name:value;` inside a style rule.',
    fix: 'Write it in a declaration, after the property\'s usual value.',
    example: { before: '.card { @.dark:white; }', after: '.card { color: black @.dark:white; }' },
    code: 'CSS2001',
  }),
  conditionBlock: (): Explanation => ({
    what: 'This rule with conditions has no closing `}`',
    why: 'The conditions are rewritten rule by rule, so each rule has to end where it should.',
    fix: 'Add the `}` that closes the rule.',
    code: 'CSS2001',
  }),

  // Local styles (CSS3002).
  unexpectedBrace: (): Explanation => ({
    what: 'This `}` closes nothing',
    why: 'Each `}` in a style ends the rule its `{` opened, and no rule is open here.',
    fix: 'Remove the `}`, or add the rule it was meant to close.',
    code: 'CSS3002',
  }),
  unclosedRule: (): Explanation => ({
    what: 'This `{` in the style has no matching `}`',
    why: 'A rule\'s declarations run to its `}`, so without one the rest of the style would be read as part of it.',
    fix: 'Add the `}` after the rule\'s last declaration.',
    example: { before: '.card { padding: 8px;', after: '.card { padding: 8px; }' },
    code: 'CSS3002',
  }),
  incompleteRule: (): Explanation => ({
    what: 'This text in the style isn\'t a complete rule',
    why: 'A local style is scoped rule by rule, so each one is a selector with its declarations in braces.',
    fix: 'Write a selector and its declarations, such as `.card { padding: 8px; }`.',
    code: 'CSS3002',
  }),
  globalAtRule: (name: string): Explanation => ({
    what: `\`@${name}\` is in a local style`,
    why: `\`@${name}\` applies to the whole page, which a local style, scoped to its component, can't do.`,
    fix: `Move \`@${name}\` to a \`<style global>\` block.`,
    example: { before: `<style>\n  @${name} …\n</style>`, after: `<style global>\n  @${name} …\n</style>` },
    code: 'CSS3002',
  }),
  incompleteSelector: (): Explanation => ({
    what: 'This rule\'s selector isn\'t complete',
    why: 'A local style adds its component\'s scope to each selector, so each one has to be a complete selector.',
    fix: 'Finish the selector before its `{`.',
    example: { before: '.card > { padding: 8px; }', after: '.card > p { padding: 8px; }' },
    code: 'CSS3002',
  }),

  // `@use` and named styles (CSS3001).
  useForm: (): Explanation => ({
    what: 'This `@use` isn\'t written `@use("./Module.auwla", "style-id");` at the top level of the style',
    why: '`@use` copies a named style from another module where the style starts, so it names the module and the style\'s `id`, both as strings.',
    fix: 'Write it at the top level of the style, outside any rule, with the module path and the style id.',
    example: { before: '@use ./Cards.auwla card-look', after: '@use("./Cards.auwla", "card-look");' },
    code: 'CSS3001',
  }),
  duplicateId: (id: string): Explanation => ({
    what: `Two named styles in this module have the id "${id}"`,
    why: '`@use` finds a named style by its id, so each id names one style.',
    fix: 'Rename one of them.',
    code: 'CSS3001',
  }),
  unresolvedUse: (path: string): Explanation => ({
    what: `\`@use\` names "${path}", which can't be found`,
    why: '`@use` copies a named style from that module, so the module has to exist at that path.',
    fix: 'Correct the path. It is relative to this file, as an import is.',
    code: 'CSS3001',
  }),
  missingNamedStyle: (id: string, path: string): Explanation => ({
    what: `${path} has no named style "${id}"`,
    why: '`@use` copies the `<style id="…">` block with that id, and the module has none.',
    fix: `Check the id, or add \`<style id="${id}">\` at the top of ${path}.`,
    code: 'CSS3001',
  }),
  cyclicUse: (chain: string): Explanation => ({
    what: `These styles use each other in a circle: ${chain}`,
    why: '`@use` copies a style where it is written, so styles that use each other would copy without end.',
    fix: 'Move what they share into a third named style that both use.',
    code: 'CSS3001',
  }),
} as const;
