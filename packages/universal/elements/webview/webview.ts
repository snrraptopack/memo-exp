/**
 * `<iframe>`: a web page inside the app, in the phone's own browser. `src` is its address, and `srcdoc` a page written out.
 * Lynx's own `<webview>` is behind it, so an app that has one gets that library (`about.ts`).
 */
import { isAndroid } from '../../lynx/platform';
import { HTML_EVENTS, type NativeKind } from '../../lynx/tree/native-kind';
import { attributeSize } from '../../lynx/styles/attribute-size';

/** The attributes that say what it shows, with Lynx's names for them. */
const SHOWS: Readonly<Record<string, string>> = { src: 'src', srcdoc: 'html' };

export const iframe: NativeKind = {
  create(pageId) {
    // The desktop knows it by its older name.
    return __CreateElement(isAndroid() ? 'webview' : 'x-webview', pageId);
  },
  events: {
    ...HTML_EVENTS,
    load: { native: 'load' },
    error: { native: 'error' },
  },
  attributeStyle: attributeSize,
  applyAttribute(element, name, value) {
    const shows = SHOWS[name];
    if (shows !== undefined) {
      __SetAttribute(element, shows, value ?? '');
    }
  },
};
