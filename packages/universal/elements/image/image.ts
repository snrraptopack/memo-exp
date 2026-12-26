/**
 * `<Image>` and HTML's `<img>`: Lynx's `<image>`.
 *
 * `src` is its picture, `fit` its `mode`, and `alt` what a screen reader says (an empty `alt` marks a decoration, which
 * a screen reader skips). An `<Image>` needs a size in its class: it has none of its own until the picture loads. An
 * `<img>` is as big as its picture where the CSS gives it no size (`picture.ts`).
 *
 * Lynx reports a decoded picture as `load` and a failed one as `error`, which reach `onLoad` and
 * `onError`. Neither bubbles, as on the web. Lynx's own event, with the picture's width and
 * height in its `detail`, is the handler's `event.nativeEvent`.
 *
 * https://lynxjs.org/api/elements/built-in/image
 */
import { mediaAddress } from '../../lynx/tree/media-address';
import { HTML_EVENTS, SHOWN_EVENTS, type NativeKind } from '../../lynx/tree/native-kind';
import type { ElementEvent } from '@lynx-js/type-element-api';
import { flushPage } from '../../lynx/tree/flush';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { Picture } from './picture';
import { drawingAt, drawingToFill, isDrawing, sizeOfDrawing } from './vector';

/** How `<Image fit>` fills its box, as Lynx's image `mode`. */
const FIT_MODES: Readonly<Record<string, string>> = {
  // Stretched to the box, the default on both the web and Lynx.
  fill: 'scaleToFill',
  // All of the picture, letterboxed.
  contain: 'aspectFit',
  // The box filled, the rest cropped.
  cover: 'aspectFill',
};

/** `<Image>`. */
export const image: NativeKind = {
  create(pageId) {
    return __CreateImage(pageId);
  },
  events: {
    ...SHOWN_EVENTS,
    load: { native: 'load' },
    error: { native: 'error' },
  },
  applyAttribute(element, name, value) {
    if (name === 'src') {
      // Lynx's image knows no drawing, and would tell of an error (`vector.ts`).
      __SetAttribute(element, 'src', isDrawing(value) ? '' : mediaAddress(value));
    } else if (name === 'fit') {
      __SetAttribute(element, 'mode', FIT_MODES[value ?? 'fill'] ?? 'scaleToFill');
    } else if (name === 'alt') {
      const label = value ?? '';
      __SetAttribute(element, 'accessibility-element', label !== '');
      __SetAttribute(element, 'accessibility-label', label);
    }
  },
  attributeChanged(node, name) {
    if (name === 'src') {
      showSource(node);
    }
  },
};

/** What an `<img>` or an `<Image>` is while its picture is a drawing. */
function drawnImage(kind: NativeKind): NativeKind {
  return {
    ...kind,
    create: (pageId) => __CreateElement('svg', pageId),
    applyAttribute(element, name, value) {
      if (name === 'alt') {
        kind.applyAttribute!(element, name, value);
      }
    },
  };
}

/** Which of the two an element is, for each kind. */
const drawn = new Map<NativeKind, NativeKind>();
const plain = new Map<NativeKind, NativeKind>();

/** Have `node` show the drawing that its `src` names, or be Lynx's image again. */
function showSource(node: NativeNode): void {
  const address = node.getAttribute('src');
  const kind = node.kind!;
  const usual = plain.get(kind) ?? kind;
  let next = usual;
  if (isDrawing(address)) {
    next = drawn.get(usual) ?? drawnImage(usual);
    drawn.set(usual, next);
    plain.set(next, usual);
  }
  if (next !== kind) {
    node.kind = next;
    node.swapElement(next.create(node.pageId!), false);
  }
  if (next === usual || address === null) {
    return;
  }
  const isStill = () => node.getAttribute('src') === address && node.element !== undefined;
  void drawingAt(address).then((text) => {
    if (isStill()) {
      node.runFromPage(() => {
        const size = sizeOfDrawing(text);
        __SetAttribute(node.element!, 'content', drawingToFill(text, node.picture?.fitting ?? node.getAttribute('fit') ?? undefined));
        node.picture?.sized(size);
        node.dispatchNative('load', { type: 'load', detail: size ?? {} } as unknown as ElementEvent);
        flushPage();
      });
    }
  }, () => {
    if (isStill()) {
      node.runFromPage(() => node.dispatchNative('error', { type: 'error', detail: {} } as unknown as ElementEvent));
    }
  });
}

/** `<img>`: as big as the picture to begin with. */
export const htmlImage: NativeKind = {
  ...image,
  create(pageId) {
    const element = image.create(pageId);
    __SetAttribute(element, 'auto-size', true);
    return element;
  },
  made(node) {
    node.picture = new Picture(node);
  },
  events: {
    ...HTML_EVENTS,
    load: { native: 'load', isEcho: (_element, event, node) => node.picture!.loading.isEcho(event) },
    error: { native: 'error', isEcho: (_element, event, node) => node.picture!.loading.isEcho(event) },
  },
  attributeChanged(node, name) {
    if (/^(?:style|width|height)$/i.test(name)) {
      node.picture!.fit();
    } else if (/^src$/i.test(name)) {
      node.picture!.sourceChanged();
      showSource(node);
    }
  },
};
