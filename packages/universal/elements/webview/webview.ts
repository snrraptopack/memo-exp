/** `<WebView>`: a web page inside the app, in the phone's own browser. */
import { isAndroid } from '../../lynx/platform';
import type { NativeKind } from '../../lynx/tree/native-kind';

export const webView: NativeKind = {
  create(pageId) {
    // The desktop knows it by its older name.
    return __CreateElement(isAndroid() ? 'webview' : 'x-webview', pageId);
  },
  events: {
    load: { native: 'load' },
    error: { native: 'error' },
  },
  applyAttribute(element, name, value) {
    if (name === 'src' || name === 'html') {
      __SetAttribute(element, name, value ?? '');
    }
  },
};
