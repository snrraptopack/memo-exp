/** `Intl.Segmenter` on a native page (`lynx/web-platform/segmenter.ts`), against the one of the engine the tests run in. */
import { expect, it } from 'bun:test';

(globalThis as { __MAIN_THREAD__?: boolean }).__MAIN_THREAD__ = false;
const { Segmenter } = await import('../../lynx/web-platform/segmenter');

const TEXTS = ['Hello', '😂😂', '❤️‍🔥', '👨‍👩‍👧‍👦!', '👍🏽👍', '🇬🇭🇳🇬', 'é', 'a\r\nb', '한국어', '한', '☝️ 1️⃣', '', 'Ɛyɛ dɛ', '🏴󠁧󠁢󠁥󠁮󠁧󠁿'];

it('takes a text apart into what is seen as letters, as a browser does', () => {
  for (const text of TEXTS) {
    const ours = [...new Segmenter('en', { granularity: 'grapheme' }).segment(text)];
    const theirs = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)];
    expect(ours.map(({ segment, index }) => [segment, index])).toEqual(theirs.map(({ segment, index }) => [segment, index]));
  }
});

it('gives words, and the segment at a place', () => {
  const words = new Segmenter('en', { granularity: 'word' }).segment("Don't stop, Ama");
  expect([...words].filter(({ isWordLike }) => isWordLike).map(({ segment }) => segment)).toEqual(["Don't", 'stop', 'Ama']);
  expect(words.containing(7)?.segment).toBe('stop');
  expect(() => new Segmenter('en', { granularity: 'sentence' })).toThrow('"sentence"');
});
