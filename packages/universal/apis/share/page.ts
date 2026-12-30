/**
 * `navigator.share` on a phone: hand text or a link to another app, which the person picks.
 *
 * A browser's promise resolves once the other app has taken it, and rejects when the person picks
 * none. Android does not tell, so here it resolves once the choice is on the screen.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share
 */
import { callHost } from '../../lynx/host/host-calls';

interface ShareData {
  readonly title?: string;
  readonly text?: string;
  readonly url?: string;
  readonly files?: readonly unknown[];
}

export function installShare(navigator: Record<string, unknown>): void {
  /** Whether there is something here to share. Files are not among what a native app can yet. */
  const canShare = (data?: ShareData): boolean => (
    data !== undefined
    && (data.files === undefined || data.files.length === 0)
    && (data.title !== undefined || data.text !== undefined || data.url !== undefined)
  );

  navigator.canShare = canShare;
  navigator.share = async (data?: ShareData): Promise<void> => {
    if (data === undefined || !canShare(data)) {
      throw new TypeError('auwla: navigator.share takes a title, a text or a url. A native app cannot share files yet.');
    }

    const base = (globalThis as { location?: { href: string } }).location?.href;
    await callHost('share', 'share', {
      title: data.title ?? '',
      text: data.text ?? '',
      // As in a browser, a path is one on the app's own server.
      url: data.url === undefined ? '' : new URL(data.url, base).href,
    });
  };
}
