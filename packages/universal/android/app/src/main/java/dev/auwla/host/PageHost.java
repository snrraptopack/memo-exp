package dev.auwla.host;

/**
 * What the page may ask of the app around it (`HostBridgeModule` passes these on). Each is called
 * on Lynx's background thread, not on the screen's.
 */
interface PageHost {

    /** Keep `text` as the saved value of `key`, or forget the key when `text` is null. */
    void saveValue(String key, String text);

    /** Keep what the page at `url` set with `document.cookie`, its write number `number`. */
    void writeCookie(String url, String text, int number);

    /** The page's requests, which it sends to be made and calls off. */
    PageNetwork network();

    /** The page's calls to the phone's own features, such as its clipboard. */
    HostCalls calls();

    /** Open `url` outside the app: in the browser, the mail, or the phone. */
    void openLink(String url);

    /** Color the phone's bars, and what is behind the page: `#rrggbb`, or null for the app's own background. */
    void showThemeColor(String color);

    /** Keep the pages the person went through, for the page's next start while the app is worked on. */
    void keepHistory(String history);

    /** Something the page tells whoever works on the app (`lynx/tree/touch-notes.ts`). Only sent with `--watch`. */
    void note(String text);

    /** Leave the app: back was pressed, and the page has no page before this one. */
    void leave();
}
