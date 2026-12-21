package dev.auwla.host;

/**
 * What the page may ask of the app around it (`HostBridgeModule` passes these on). Each is called
 * on Lynx's background thread, not on the screen's.
 */
interface PageHost {

    /** Keep `text` as the saved value of `key`, or forget the key when `text` is null. */
    void saveValue(String key, String text);

    /** Leave the app: back was pressed, and the page has no page before this one. */
    void leave();
}
