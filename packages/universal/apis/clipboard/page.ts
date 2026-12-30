/**
 * `navigator.clipboard` on a native host: copying and pasting text.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Clipboard
 */
import { callHost } from '../../lynx/host/host-calls';

export function installClipboard(navigator: Record<string, unknown>): void {
  navigator.clipboard = {
    async writeText(text: string): Promise<void> {
      await callHost('clipboard', 'write', String(text));
    },

    /** The text on the clipboard, or an empty one when it holds something else. */
    async readText(): Promise<string> {
      return String(await callHost('clipboard', 'read') ?? '');
    },
  };
}
