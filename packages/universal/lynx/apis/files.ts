/**
 * `pickFiles` and `takePhoto` on a native host (`src/files.ts`). The host opens its picker or the
 * camera and gives a list of what was chosen; the page then takes each file's bytes a piece at a time,
 * as one message with a whole photo in it would hold up everything else.
 */
import { setFilesBackend, type PhotoOptions, type PickOptions } from '@auwla/universal/files';
import { installBlobGlobals } from '../web-platform/blob-globals';
import { base64ToBytes } from '../web-platform/bytes';
import { callHost } from './host-calls';

/** One file, as the host describes it. */
interface HostFile {
  /** The host's number for it. */
  readonly file: number;
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

export function installFiles(): void {
  installBlobGlobals();
  setFilesBackend({
    async pickFiles({ accept = '', multiple = false, maxSize = 0 }: PickOptions): Promise<File[]> {
      return await take(await callHost('files', 'pick', { accept, multiple, maxSize }));
    },

    async takePhoto({ maxSize = 0 }: PhotoOptions): Promise<File | null> {
      const [photo] = await take(await callHost('files', 'photo', { maxSize }));
      return photo ?? null;
    },
  });
}

/** Take over the files in the host's list. */
async function take(list: unknown): Promise<File[]> {
  const files: File[] = [];
  for (const { file, name, type, size } of list as readonly HostFile[]) {
    const pieces: Uint8Array<ArrayBuffer>[] = [];
    let taken = 0;
    // Asked for once even when it is empty, so that the host lets go of it.
    do {
      const piece = base64ToBytes(String(await callHost('files', 'read', { file, from: taken }))) as Uint8Array<ArrayBuffer>;
      pieces.push(piece);
      taken += piece.length;
      if (piece.length === 0) break;
    } while (taken < size);
    files.push(new File(pieces, name, { type }));
  }
  return files;
}
