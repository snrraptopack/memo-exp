/**
 * `Blob` and `File` as globals, and an address for one, to show it in an `<Image>`:
 *
 *     <Image src={URL.createObjectURL(photo)} alt="" />
 *
 * In a browser that address is a short name for bytes the page holds. Lynx shows pictures outside the
 * page, where such a name says nothing, so here it is a `data:` URL with the bytes in it. A file the person picked has
 * an address already: where the host keeps it.
 * `revokeObjectURL` then has nothing to let go of.
 *
 * Both the network and `pickFiles` need these, so either adds them (`network.ts`, `apis/files.ts`).
 */
import { Blob, File, HostPiece } from './blob';
import { bytesToBase64 } from './bytes';
import { defineMissing } from './define';

export function installBlobGlobals(): void {
  defineMissing('Blob', Blob);
  defineMissing('File', File);

  const { URL } = globalThis as unknown as { URL: Record<string, unknown> };
  URL.createObjectURL ??= (blob: Blob): string => {
    const [first] = blob.pieces;
    if (blob.pieces.length === 1 && first instanceof HostPiece) {
      return first.address;
    }
    const bytes = blob.bytesHere;
    if (bytes === null) {
      throw new TypeError('auwla: a blob made of a picked file and more has no address. Give URL.createObjectURL the file itself.');
    }
    return `data:${blob.type === '' ? 'application/octet-stream' : blob.type};base64,${bytesToBase64(bytes)}`;
  };
  URL.revokeObjectURL ??= (): void => {};
}
