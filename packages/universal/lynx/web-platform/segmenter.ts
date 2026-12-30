/**
 * `Intl.Segmenter`, which Lynx's engine lacks: a text by what a person sees as one letter, or by its words. A chat asks
 * it how many emoji a message is, as `❤️‍🔥` is one and four characters to a program.
 *
 * It follows the rules of Unicode for letters (https://unicode.org/reports/tr29/#Grapheme_Cluster_Boundary_Rules), but
 * for a few of Indian scripts. Words are what stands between spaces and signs, so for Chinese, Japanese and Thai, which
 * write none, a browser's own is better. Sentences are left out.
 */
import { defineMissing } from './define';

type Granularity = 'grapheme' | 'word';

interface Segment {
  readonly segment: string;
  readonly index: number;
  readonly input: string;
  readonly isWordLike?: boolean;
}

/**
 * One letter, as it is seen. In order: the end of a line on Windows; a flag, which is two letters of its own kind; an
 * emoji, or several joined into one, such as a family; a Korean syllable written in its parts; any other letter; the
 * end of a line. Each takes along what is added to it: accents, the choice between a sign and an emoji, skin colors.
 *
 * It is made for the first text that asks, from thousands of characters (`src/build/patterns.ts`).
 */
function letterFrom(input: string, index: number): string {
  graphemes ??= /\r\n|[\u{1f1e6}-\u{1f1ff}]{2}[\p{M}\p{Emoji_Modifier}\u200c\u200d\ufe0e\ufe0f\u{e0020}-\u{e007f}]*|\p{Extended_Pictographic}[\p{M}\p{Emoji_Modifier}\u200c\u200d\ufe0e\ufe0f\u{e0020}-\u{e007f}]*(?:(?<=\u200d)\p{Extended_Pictographic}[\p{M}\p{Emoji_Modifier}\u200c\u200d\ufe0e\ufe0f\u{e0020}-\u{e007f}]*)*|[\u1100-\u115f\ua960-\ua97c]*(?:[\uac00-\ud7a3]|[\u1160-\u11a7])[\u1160-\u11ff]*[\p{M}\p{Emoji_Modifier}\u200c\u200d\ufe0e\ufe0f\u{e0020}-\u{e007f}]*|[^\r\n][\p{M}\p{Emoji_Modifier}\u200c\u200d\ufe0e\ufe0f\u{e0020}-\u{e007f}]*|[\r\n]/gu;
  graphemes.lastIndex = index;
  return graphemes.exec(input)![0];
}

function wordFrom(input: string, index: number): string {
  words ??= /[\p{L}\p{N}\p{M}_]+(?:['’.][\p{L}\p{N}\p{M}_]+)*|\s+|[^\p{L}\p{N}\p{M}_\s]/gu;
  words.lastIndex = index;
  return words.exec(input)![0];
}

let graphemes: RegExp | undefined;
let words: RegExp | undefined;

class Segments {
  constructor(private readonly input: string, private readonly granularity: Granularity) {}

  * [Symbol.iterator](): Generator<Segment> {
    const { input, granularity } = this;
    for (let index = 0; index < input.length;) {
      const segment = granularity === 'word' ? wordFrom(input, index) : letterFrom(input, index);
      yield { segment, index, input, ...(granularity === 'word' ? { isWordLike: /[\p{L}\p{N}]/u.test(segment) } : {}) };
      index += segment.length;
    }
  }

  /** The segment that holds the character at `index`. */
  containing(index = 0): Segment | undefined {
    for (const segment of this) {
      if (index >= segment.index && index < segment.index + segment.segment.length) {
        return segment;
      }
    }
    return undefined;
  }
}

export class Segmenter {
  private readonly locale: string;
  private readonly granularity: Granularity;

  constructor(locales?: string | readonly string[], options: { readonly granularity?: string } = {}) {
    const { granularity = 'grapheme' } = options;
    if (granularity !== 'grapheme' && granularity !== 'word') {
      throw new RangeError(`auwla: Intl.Segmenter knows "grapheme" and "word" on a native page, and not "${granularity}".`);
    }
    this.locale = (typeof locales === 'string' ? locales : locales?.[0]) ?? 'en-US';
    this.granularity = granularity;
  }

  segment(text: string): Segments {
    return new Segments(String(text), this.granularity);
  }

  resolvedOptions(): { readonly locale: string; readonly granularity: Granularity } {
    return { locale: this.locale, granularity: this.granularity };
  }

  static supportedLocalesOf(locales?: string | readonly string[]): string[] {
    return locales === undefined ? [] : [locales].flat() as string[];
  }
}

// Before any of the app's modules run: the page's entry imports this file before them.
if (__MAIN_THREAD__) {
  defineMissing('Intl', {});
  const intl = (globalThis as unknown as { Intl: { Segmenter?: unknown } }).Intl;
  intl.Segmenter ??= Segmenter;
}
