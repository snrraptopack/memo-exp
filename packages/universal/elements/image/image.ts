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
import { Picture } from './picture';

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
      __SetAttribute(element, 'src', mediaAddress(value));
    } else if (name === 'fit') {
      __SetAttribute(element, 'mode', FIT_MODES[value ?? 'fill'] ?? 'scaleToFill');
    } else if (name === 'alt') {
      const label = value ?? '';
      __SetAttribute(element, 'accessibility-element', label !== '');
      __SetAttribute(element, 'accessibility-label', label);
    }
  },
};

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
    }
  },
};
