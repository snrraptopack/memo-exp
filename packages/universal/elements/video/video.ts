/**
 * `<Video>` and HTML's `<audio>`.
 *
 * A `<Video>` is Lynx's `<video>`, on Android. It has no buttons of its own: the app has them, and drives it through a
 * `ref` (`player.ts`). The desktop's Lynx has none, so there it is an empty view.
 *
 * An `<audio>` is nothing to see, and a native one has no buttons either. Its player comes when it is played (`sound.ts`).
 */
import { callMethod } from '../../lynx/tree/call-method';
import { mediaAddress } from '../../lynx/tree/media-address';
import { isOn, SHOWN_EVENTS, type NativeKind } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { Playback } from './playback';
import { Sound } from './sound';

function attributeChanged(node: NativeNode, name: string): void {
  if (name === 'src') {
    node.player!.sourceChanged?.();
  } else if ((name === 'autoplay' || name === 'autoPlay') && isOn(node.getAttribute(name))) {
    node.player!.play();
  }
}

export const video: NativeKind = {
  create(pageId) {
    return __CreateElement('video', pageId);
  },
  made(node) {
    node.player = new Playback(node.element!, (method, parameters) => callMethod(node, method, parameters));
  },
  events: {
    ...SHOWN_EVENTS,
    play: { native: 'playing' },
    pause: { native: 'paused' },
    ended: { native: 'ended' },
    timeupdate: { native: 'timeupdate' },
    error: { native: 'error' },
  },
  attributeChanged,
  applyAttribute(element, name, value) {
    if (name === 'src') {
      __SetAttribute(element, 'src', mediaAddress(value));
    } else if (name === 'loop' || name === 'muted') {
      __SetAttribute(element, name, isOn(value));
    } else if (name === 'fit') {
      __SetAttribute(element, 'object-fit', value ?? 'contain');
    }
  },
};

export const audio: NativeKind = {
  create: (pageId) => __CreateView(pageId),
  made(node) {
    node.player = new Sound(() => mediaAddress(node.getAttribute('src')), (event) => node.runFromPage(() => node.fire(event, false)));
  },
  events: {},
  attributeChanged,
};
