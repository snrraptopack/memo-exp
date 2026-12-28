/**
 * How an `<img>` fills its box, as in a browser: as big as its picture where the CSS gives it no size, and by its
 * `object-fit` where it does.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { isAndroid, isPhone } from '../../lynx/platform';
import { attributeSize } from '../../lynx/styles/attribute-size';
import { hintsWithFit } from '../../lynx/styles/object-fit';
import type { Hints } from '../../lynx/styles/style-notes';
import { afterDrawing } from '../../lynx/tree/after-drawing';
import { beforeFlush, flushPage } from '../../lynx/tree/flush';
import { listen } from '../../lynx/tree/listeners';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { mediaAddress } from '../../lynx/tree/media-address';
import { isDrawing } from './vector';
import { asksAboutPictures, Loading, sizeIn, type Size } from './loading';

/** `object-fit`, as the `mode` of Lynx's image. */
const FIT_MODES: Readonly<Record<string, string>> = {
  // Stretched to the box, which is what both do by themselves.
  fill: 'scaleToFill',
  // All of the picture, letterboxed.
  contain: 'aspectFit',
  // The box filled, the rest cropped.
  cover: 'aspectFill',
};

export class Picture {
  /** The size of the picture itself in pixels, on the desktop once it has loaded. */
  private natural: Size | undefined;
  private asked: Loading | undefined;
  /** Whether Lynx's `auto-size` is on, as it is to begin with (`image.ts`). */
  private isAutoSized = true;
  /** What `style` was when it was last shown. */
  private shownStyle = '';
  /** Whether it is laid over the box it fills (`fillFrame`). */
  private fillsFrame = false;
  /** Whether `follow` is to run with the next flush. */
  private isFollowing = false;

  constructor(private readonly node: NativeNode) {
    if (!isPhone()) {
      this.hearNaturalSize();
    } else if (asksAboutPictures()) {
      listen(node.element!, 'load', ({ detail }) => {
        this.loading.natural = sizeIn(detail);
      }, {});
    }
  }

  /** What code asks of it. */
  get loading(): Loading {
    if (this.asked === undefined) {
      this.asked = new Loading(this.node);
      this.asked.natural = this.natural;
    }
    return this.asked;
  }

  /** How it fills its box, by the CSS. */
  get fitting(): string | undefined {
    return hintsWithFit(this.node).fit;
  }

  /** The page has read how large its picture is, of one that Lynx tells nothing of (`vector.ts`). */
  sized(size: Size | undefined): void {
    this.natural = size;
    this.fit();
  }

  /** Its `src` is another. */
  sourceChanged(): void {
    this.asked?.begin();
  }

  /** The node has a new Lynx element, made as the first one was (`NativeNode.standIn`). */
  renewed(): void {
    this.isAutoSized = true;
    if (!isPhone()) {
      this.hearNaturalSize();
    }
    this.fit();
  }

  /**
   * Lynxtron (desktop) ignores `auto-size` on `<image>`, so responsive `<img>`s without an
   * explicit height collapse to 0px. Listen for `load` once decoded and apply its aspect ratio.
   */
  private hearNaturalSize(): void {
    listen(this.node.element!, 'load', (event) => {
      const size = sizeIn(event.detail);
      if (size !== undefined) {
        this.natural = size;
        if (this.asked !== undefined) {
          this.asked.natural = size;
        }
        this.fit();
        // Once for all the pictures that are ready by the next frame.
        afterDrawing(flushPage, flushPage);
      }
    }, {});
  }

  /** Which sides its CSS or its attributes give a size. */
  private givenSides({ wide, tall }: Hints): { readonly width: boolean; readonly height: boolean } {
    const own = this.node.getAttribute('style') ?? '';
    return {
      width: wide === true || this.node.hasAttribute('width') || /(?:^|;)\s*width\s*:/i.test(own),
      height: tall === true || this.node.hasAttribute('height') || /(?:^|;)\s*height\s*:/i.test(own),
    };
  }

  /** What goes before the element's own `style`. */
  get style(): string {
    const { node, natural } = this;
    const hints = hintsWithFit(node);
    const { width, height } = this.givenSides(hints);
    const over = this.fillsFrame ? 'position: absolute; top: 0px; left: 0px; ' : '';
    const style = over + this.placed(hints, width && height) + attributeSize((name) => node.getAttribute(name));
    // Its attributes tell its shape before it has loaded, which `width: 100%; height: auto` asks for.
    const ratio = natural === undefined ? this.saidRatio : natural.width / natural.height;
    if (ratio !== undefined && !width && height && isDrawing(node.getAttribute('src'))) {
      // Lynx's image is as wide as its height makes it, and its drawing as there is room.
      return `${style}aspect-ratio: ${ratio}; align-self: flex-start; `;
    }
    if (ratio === undefined || typeof hints.ratio === 'number' || hints.tall === true || (height && !node.hasAttribute('height'))) {
      return style;
    }
    return `${style}${natural === undefined || width || height ? '' : `width: ${natural.width}px; `}aspect-ratio: ${ratio}; `;
  }

  /**
   * A picture that fills its box from another place than its middle, `object-position: top`. Lynx's image has no such thing,
   * and a background has. An Android phone shows nothing either of one with a `clip-path`.
   */
  private placed({ fit, position }: Hints, hasBoth: boolean): string {
    const address = this.node.getAttribute('src');
    const isOff = position !== undefined && /^(?:cover|contain|none)$/.test(fit ?? '') && !/^(?:center|50%)(?: (?:center|50%))?$/.test(position);
    const is = hasBoth && address !== null && !isDrawing(address) && (isOff || (this.node.clip !== undefined && isAndroid()));
    if (is !== this.isPlaced) {
      this.isPlaced = is;
      this.node.kind!.applyAttribute!(this.node.element!, 'src', is ? '' : address);
    }
    return is ? `background-image: url("${mediaAddress(address)}"); background-size: ${fit === 'none' ? 'auto' : fit === 'cover' || fit === 'contain' ? fit : '100% 100%'}; background-position: ${position ?? 'center'}; background-repeat: no-repeat; ` : '';
  }

  private isPlaced = false;

  /** How much wider than tall `width="800" height="400"` say it is. */
  private get saidRatio(): number | undefined {
    const [width, height] = ['width', 'height'].map((side) => Number(this.node.getAttribute(side) ?? NaN));
    return width! > 0 && height! > 0 ? width! / height! : undefined;
  }

  /** Apply CSS `object-fit` (including descendant rules) and `auto-size`, avoiding stretch on intrinsic images. */
  fit(): void {
    const { element } = this.node;
    if (element === undefined) {
      return;
    }
    const hints = hintsWithFit(this.node);
    const { width, height } = this.givenSides(hints);
    // An `<img>` whose box already has both width and height in CSS/attributes does not need Lynx's
    // `auto-size`; leaving `auto-size` on forces Android Fresco to decode the full raw bitmap instead
    // of decoding at the rendered view size, which exhausts the bitmap pool on image-heavy pages.
    const wantsAutoSize = !(width && height);
    if (wantsAutoSize !== this.isAutoSized) {
      this.isAutoSized = wantsAutoSize;
      __SetAttribute(element, 'auto-size', wantsAutoSize);
    }
    const fit = hints.fit ?? (this.natural !== undefined && wantsAutoSize ? 'contain' : undefined);
    if (fit !== undefined && !isDrawing(this.node.getAttribute('src'))) {
      __SetAttribute(element, 'mode', FIT_MODES[fit] ?? 'scaleToFill');
    }
    const { style } = this;
    if (style !== this.shownStyle) {
      this.shownStyle = style;
      this.node.showStyle();
    }
  }

  /** Its classes are others, or those around it: with the next flush, find its place in its frame, which is there only then. */
  follow(): void {
    if (this.isFollowing) {
      return;
    }
    this.isFollowing = true;
    beforeFlush(() => {
      this.isFollowing = false;
      if (this.node.element !== undefined && !isDestroyed()) {
        this.fillFrame();
      }
    });
  }

  /**
   * A picture that is as wide and as tall as its frame lies over it, where the frame's own height is known. Beside
   * nothing it looks the same, and in the column of a grid Lynx otherwise makes it no pixel wide.
   */
  private fillFrame(): void {
    const frame = this.node.parentNode;
    const { fills } = hintsWithFit(this.node);
    const { ratio, tall, heightAtLeast, display }: Hints = frame === null ? {} : hintsWithFit(frame);
    const hasHeight = typeof ratio === 'number' || ((tall === true || heightAtLeast === true) && display?.endsWith('flex') !== true);
    const over = fills === true && hasHeight;
    if (over !== this.fillsFrame) {
      this.fillsFrame = over;
      this.node.showStyle();
    }
  }
}

/** What the pictures in `node` stand in is another now, and a style may ask for that (`.card img`). */
export function fitWithin(node: NativeNode): void {
  node.picture?.fit();
  if (node.holdsImages) {
    node.shownNodes.forEach(fitWithin);
  }
}
