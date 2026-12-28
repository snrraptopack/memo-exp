/**
 * `<video>` and `<audio>`.
 *
 * A `<video>` is Lynx's own, on Android. It has no buttons (`controls`): the app has them, and drives it through a `ref`
 * (`player.ts`). The desktop's Lynx has none, so there it is an empty view.
 *
 * An `<audio>` is nothing to see, and a native one has no buttons either. Its player comes when it is played (`sound.ts`).
 *
 * Where it is comes from `src`, or from the first `<source>` in it.
 */
import { attributeSize } from '../../lynx/styles/attribute-size';
import { hintsWithFit } from '../../lynx/styles/object-fit';
import { callMethod } from '../../lynx/tree/call-method';
import { mediaAddress } from '../../lynx/tree/media-address';
import { HTML_EVENTS, isOn, type NativeKind } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { Playback } from './playback';
import { Sound } from './sound';

/** Where what `node` plays is. */
function sourceOf(node: NativeNode): string {
  const first = node.childNodes.find((child) => child.localName === 'source');
  return mediaAddress(node.getAttribute('src') ?? first?.getAttribute('src') ?? null);
}

function attributeChanged(node: NativeNode, name: string): void {
  const player = node.player!;
  if (name === 'src') {
    player.sourceChanged();
  } else if (name === 'loop' || name === 'muted') {
    player.set(name, isOn(node.getAttribute(name)));
  } else if (/^autoplay$/i.test(name) && isOn(node.getAttribute(name))) {
    player.play();
  }
}

/** Have a video fill its box as its style says: `object-fit`, which is `contain` where nothing says otherwise. */
function fit(node: NativeNode): void {
  const asked = hintsWithFit(node).fit ?? 'contain';
  if (node.element !== undefined && asked !== fits.get(node)) {
    fits.set(node, asked);
    __SetAttribute(node.element, 'object-fit', asked);
  }
}

const fits = new WeakMap<NativeNode, string>();

export const video: NativeKind = {
  create(pageId) {
    return __CreateElement('video', pageId);
  },
  made(node) {
    node.player = new Playback(node.element!, () => sourceOf(node), (method, parameters) => callMethod(node, method, parameters));
  },
  events: {
    ...HTML_EVENTS,
    play: { native: 'playing' },
    playing: { native: 'playing' },
    pause: { native: 'paused' },
    ended: { native: 'ended' },
    timeupdate: { native: 'timeupdate' },
    loadedmetadata: { native: 'firstframe' },
    loadeddata: { native: 'firstframe' },
    error: { native: 'error' },
  },
  attributeChanged(node, name) {
    if (name === 'style') {
      fit(node);
    } else {
      attributeChanged(node, name);
    }
  },
  attributeStyle: attributeSize,
  stylesChanged: fit,
};

export const audio: NativeKind = {
  create: (pageId) => __CreateView(pageId),
  made(node) {
    node.player = new Sound(() => sourceOf(node), (event) => node.runFromPage(() => node.fire(event, false)));
  },
  events: {},
  attributeChanged,
};
