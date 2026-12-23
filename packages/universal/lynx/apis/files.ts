/**
 * `pickFiles` and `takePhoto` on a native host (`src/files.ts`). The host opens its picker or the
 * camera and keeps what was chosen. The page has only the files' names, types and sizes, until the app reads one
 * (`HostPiece` in `web-platform/blob.ts`). The host sends their bytes, shows them and makes them smaller itself.
 */
import { setFilesBackend, type PhotoOptions, type PickOptions } from '@auwla/universal/files';
import { File as PageFile, HostPiece, setHostReader } from '../web-platform/blob';
import { installBlobGlobals } from '../web-platform/blob-globals';
import { base64ToBytes } from '../web-platform/bytes';
import { callHost } from './host-calls';
import { installPictures } from './pictures';

/** One file, as the host describes it. */
export interface HostFile {
  /** The host's number for it. */
  readonly file: number;
  readonly name: string;
  readonly type: string;
  readonly size: number;
  /** Where it is, for an `<Image>`. */
  readonly address: string;
}

export function installFiles(): void {
  installBlobGlobals();
  installPictures();
  setHostReader(async (file, from, to) => base64ToBytes(String(await callHost('files', 'read', { file, from, to }))));
  setFilesBackend({
    async pickFiles({ accept = '', multiple = false, maxSize = 0 }: PickOptions): Promise<File[]> {
      return filesIn(await callHost('files', 'pick', { accept, multiple, maxSize }));
    },

    async takePhoto({ maxSize = 0 }: PhotoOptions): Promise<File | null> {
      const [photo] = filesIn(await callHost('files', 'photo', { maxSize }));
      return photo ?? null;
    },
  });
}

/** The files in the host's list, as the web's. */
function filesIn(list: unknown): File[] {
  return (list as readonly HostFile[]).map((file) => fileOf(file));
}

/** A file the host keeps, as the web's. */
export function fileOf({ file, name, type, size, address }: HostFile): File {
  return new PageFile([new HostPiece(file, 0, size, address)], name, { type }) as unknown as File;
}
