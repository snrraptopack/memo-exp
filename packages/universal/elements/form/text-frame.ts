/**
 * The box around a `<textarea>` on the desktop.
 *
 * The desktop's Lynx writes in a `<textarea>` from its very corner, whatever its padding. So a box around it has the
 * app's classes and styles, and with them the padding, the edge and the size.
 *
 * It does not say either how tall what is typed is, and never makes the field taller. So behind the field lies a copy
 * of its text that nobody sees, in the same letters and as wide. Lynx lays that out as any other text, and where the
 * box has no height of its own, the copy gives it one: with `rows="1"`, or once a script has set `height: auto`. The
 * app's `max-height` still counts, and from there on the field scrolls.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { NO_LIMIT } from '../../src/shared/lynx-names';
import { followText } from '../../lynx/tree/elements';

/** What the copy and the field are in: all of the box but its padding. */
const INSIDE = 'position: relative; display: flex; flex-direction: column; flex: 1 1 auto; width: 100%; min-height: 0px; overflow: hidden;';

/** The copy keeps its height where the box is less tall. */
const COPY = 'visibility: hidden; flex: none; width: 100%;';

/** The field lies over the copy, and has nothing drawn around it. */
const FIELD = 'position: absolute; top: 0px; left: 0px; width: 100%; height: 100%; min-width: 0px; min-height: 0px; '
  + `max-width: ${NO_LIMIT}; max-height: ${NO_LIMIT}; `
  + 'margin: 0px; padding: 0px; border-width: 0px; border-radius: 0px; background: transparent; box-shadow: none; '
  + 'outline-width: 0px; opacity: 1; transform: none; animation: none;';

export class TextFrame {
  /** The box, which stands in the page for the field. */
  readonly element: ElementRef;
  private readonly inside: ElementRef;

  constructor(pageId: number, private readonly field: ElementRef) {
    this.element = __CreateView(pageId);
    this.inside = __CreateView(pageId);
    const copy = __CreateText(pageId);
    __SetInlineStyles(copy, COPY);
    const words = __CreateRawText(lastLineToo(''));
    __AppendElement(copy, words);
    __AppendElement(this.inside, copy);
    __AppendElement(this.inside, field);
    __AppendElement(this.element, this.inside);
    followText(field, (text) => __SetAttribute(words, 'text', lastLineToo(text)));
  }

  /** The classes of the field, which the box has too. */
  showClasses(classes: string): void {
    __SetClasses(this.element, classes === '' ? '' : `aw-frame ${classes}`);
  }

  /** The field's own `style`, and how many `rows` it has at least. */
  showStyle(style: string, rows: number): void {
    __SetInlineStyles(this.element, style);
    // Elsewhere the box has a height for its rows already.
    const isLeast = rows > 1 && /(?:^|;)\s*height\s*:\s*auto\s*(?:;|$)/.test(style);
    __SetInlineStyles(this.inside, isLeast ? `${INSIDE} min-height: ${rows * 1.5}em;` : INSIDE);
    __SetInlineStyles(this.field, FIELD);
  }
}

/** A text with something in its last line, which has no height without. */
function lastLineToo(text: string): string {
  return text === '' || text.endsWith('\n') ? `${text}x` : text;
}
