/**
 * `<text>` in an `<svg>`, on a phone. Its Lynx draws words itself, all in the phone's usual font: bold and light ones look the
 * same, no font of the app's own is used, and a part of a line, `<tspan>`, may not say anything of itself.
 *
 * So words that say more than their size are given to Lynx as outlines, as on the desktop. The phone tells them for whole
 * words, so letters that join, as Arabic's do, are joined. It is asked by a method of our own `<svg>` element, which answers
 * at once (`SvgBehavior.java`, `Drawing.m`). Lynx only calls it on an element that is on the page: a drawing that is new has
 * Lynx's own words for a frame, unless another one was there before it.
 *
 * Emoji have no outlines. A `<text>` with one stays Lynx's.
 *
 * Only a phone's page has this file, and only of an app with such words (`src/build/native-build.ts`). A desktop's has
 * `desktop-words.ts`.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { isPhone } from '../../lynx/platform';
import { afterAnyFlush, afterFlush } from '../../lynx/tree/flush';
import type { NativeNode } from '../../lynx/tree/native-tree';
import type { Font } from '../canvas/paint';
import { rewriteDrawingsBy } from './redraw';
import { withWords, type Look, type Outline, type Outlines } from './words';

/** How many texts are kept. A chart that moves says the same words in each frame. */
const MOST_TEXTS = 300;

/** What Lynx answers for a method that an element does not have, as in Lynx's own app for trying pages. */
const NO_SUCH_METHOD = 3;

/** How often a drawing is asked again that did not answer. */
const MOST_TRIES = 3;

interface Answer {
  readonly width: number;
  readonly ascent: number;
  readonly descent: number;
  readonly path?: string | null;
}

/** The outlines known, the latest at the end. A null for words that have none. */
const known = new Map<string, Outline | null>();

/** Whether this app's `<svg>` has the method. */
let isThere = true;

/** The element that answered last. Any will do. */
let answering: NativeNode | undefined;

/** How often each drawing was asked in vain, and what waits for it to be on the page. */
const tries = new WeakMap<NativeNode, number>();
const waiting = new WeakMap<NativeNode, Promise<void>>();

function ask(element: ElementRef, words: string, { size, weight, italic, families }: Font): Answer | undefined {
  let answer: Answer | undefined;
  __InvokeUIMethod(element, 'auwlaWords', { text: words, size, weight, italic, families }, ({ code, data }) => {
    if (code === 0) {
      answer = data as Answer;
    } else if (code === NO_SUCH_METHOD) {
      isThere = false;
    }
  });
  return answer;
}

function outlineFrom({ width, ascent, descent, path }: Answer, { size }: Font): Outline | null {
  return typeof path !== 'string' ? null : { width, reach: [ascent / size, descent / size], path };
}

const outlines: Outlines = {
  of(words, font, drawing) {
    const key = `${font.size} ${font.weight} ${font.italic} ${font.families};${words}`;
    let outline = known.get(key);
    if (outline === undefined) {
      if (!isThere || isDestroyed() || !(font.size > 0)) {
        return null;
      }
      for (const asked of new Set([answering, drawing])) {
        const answer = asked?.element === undefined || !asked.isConnected || !isThere ? undefined : ask(asked.element, words, font);
        if (answer !== undefined) {
          answering = asked;
          outline = outlineFrom(answer, font);
          break;
        }
      }
      if (outline === undefined) {
        return isThere && (tries.get(drawing) ?? 0) < MOST_TRIES ? undefined : null;
      }
    }
    known.delete(key);
    known.set(key, outline);
    if (known.size > MOST_TEXTS) {
      known.delete(known.keys().next().value!);
    }
    return outline;
  },
  pending(_words, _font, drawing) {
    let shown = waiting.get(drawing);
    if (shown === undefined) {
      // One that is on no page yet need not hurry the next flush.
      const isOnPage = drawing.isConnected;
      if (isOnPage) {
        tries.set(drawing, (tries.get(drawing) ?? 0) + 1);
      }
      shown = new Promise<void>((resolve) => { (isOnPage ? afterFlush : afterAnyFlush)(resolve); }).then(() => { waiting.delete(drawing); });
      waiting.set(drawing, shown);
    }
    return shown;
  },
  isNeeded: ({ font, spacing, baseline }: Look, attributes, inside) => (
    font.weight !== 400 || font.italic || spacing !== 0 || !/^(?:auto|alphabetic|baseline)$/.test(baseline)
    || !USUAL.test(font.families) || inside.includes('<') || !hasPlainSize(attributes) || attributes.get('fill')?.startsWith('url(') === true
    || [...attributes.keys()].some((name) => !LYNX_KNOWS.test(name))
  ),
};

/** What Lynx's own words follow, or what does not matter to them once the look is plain. */
const LYNX_KNOWS = /^(?:id|x|y|fill|transform|text-anchor|font-(?:size|family|weight|style)|letter-spacing|(?:dominant|alignment)-baseline)$/;

/** Lynx takes the size from the `<text>` alone, as a number. */
function hasPlainSize(attributes: ReadonlyMap<string, string>): boolean {
  return /^\s*[\d.]+(?:px)?\s*$/.test(attributes.get('font-size') ?? '');
}

/** Families whose first is the phone's usual font, which is Lynx's too. */
const USUAL = /^\s*["']?(?:sans-serif|system-ui|ui-sans-serif|-apple-system|BlinkMacSystemFont|Roboto|Arial|Helvetica)["']?\s*(?:,|$)/i;

rewriteDrawingsBy('phone words in drawings', (text, drawing, after) => (
  !text.includes('<text') || !isPhone() ? text : withWords(text, drawing, after, outlines)
));
