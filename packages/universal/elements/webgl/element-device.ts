/**
 * The way to a phone's graphics chip: an element of ours that nobody sees, `auwla-webgl`, whose one method takes the
 * commands of any WebGL context and answers questions. Any Lynx that takes an element of ours can have it. Android's is in
 * `android/`, and an iPhone's needs nothing else on this side.
 *
 * A canvas need not be on the page, and Lynx only calls the methods of an element that is. So all of them go through this
 * one, by the names of their canvases.
 *
 * Lynx makes an element's own part with the next flush, which is too late for an app that asks for a uniform's place as its
 * first page is built. So an app that has WebGL is flushed once before it is built, with nothing but this on the page.
 */
import { flushElementTree, isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { nativePage } from '../../lynx/tree/attached-page';
import type { Batch } from './commands';
import type { Answer, Device, Question } from './device';

/** What the element gives back. */
interface Said {
  readonly json?: string;
  /** Bytes, as JSON with a whole number for each four of them, and how many they are. */
  readonly words?: string;
  readonly size?: number;
}

/** Lynx 4.3 gives the page no memory either, only a value that it cannot read. The engine makes this of JSON by itself. */
function answerFrom({ json, words, size }: Said): Answer {
  return words === undefined ? { json } : { bytes: new Int32Array(JSON.parse(words) as number[]).buffer.slice(0, size) };
}

/** How many characters are made a text of at once. More could be too many arguments for one call. */
const AT_ONCE = 8192;

/**
 * `bytes` as a text with one character for each. Lynx 4.3 takes no memory from the page, only numbers and texts
 * (`Value::ToLepusValue` drops an `ArrayBuffer`), and a text is by far the quickest of them.
 *
 * Lynx ends a text at its first zero, so a zero goes as 256: the player takes the low eight bits of each character.
 */
function textOf(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let from = 0; from < bytes.length; from += AT_ONCE) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(from, from + AT_ONCE) as unknown as number[]));
  }
  return parts.join('').split('\0').join('\u0100');
}

/** For a question alone. */
const NOTHING: Batch = { commands: new ArrayBuffer(0), texts: [], pictures: [] };

export class ElementDevice implements Device {
  private element: ElementRef | undefined;
  /** The canvases whose last frame came before the one before it was drawn, as far as the page knows. */
  private readonly behind = new Set<string>();

  open(): void {
    this.behind.clear();
    const { element: page, pageId } = nativePage();
    this.element = __CreateElement('auwla-webgl', pageId);
    __SetInlineStyles(this.element, 'position: absolute; left: 0px; top: 0px; width: 1px; height: 1px; opacity: 0;');
    __AppendElement(page, this.element);
    flushElementTree();
  }

  tell(canvas: string, batch: Batch, isFrame: boolean): boolean {
    const answer = this.call(canvas, batch, isFrame, { ask: '' });
    if (isFrame) {
      this.noteBehind(canvas, answer);
    }
    return answer !== undefined;
  }

  isBehind(): boolean {
    for (const canvas of this.behind) {
      this.noteBehind(canvas, this.call(canvas, NOTHING, false, { ask: 'behind' }));
    }
    return this.behind.size > 0;
  }

  private noteBehind(canvas: string, answer: Answer | undefined): void {
    if (answer?.json === '1') {
      this.behind.add(canvas);
    } else {
      this.behind.delete(canvas);
    }
  }

  ask(canvas: string, batch: Batch, question: Question): Answer | undefined {
    return this.call(canvas, batch, false, question);
  }

  private call(canvas: string, { commands, texts, pictures }: Batch, isFrame: boolean, question: Question): Answer | undefined {
    if (this.element === undefined || isDestroyed()) {
      return undefined;
    }
    const { ask, numbers = [], texts: words = [] } = question;
    const value = { canvas, commands: textOf(new Uint8Array(commands)), texts, pictures, isFrame, ask, numbers, words };
    let answer: Answer | undefined;
    __InvokeUIMethod(this.element, 'auwlaGl', value, ({ code, data }) => {
      if (code === 0) {
        answer = answerFrom(data as Said);
      }
    });
    return answer;
  }
}
