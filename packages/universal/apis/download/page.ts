/**
 * A link with `download`: its file is kept for the person, and not shown.
 *
 *     <a href="/invoices/12.pdf" download="Invoice 12.pdf">Save it</a>
 *
 *     const link = document.createElement('a');
 *     link.href = canvas.toDataURL();
 *     link.download = 'drawing.png';
 *     link.click();
 *
 * A phone puts it among its downloads and says so. The desktop asks where to.
 *
 * As in a browser, that is for what the page has itself (`data:`, `blob:`) and for files of the app's own server, which get
 * its cookies. A link to another site is followed.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/HTMLAnchorElement/download
 */
import { callHost } from '../../lynx/host/host-calls';
import { setFileKeeper } from '../../lynx/tree/default-actions';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { TagMembers } from '../../lynx/tree/tag-members';

const NAME = 'download';

export function installDownload(): void {
  Object.defineProperty(TagMembers.prototype, NAME, {
    configurable: true,
    get(this: NativeNode): string {
      return this.getAttribute(NAME) ?? '';
    },
    set(this: NativeNode, name: unknown) {
      this.setAttribute(NAME, String(name));
    },
  });

  setFileKeeper((link, address) => {
    const name = link.getAttribute(NAME);
    if (name === null || !isOurs(address)) {
      return false;
    }
    callHost('download', 'save', { address, name }).catch((error: Error) => {
      console.error(`auwla: the file "${name}" could not be saved: ${error.message}`);
    });
    return true;
  });
}

function isOurs(address: string): boolean {
  const own = (globalThis as { location?: { readonly origin: string } }).location?.origin;
  return address.startsWith('data:') || (own !== undefined && address.startsWith(`${own}/`));
}
