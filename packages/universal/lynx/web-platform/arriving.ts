/**
 * The body of a response from the network, while it comes and until it is read.
 *
 * The host sends text as text and all else as base64 (`network/messages.ts`). Most of what an app fetches is text that it
 * wants as text: `response.json()` and `response.text()`. So the parts stay as they came until someone reads them. Making
 * bytes of them, and text of the bytes, took a phone's page a whole second for an answer of 400 kB, since Lynx only
 * interprets that work (2026-12-31).
 *
 * Someone who wants bytes, or reads the body as a stream, gets the same bytes the server sent.
 */
import type { EncodedBytes } from '../network/messages';
import { base64ToBytes, concatBytes } from './bytes';
import { ReadableStream, type ReadableStreamController } from './streams';
import { utf8Decoder, utf8Encoder } from './text';

export class ArrivingBody {
  /** What has come and nobody has yet. */
  private come: EncodedBytes[] = [];
  private state: 'coming' | 'whole' | 'failed' = 'coming';
  private reason: unknown;

  /** The stream that takes all that comes, once the body is read as one. */
  private controller: ReadableStreamController<Uint8Array> | null = null;
  /** Tells whoever reads it whole that nothing more comes. */
  private tellReader: (() => void) | null = null;

  /** `callOff` calls the request off, when the stream's reader wants no more of it. */
  constructor(private readonly callOff: () => void) {}

  add(part: EncodedBytes): void {
    if (this.controller !== null) {
      this.controller.enqueue(bytesOf(part));
    } else {
      this.come.push(part);
    }
  }

  end(): void {
    this.state = 'whole';
    this.controller?.close();
    this.tellReader?.();
  }

  fail(reason: unknown): void {
    this.state = 'failed';
    this.reason = reason;
    this.controller?.error(reason);
    this.tellReader?.();
  }

  /** The body as a stream of bytes, which each part goes to as it comes. For one reader: this or `whole`. */
  stream(): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        for (const part of this.come) {
          controller.enqueue(bytesOf(part));
        }
        this.come = [];

        if (this.state === 'whole') {
          controller.close();
        } else if (this.state === 'failed') {
          controller.error(this.reason);
        } else {
          this.controller = controller;
        }
      },
      cancel: this.callOff,
    });
  }

  /** All of its parts, once the last has come. */
  whole(): Promise<readonly EncodedBytes[]> {
    return new Promise((resolve, reject) => {
      this.tellReader = () => {
        if (this.state === 'failed') {
          reject(this.reason);
        } else {
          resolve(this.come);
        }
      };
      if (this.state !== 'coming') {
        this.tellReader();
      }
    });
  }
}

/** The text that `parts` are, as `TextDecoder` reads it: without a byte order mark at its start. */
export function textOfParts(parts: readonly EncodedBytes[]): string {
  let text = '';
  for (const part of parts) {
    if (!('text' in part)) {
      return utf8Decoder.decode(bytesOfParts(parts));
    }
    text += part.text;
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** The bytes that `parts` are, joined. */
export function bytesOfParts(parts: readonly EncodedBytes[]): Uint8Array {
  return concatBytes(parts.map(bytesOf));
}

function bytesOf(part: EncodedBytes): Uint8Array {
  return 'text' in part ? utf8Encoder.encode(part.text) : base64ToBytes(part.base64);
}
