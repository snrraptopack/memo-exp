/**
 * `<img>`: Lynx's `<image>`, and for a picture that is a drawing, Lynx's `<svg>`.
 *
 * `src` is its picture, and `alt` what a screen reader says (an empty `alt` marks a decoration, which a screen reader
 * skips). It is as big as its picture where the CSS gives it no size, and fills its box by `object-fit` (`picture.ts`).
 *
 * Lynx reports a decoded picture as `load` and a failed one as `error`, which reach `onLoad` and
 * `onError`. Neither bubbles, as on the web. Lynx's own event, with the picture's width and
 * height in its `detail`, is the handler's `event.nativeEvent`.
 *
 * https://lynxjs.org/api/elements/built-in/image
 */
import type { ElementEvent } from '@lynx-js/type-element-api';
import { flushPage } from '../../lynx/tree/flush';
import { mediaAddress } from '../../lynx/tree/media-address';
import { HTML_EVENTS, type NativeKind } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { drawingOfFile } from '../svg/redraw';
import { Picture } from './picture';
import { drawingAt, drawingToFill, isDrawing, sizeOfDrawing } from './vector';

export const image: NativeKind = {
  create(pageId) {
    const element = __CreateImage(pageId);
    // As big as the picture to begin with.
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
  applyAttribute(element, name, value) {
    if (name === 'src') {
      // Lynx's image knows no drawing, and would tell of an error (`vector.ts`).
      __SetAttribute(element, 'src', isDrawing(value) ? '' : mediaAddress(value));
    } else if (name === 'alt') {
      const label = value ?? '';
      __SetAttribute(element, 'accessibility-element', label !== '');
      __SetAttribute(element, 'accessibility-label', label);
    }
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

/** What an `<img>` is while its picture is a drawing. */
const drawnImage: NativeKind = {
  ...image,
  create: (pageId) => __CreateElement('svg', pageId),
  applyAttribute(element, name, value) {
    if (name === 'alt') {
      image.applyAttribute!(element, name, value);
    }
  },
};

/** Have `node` show the drawing that its `src` names, or be Lynx's image again. */
function showSource(node: NativeNode): void {
  const address = node.getAttribute('src');
  const kind = isDrawing(address) ? drawnImage : image;
  if (kind !== node.kind) {
    node.kind = kind;
    node.swapElement(kind.create(node.pageId!), false);
  }
  if (kind === image || address === null) {
    return;
  }
  const isStill = () => node.getAttribute('src') === address && node.element !== undefined;
  void drawingAt(address).then((text) => {
    if (isStill()) {
      node.runFromPage(() => {
        const size = sizeOfDrawing(text);
        const show = () => {
          __SetAttribute(node.element!, 'content', drawingOfFile(drawingToFill(text, node.picture!.fitting), node, () => {
            // Its words or its pictures are here.
            if (isStill()) {
              node.runFromPage(() => {
                show();
                flushPage();
              });
            }
          }));
        };
        show();
        node.picture!.sized(size);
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
