/**
 * `Blob` and `File`: bytes with a media type, and a file's name. A request can send one as its
 * body, or as one of a form's fields (`form-data.ts`); a server function sends files in a form
 * (`@auwla/data`, `server-function-body.ts`), and checks for them with `instanceof Blob`.
 *
 * The bytes an app makes are kept in memory. **Those of a file the person picked stay with the host** (`apis/files.ts`),
 * and the blob only says which they are (`HostPiece`). A photo has millions of bytes, and the page's script, which would
 * go through them one by one to take them over and again to send them, shares its thread with the screen: a phone stood
 * still for ten seconds. Sent in a request, they never come here at all (`fetch.ts`). Only an app that reads them has them.
 *
 * https://w3c.github.io/FileAPI/#blob-section
 */
import { concatBytes, copyBytes, isBinary } from './bytes';
import { ReadableStream } from './streams';
import { utf8Decoder, utf8Encoder } from './text';

/** Bytes `from` up to `to` of a file that the host keeps. */
export class HostPiece {
  constructor(
    /** The host's number for the file. */
    readonly file: number,
    readonly from: number,
    readonly to: number,
    /** Where the whole file is, for an element that shows it. */
    readonly address: string,
  ) {}

  get length(): number {
    return this.to - this.from;
  }

  part(from: number, to: number): HostPiece {
    return new HostPiece(this.file, this.from + from, this.from + to, this.address);
  }
}

/** Some of a blob's bytes: here, or with the host. */
export type Piece = Uint8Array | HostPiece;

/** How the page gets some bytes of a file from the host: at most this many at once, so the screen can move in between. */
const HOST_CHUNK = 48 * 1024;
type HostReader = (file: number, from: number, to: number) => Promise<Uint8Array>;
let readFromHost: HostReader = () => Promise.reject(new TypeError('auwla: this host keeps no files.'));

/** Set how files are read from the host (`apis/files.ts`). */
export function setHostReader(read: HostReader): void {
  readFromHost = read;
}

/** What a blob can be made from: text, bytes, or other blobs. */
export type BlobPart = string | ArrayBuffer | ArrayBufferView | Blob | HostPiece;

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

  /** @internal The blob's bytes, in order. A blob never changes, so they are never written to. */
  readonly pieces: readonly Piece[];

  constructor(parts: readonly BlobPart[] = [], options: BlobPropertyBag = {}) {
    const pieces: Piece[] = [];
    for (const part of parts) {
      if (part instanceof Blob) {
        pieces.push(...part.pieces);
      } else if (part instanceof HostPiece) {
        pieces.push(part);
      } else if (isBinary(part)) {
        pieces.push(copyBytes(part));
      } else {
        const text = options.endings === 'native' ? String(part).replace(/\r\n|\r/g, '\n') : String(part);
        pieces.push(utf8Encoder.encode(text));
      }
    }

    this.pieces = joinPieces(pieces);
    this.type = normalizeType(options.type);
  }

  /** How many bytes the blob holds. */
  get size(): number {
    return this.pieces.reduce((size, piece) => size + piece.length, 0);
  }

  /**
   * A blob of the bytes from `start` to `end`. Negative positions count from the end, as with
   * `Array.prototype.slice`.
   */
  slice(start = 0, end = this.size, type = ''): Blob {
    const from = position(start, this.size);
    const to = position(end, this.size);
    const parts: (Uint8Array | HostPiece)[] = [];
    // Where the piece begins in the blob.
    let offset = 0;
    for (const piece of this.pieces) {
      const [first, last] = [Math.max(from - offset, 0), Math.min(to - offset, piece.length)];
      if (first < last) {
        parts.push(piece instanceof HostPiece ? piece.part(first, last) : piece.subarray(first, last));
      }
      offset += piece.length;
    }
    return new Blob(parts, { type });
  }

  /** @internal The blob's bytes when all of them are here, or null. They must not be written to. */
  get bytesHere(): Uint8Array | null {
    const [first, second] = this.pieces;
    if (first === undefined) {
      return new Uint8Array(0);
    }
    return second === undefined && !(first instanceof HostPiece) ? first : null;
  }

  /** The blob's bytes as UTF-8 text. */
  async text(): Promise<string> {
    return utf8Decoder.decode(this.bytesHere ?? await this.bytes());
  }

  /** A copy of the blob's bytes. */
  async arrayBuffer(): Promise<ArrayBuffer> {
    return (await this.bytes()).buffer as ArrayBuffer;
  }

  /** A copy of the blob's bytes, as a `Uint8Array`. */
  async bytes(): Promise<Uint8Array> {
    const here = this.bytesHere;
    if (here !== null) {
      return here.slice();
    }
    const chunks: Uint8Array[] = [];
    for (const piece of this.pieces) {
      if (piece instanceof HostPiece) {
        for (let from = piece.from; from < piece.to; from += HOST_CHUNK) {
          chunks.push(await readFromHost(piece.file, from, Math.min(from + HOST_CHUNK, piece.to)));
        }
      } else {
        chunks.push(piece);
      }
    }
    return concatBytes(chunks);
  }

  /** The blob's bytes as a stream of chunks. */
  stream(): ReadableStream<Uint8Array> {
    const { size } = this;
    let offset = 0;

    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        if (offset >= size) {
          controller.close();
          return;
        }
        const chunk = this.slice(offset, offset + STREAM_CHUNK);
        offset += STREAM_CHUNK;
        controller.enqueue(await chunk.bytes());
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
      throw new TypeError("auwla: File needs its parts and a name, such as ['hi'] and 'note.txt'.");
    }

    super(parts, options);
    this.name = String(name);
    this.lastModified = options.lastModified ?? Date.now();
  }

  get [Symbol.toStringTag](): string {
    return 'File';
  }
}

/** `pieces` with those that are here and beside one another made one. */
function joinPieces(pieces: readonly Piece[]): readonly Piece[] {
  const joined: Piece[] = [];
  let here: Uint8Array[] = [];
  const joinHere = () => {
    if (here.length > 0) {
      joined.push(here.length === 1 ? here[0]! : concatBytes(here));
      here = [];
    }
  };
  for (const piece of pieces) {
    if (piece.length === 0) {
      continue;
    }
    if (piece instanceof HostPiece) {
      joinHere();
      joined.push(piece);
    } else {
      here.push(piece);
    }
  }
  joinHere();
  return joined;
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
