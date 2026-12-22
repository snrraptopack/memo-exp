/**
 * `Blob` and `File` as globals, and an address for one, to show it in an `<Image>`:
 *
 *     <Image src={URL.createObjectURL(photo)} alt="" />
 *
 * In a browser that address is a short name for bytes the page holds. Lynx shows pictures outside the
 * page, where such a name says nothing, so here it is a `data:` URL with the bytes in it.
 * `revokeObjectURL` then has nothing to let go of.
 *
 * Both the network and `pickFiles` need these, so either adds them (`network.ts`, `apis/files.ts`).
 */
import { Blob, File } from './blob';
import { bytesToBase64 } from './bytes';
import { defineMissing } from './define';

export function installBlobGlobals(): void {
  defineMissing('Blob', Blob);
  defineMissing('File', File);

  const { URL } = globalThis as unknown as { URL: Record<string, unknown> };
  URL.createObjectURL ??= (blob: Blob): string => (
    `data:${blob.type === '' ? 'application/octet-stream' : blob.type};base64,${bytesToBase64(blob.bytesValue)}`
  );
  URL.revokeObjectURL ??= (): void => {};
}
