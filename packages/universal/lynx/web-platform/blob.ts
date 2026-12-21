/**
 * `Blob` and `File`: bytes with a media type, and a file's name. A request can send one as its
 * body, or as one of a form's fields (`form-data.ts`); a server function sends files in a form
 * (`@auwla/data`, `server-function-body.ts`), and checks for them with `instanceof Blob`.
 *
 * The bytes are kept in memory. A native page has no files to read from disk, so a `File` here is
 * always one the app made itself.
 *
 * https://w3c.github.io/FileAPI/#blob-section
 */
import { concatBytes, copyBytes, isBinary } from './bytes';
import { ReadableStream } from './streams';
import { utf8Decoder, utf8Encoder } from './text';

/** What a blob can be made from: text, bytes, or other blobs. */
export type BlobPart = string | ArrayBuffer | ArrayBufferView | Blob;

export interface BlobPropertyBag {
  /** The media type, such as `image/png`. Kept in lower case, as the File API does. */
  readonly type?: string;
  /**
   * `native` turns the line endings in text parts into the platform's, which on a Lynx page is
   * `\n`; `transparent`, the default, keeps them as written.
   */
  readonly endings?: 'transparent' | 'native';
}

/**
 * Bytes are read in chunks of this size from `Blob.stream()`, so a large blob does not arrive as
 * one chunk.
 */
const STREAM_CHUNK = 64 * 1024;

export class Blob {
  /** The media type, or an empty string when unknown. */
  readonly type: string;

  /** @internal The blob's bytes. A blob never changes, so they are never written to. */
  readonly bytesValue: Uint8Array;

  constructor(parts: readonly BlobPart[] = [], options: BlobPropertyBag = {}) {
    const chunks: Uint8Array[] = [];
    for (const part of parts) {
      if (part instanceof Blob) {
        chunks.push(part.bytesValue);
      } else if (isBinary(part)) {
        chunks.push(copyBytes(part));
      } else {
        const text = options.endings === 'native' ? String(part).replace(/\r\n|\r/g, '\n') : String(part);
        chunks.push(utf8Encoder.encode(text));
      }
    }

    this.bytesValue = concatBytes(chunks);
    this.type = normalizeType(options.type);
  }

  /** How many bytes the blob holds. */
  get size(): number {
    return this.bytesValue.length;
  }

  /**
   * A blob of the bytes from `start` to `end`. Negative positions count from the end, as with
   * `Array.prototype.slice`.
   */
  slice(start = 0, end = this.size, type = ''): Blob {
    const from = position(start, this.size);
    const to = position(end, this.size);
    return new Blob([this.bytesValue.subarray(from, Math.max(from, to))], { type });
  }

  /** The blob's bytes as UTF-8 text. */
  text(): Promise<string> {
    return Promise.resolve(utf8Decoder.decode(this.bytesValue));
  }

  /** A copy of the blob's bytes. */
  arrayBuffer(): Promise<ArrayBuffer> {
    return Promise.resolve(this.bytesValue.slice().buffer);
  }

  /** A copy of the blob's bytes, as a `Uint8Array`. */
  bytes(): Promise<Uint8Array> {
    return Promise.resolve(this.bytesValue.slice());
  }

  /** The blob's bytes as a stream of chunks. */
  stream(): ReadableStream<Uint8Array> {
    const bytes = this.bytesValue;
    let offset = 0;

    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) {
          controller.close();
          return;
        }
        controller.enqueue(bytes.slice(offset, offset + STREAM_CHUNK));
        offset += STREAM_CHUNK;
      },
    });
  }

  get [Symbol.toStringTag](): string {
    return 'Blob';
  }
}

export interface FilePropertyBag extends BlobPropertyBag {
  /** When the file last changed, in milliseconds since 1970. Now, by default. */
  readonly lastModified?: number;
}

export class File extends Blob {
  readonly name: string;
  readonly lastModified: number;
  /** Only a file picked with its folder has a relative path. None here does. */
  readonly webkitRelativePath = '';

  constructor(parts: readonly BlobPart[], name: string, options: FilePropertyBag = {}) {
    if (arguments.length < 2) {
      throw new TypeError("auwla: File needs its parts and a name, as in new File(['hi'], 'note.txt').");
    }

    super(parts, options);
    this.name = String(name);
    this.lastModified = options.lastModified ?? Date.now();
  }

  get [Symbol.toStringTag](): string {
    return 'File';
  }
}

/** A slice position within `size` bytes, from a possibly negative one. */
function position(value: number, size: number): number {
  const whole = Math.trunc(Number(value)) || 0;
  return whole < 0 ? Math.max(size + whole, 0) : Math.min(whole, size);
}

/** The File API keeps a type of printable ASCII only, in lower case; any other type becomes empty. */
function normalizeType(type: string | undefined): string {
  if (type === undefined) {
    return '';
  }

  return /^[\x20-\x7e]*$/.test(type) ? type.toLowerCase() : '';
}
