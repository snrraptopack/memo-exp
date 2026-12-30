// Turning message text into pieces the bubble can show: plain text and links.

export type TextPiece = { text: string; href: string | null };

const LINK = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]}]|\bwww\.[a-z0-9-]+\.[^\s<>"']+[^\s<>"'.,;:!?)\]}]/gi;

export function linkify(text: string): TextPiece[] {
  const pieces: TextPiece[] = [];
  let index = 0;
  for (const match of text.matchAll(LINK)) {
    const start = match.index ?? 0;
    if (start > index) pieces.push({ text: text.slice(index, start), href: null });
    const raw = match[0];
    pieces.push({ text: raw, href: raw.startsWith('http') ? raw : `https://${raw}` });
    index = start + raw.length;
  }
  if (index < text.length) pieces.push({ text: text.slice(index), href: null });
  return pieces;
}

const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u;

/** One to three emoji and nothing else: shown large, without a bubble. */
export function isBigEmoji(text: string) {
  if (!EMOJI_ONLY.test(text) || /\d/.test(text)) return false;
  const graphemes = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text.trim())];
  return graphemes.length > 0 && graphemes.length <= 3;
}
