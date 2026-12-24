import { resolveBuiltIns } from '../resolve.ts';

/**
 * The built-ins whose lowercase name is an HTML tag, which means something else: `<textarea>` has `onInput` where
 * `<TextArea>` has `onChangeText`. They keep a capital, so the native page can tell them apart.
 */
const NAMED_APART: Readonly<Record<string, string>> = { TextArea: 'textArea', Dialog: 'diaLog' };

/**
 * Replace each bare tag of one of `names` with its lowercase form, keeping every offset: `<View>`
 * becomes `<view>`, `<MenuItem>` becomes `<menuitem>`. A tag bound to something in scope, such as
 * an imported `Text` component, is the author's and stays as written.
 *
 * Lowercasing keeps every name's width, so the JSX+ source map still points at what the author
 * wrote.
 */
export function lowercaseTags(code: string, names: readonly string[]): string {
  const { tags } = resolveBuiltIns(code, names);
  if (tags.length === 0) {
    return code;
  }

  const ranges: { readonly start: number; readonly end: number }[] = [];
  for (const tag of tags) {
    ranges.push(tag.opening);
    if (tag.closing !== undefined) {
      ranges.push(tag.closing);
    }
  }

  ranges.sort((left, right) => left.start - right.start);

  const parts: string[] = [];
  let cursor = 0;
  for (const range of ranges) {
    const name = code.slice(range.start, range.end);
    parts.push(code.slice(cursor, range.start), NAMED_APART[name] ?? name.toLowerCase());
    cursor = range.end;
  }
  parts.push(code.slice(cursor));

  return parts.join('');
}
