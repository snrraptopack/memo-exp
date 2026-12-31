/**
 * `<iframe>`: a web page inside the app, in the phone's own browser. `src` is its address, and `srcdoc` a page written out.
 * Lynx's own `<webview>` is behind it, so an Android app that has one gets that library (`about.ts`).
 */
import { isPhone } from '../../lynx/platform';
import { mediaAddress } from '../../lynx/tree/media-address';
import { HTML_EVENTS, type NativeKind } from '../../lynx/tree/native-kind';
import { attributeSize } from '../../lynx/styles/attribute-size';

export const iframe: NativeKind = {
  create(pageId) {
    // The desktop knows it by its older name.
    return __CreateElement(isPhone() ? 'webview' : 'x-webview', pageId);
  },
  events: {
    ...HTML_EVENTS,
    load: { native: 'load' },
    error: { native: 'error' },
  },
  attributeStyle: attributeSize,
  attributeChanged(node, name) {
    if (!/^src(?:doc)?$/i.test(name)) {
      return;
    }
    // Of the two, a browser shows the page that is written out, and Lynx the address.
    const written = node.getAttribute('srcdoc');
    const address = node.getAttribute('src');
    __SetAttribute(node.element!, 'html', written ?? '');
    // Without either it is an empty page, as in a browser. For an empty address the iPhone would tell of an error.
    __SetAttribute(node.element!, 'src', written !== null ? '' : address === null ? 'about:blank' : mediaAddress(address));
  },
};
