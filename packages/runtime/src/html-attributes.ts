/** HTML attributes whose presence alone represents true. */
const BOOLEAN_ATTRIBUTES = new Set([
  'allowfullscreen',
  'async',
  'autofocus',
  'autoplay',
  'checked',
  'controls',
  'default',
  'defer',
  'disabled',
  // It may have a value too: the name of the file. With only `true`, the browser takes the file's own.
  'download',
  'formnovalidate',
  'hidden',
  'inert',
  'ismap',
  'itemscope',
  'loop',
  'multiple',
  'muted',
  'nomodule',
  'novalidate',
  'open',
  'playsinline',
  'readonly',
  'required',
  'reversed',
  'selected',
]);

/** HTML's attributes with a word for no and one for yes. Left out, they mean neither: a picture can be dragged then. */
const WORDS = new Map([
  ['autocorrect', ['off', 'on']],
  ['contenteditable', ['false', 'true']],
  ['draggable', ['false', 'true']],
  ['spellcheck', ['false', 'true']],
  ['translate', ['no', 'yes']],
  ['writingsuggestions', ['false', 'true']],
]);

/**
 * What `true` or `false` writes for an attribute, or `null` where it is left out. The compiler has the same rule for those
 * written in the markup (`booleanAttributeText`, `compiler/src/core/plan/jsx.ts`).
 */
export function booleanText(name: string, value: boolean, html: boolean): string | null {
  const lower = name.toLowerCase();
  const words = WORDS.get(lower);
  if (words !== undefined) return words[+value]!;
  if (value) return html && BOOLEAN_ATTRIBUTES.has(lower) ? '' : 'true';
  return lower.startsWith('aria-') ? 'false' : null;
}
