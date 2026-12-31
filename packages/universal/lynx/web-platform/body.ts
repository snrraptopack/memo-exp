/**
 * The body a `Request` and a `Response` share: what can be given as one, and the ways to read it
 * (`text`, `json`, `arrayBuffer`, `bytes`, `blob`, `formData`, or `body` as a stream).
 *
 * A body is read once. Reading it whole, or reading from its stream, uses it; a second read is a
 * `TypeError`, as in a browser. `clone()` on a request or response gives a second body to read.
 *
 * https://fetch.spec.whatwg.org/#body-mixin
 */
import { bytesOfParts, textOfParts, type ArrivingBody } from './arriving';
import { Blob, type Piece } from './blob';
import { concatBytes, copyBytes, isBinary } from './bytes';
import { FormData, decodeMultipart, decodeUrlEncoded, encodeMultipart } from './form-data';
import type { Headers } from './headers';
import { ReadableStream } from './streams';
import { utf8Decoder, utf8Encoder } from './text';

/** What can be given as a body. */
export type BodyInit =
  | string
  | URLSearchParams
  | ArrayBuffer
  | ArrayBufferView
  | Blob
  | FormData
  | ReadableStream<Uint8Array>;

/**
 * A body's content: its whole bytes when they are known, a blob some of whose bytes the host keeps, what comes from the
 * network, or a stream of them. A body makes its stream only when asked for one (`Body.body`).
 */
export interface BodyContent {
  readonly blob?: Blob;
  readonly arriving?: ArrivingBody;
  bytes: Uint8Array | null;
  stream: ReadableStream<Uint8Array> | null;
}

/** A body read from what was given, and the content type that goes with it, if any. */
export interface ExtractedBody {
  readonly content: BodyContent;
  readonly contentType: string | null;
}

/** Read `init` into a body, as the Fetch Standard's "extract a body" does. */
export function extractBody(init: BodyInit): ExtractedBody {
  if (typeof init === 'string') {
    return bytesBody(utf8Encoder.encode(init), 'text/plain;charset=UTF-8');
  }
  if (init instanceof URLSearchParams) {
    return bytesBody(utf8Encoder.encode(init.toString()), 'application/x-www-form-urlencoded;charset=UTF-8');
  }
  if (init instanceof Blob) {
    return blobBody(init, init.type === '' ? null : init.type);
  }
  if (init instanceof FormData) {
    const multipart = encodeMultipart(init);
    return blobBody(multipart.content, multipart.contentType);
  }
  if (isBinary(init)) {
    return bytesBody(copyBytes(init), null);
  }
  if (init instanceof ReadableStream) {
    if (init.locked || init.disturbed) {
      throw new TypeError('auwla: a stream already read from cannot be a body.');
    }
    return { content: { bytes: null, stream: init }, contentType: null };
  }

  // Anything else is sent as its text, as a browser does with, for example, a number.
  return bytesBody(utf8Encoder.encode(String(init)), 'text/plain;charset=UTF-8');
}

function bytesBody(bytes: Uint8Array, contentType: string | null): ExtractedBody {
  return { content: { bytes, stream: null }, contentType };
}

function blobBody(blob: Blob, contentType: string | null): ExtractedBody {
  const bytes = blob.bytesHere;
  return bytes === null ? { content: { bytes: null, stream: null, blob }, contentType } : bytesBody(bytes, contentType);
}

/** A stream of `bytes` as one chunk. */
function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (bytes.length > 0) {
        controller.enqueue(bytes.slice());
      }
      controller.close();
    },
  });
}

/** The part `Request` and `Response` share: the body and its reads. */
export abstract class Body {
  /** @internal The body's content, or null when there is no body. */
  bodyContent: BodyContent | null = null;

  /** Set by a whole read (`text()` and the rest). Reading from the stream sets it too. */
  private consumed = false;

  /** The headers the content type is read from (`blob()`, `formData()`). */
  abstract readonly headers: Headers;

  /** The body as a stream of bytes, or null when there is no body. */
  get body(): ReadableStream<Uint8Array> | null {
    const content = this.bodyContent;
    if (content === null) {
      return null;
    }

    content.stream ??= content.arriving?.stream() ?? content.blob?.stream() ?? streamOf(content.bytes!);
    return content.stream;
  }

  /** Whether the body has been read, whole or through its stream. */
  get bodyUsed(): boolean {
    return this.consumed || this.bodyContent?.stream?.disturbed === true;
  }

  /** A copy of the body's bytes, so changing it does not change a clone's body. */
  async arrayBuffer(): Promise<ArrayBuffer> {
    return (await this.consumeBytes()).slice().buffer;
  }

  async bytes(): Promise<Uint8Array> {
    return (await this.consumeBytes()).slice();
  }

  async text(): Promise<string> {
    const content = this.bodyContent;
    if (content?.arriving !== undefined && content.stream === null && !this.bodyUsed) {
      // What the host sent as text is that text already.
      this.consumed = true;
      return textOfParts(await content.arriving.whole());
    }
    return utf8Decoder.decode(await this.consumeBytes());
  }

  /** The body's text read as JSON. A body that is not JSON rejects with a `SyntaxError`. */
  async json(): Promise<unknown> {
    return JSON.parse(await this.text());
  }

  async blob(): Promise<Blob> {
    const bytes = await this.consumeBytes();
    return new Blob([bytes], { type: this.headers.get('content-type') ?? '' });
  }

  /** The body's fields, for a `multipart/form-data` or `application/x-www-form-urlencoded` body. */
  async formData(): Promise<FormData> {
    const contentType = this.headers.get('content-type') ?? '';
    const bytes = await this.consumeBytes();

    if (/^multipart\/form-data/i.test(contentType)) {
      return decodeMultipart(bytes, contentType);
    }
    if (/^application\/x-www-form-urlencoded/i.test(contentType)) {
      return decodeUrlEncoded(utf8Decoder.decode(bytes));
    }

    throw new TypeError(`auwla: a body of type "${contentType || 'unknown'}" has no form fields to read.`);
  }

  /**
   * @internal The whole body's bytes, marking it used: what the reads above build on, and what
   * `fetch` sends. A body still to arrive is read to its end first.
   */
  async consumeBytes(): Promise<Uint8Array> {
    if (this.bodyUsed) {
      throw new TypeError('auwla: the body has already been read. Clone the request or response to read it twice.');
    }

    this.consumed = true;
    const content = this.bodyContent;
    if (content === null) {
      return new Uint8Array(0);
    }
    if (content.stream === null) {
      return content.arriving !== undefined
        ? bytesOfParts(await content.arriving.whole())
        : content.bytes ?? await content.blob!.bytes();
    }
    if (content.stream.locked) {
      throw new TypeError('auwla: the body\'s stream is locked to a reader.');
    }

    const chunks: Uint8Array[] = [];
    const reader = content.stream.getReader();
    while (true) {
      const result = await reader.read();
      if (result.done) {
        break;
      }
      if (!(result.value instanceof Uint8Array)) {
        throw new TypeError('auwla: a body stream\'s chunks must be Uint8Arrays.');
      }
      chunks.push(result.value);
    }
    return concatBytes(chunks);
  }

  /**
   * @internal The body's bytes in pieces, marking it used, when the host keeps some of them and can send them itself.
   * Null for any other body.
   */
  consumePieces(): readonly Piece[] | null {
    const content = this.bodyContent;
    if (this.bodyUsed || content?.blob === undefined || content.stream !== null) {
      return null;
    }
    this.consumed = true;
    return content.blob.pieces;
  }

  /**
   * @internal A second content for `clone()`. A stream splits in two (`tee`), and this body keeps
   * one half; bytes are shared, since a body never changes them.
   */
  cloneContent(): BodyContent | null {
    if (this.bodyUsed) {
      throw new TypeError('auwla: a body that has been read cannot be cloned.');
    }

    const content = this.bodyContent;
    if (content === null) {
      return null;
    }
    if (content.stream === null && content.arriving === undefined) {
      return { ...content };
    }

    const [kept, copy] = this.body!.tee();
    content.stream = kept;
    return { bytes: null, stream: copy };
  }
}
