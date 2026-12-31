/**
 * `<progress>` and `<meter>`, on every platform. Lynx has neither.
 *
 *     <progress value={sent} max={total} />        how far something has come; without a `value`, a bar that moves
 *     <meter value={0.8} high={0.7} optimum={0} /> how much of something there is, in green, yellow or red
 *
 * Each is a box with a bar in it, and in that as much as is full. `html.css` draws them, in the app's `accent-color`, and an
 * app's own rules for them (`::-webkit-progress-value`) are rules for those boxes (`src/css/css-bars.ts`).
 *
 * It is in an app only if that has one of the two (`BROWSER_PARTS`, `src/build/native-build.ts`).
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { hintsOf } from '../../lynx/styles/style-notes';
import { addKind } from '../../lynx/tree/elements';
import { SHOWN_EVENTS, type NativeKind } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { TagMembers } from '../../lynx/tree/tag-members';
import { BAR_CLASS, FILL_CLASS, VERDICT_CLASS_PREFIX } from '../../src/shared/lynx-names';
import { doneOf, meterOf, mostOf, partOf, verdictOf, type Read } from './reading';

/** What a bar goes by. */
const NUMBERS = ['value', 'max', 'min', 'low', 'high', 'optimum'] as const;

const isMeter = ({ localName }: NativeNode) => localName === 'meter';
const readerOf = (node: NativeNode): Read => (name) => node.getAttribute(name);

class Bar {
  private readonly bar: ElementRef;
  private readonly fill: ElementRef;

  constructor(private readonly node: NativeNode) {
    this.bar = __CreateView(node.pageId!);
    this.fill = __CreateView(node.pageId!);
    __AppendElement(this.bar, this.fill);
    __AppendElement(node.element!, this.bar);
    this.draw();
    this.show();
  }

  /** The bar as the app has it: with `appearance: none` it fills its element, and has no round ends of its own. */
  draw(): void {
    __SetClasses(this.bar, hintsOf(this.node).plain === true ? `${BAR_CLASS} aw-bar-plain` : BAR_CLASS);
  }

  /** Have it as full as the attributes say. */
  show(): void {
    const read = readerOf(this.node);
    if (isMeter(this.node)) {
      const meter = meterOf(read);
      this.fillTo(partOf(meter), `${VERDICT_CLASS_PREFIX}${verdictOf(meter)}`);
    } else {
      const done = doneOf(read);
      this.fillTo(done === undefined ? undefined : done / mostOf(read), done === undefined ? 'aw-bar-waits' : '');
    }
  }

  private fillTo(part: number | undefined, more: string): void {
    const { element } = this.node;
    __SetClasses(this.fill, more === '' ? FILL_CLASS : `${FILL_CLASS} ${more}`);
    __SetInlineStyles(this.fill, part === undefined ? '' : `width: ${Number((part * 100).toFixed(3))}%;`);
    __SetAttribute(element!, 'accessibility-element', true);
    __SetAttribute(element!, 'accessibility-role-description', 'progressbar');
    __SetAttribute(element!, 'accessibility-value', part === undefined ? '' : `${Math.round(part * 100)}%`);
  }
}

const bars = new WeakMap<NativeNode, Bar>();

const bar: NativeKind = {
  create: (pageId) => __CreateView(pageId),
  made(node) {
    bars.set(node, new Bar(node));
  },
  events: SHOWN_EVENTS,
  attributeChanged(node, name) {
    if ((NUMBERS as readonly string[]).includes(name)) {
      bars.get(node)!.show();
    }
  },
  stylesChanged(node) {
    bars.get(node)!.draw();
  },
};
addKind('progress', bar);
addKind('meter', bar);

/** What code reads of the two as numbers: `bar.value`, and `bar.position`, how much is done or -1 while nobody knows. */
function numbersOf(node: NativeNode): Readonly<Partial<Record<string, number>>> {
  const read = readerOf(node);
  if (isMeter(node)) {
    return { ...meterOf(read) };
  }
  const [done, max] = [doneOf(read), mostOf(read)];
  return { value: done ?? 0, max, position: done === undefined ? -1 : done / max };
}

for (const name of [...NUMBERS, 'position']) {
  const before = Object.getOwnPropertyDescriptor(TagMembers.prototype, name);
  Object.defineProperty(TagMembers.prototype, name, {
    configurable: true,
    get(this: NativeNode): unknown {
      return bars.has(this) ? numbersOf(this)[name] : before?.get?.call(this);
    },
    set(this: NativeNode, value: unknown) {
      if (!bars.has(this)) {
        before?.set?.call(this, value);
      } else if (name !== 'position') {
        this.setAttribute(name, String(value));
      }
    },
  });
}
