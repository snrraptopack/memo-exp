/**
 * `ReadableStream`: a body that arrives in chunks. A response's `body` is one (`body.ts`), fed by
 * the network as each chunk comes in (`fetch.ts`). Auwla's live data and streaming server
 * functions read their responses this way, a frame at a time, rather than waiting for the end
 * (`@auwla/data`, `streaming.ts` and `stream-frames.ts`).
 *
 * This is the default kind of readable stream, with its reader, `cancel`, `tee` (which
 * `Response.clone` uses) and async iteration (`for await (const chunk of stream)`). Byte streams
 * with their "bring your own buffer" readers, and `pipeTo`/`pipeThrough`, which need writable and
 * transform streams, are not here: a native page has neither, and Auwla uses neither.
 *
 * The behavior follows the Streams Standard: chunks wait in a queue until they are read; the
 * source's `pull` is asked for more while a read waits or the queue is below its high-water mark;
 * a closed stream still hands out what it queued before its end.
 *
 * https://streams.spec.whatwg.org/#rs-class
 */

/** The controller a stream gives its source, to put chunks in, end the stream, or fail it. */
export interface ReadableStreamController<R> {
  readonly desiredSize: number | null;
  enqueue(chunk: R): void;
  close(): void;
  error(reason?: unknown): void;
}

/** Where a stream's chunks come from. Every method is optional. */
export interface UnderlyingSource<R> {
  /** Called once, at once. The stream pulls only after what it returns has settled. */
  start?(controller: ReadableStreamController<R>): unknown;
  /** Called when the stream wants more chunks. A promise it returns holds off the next call. */
  pull?(controller: ReadableStreamController<R>): unknown;
  /** Called when the reader no longer wants the stream; stop producing chunks. */
  cancel?(reason: unknown): unknown;
  /** Only the default kind of stream is available. */
  readonly type?: undefined;
}

export interface QueuingStrategy {
  /** How many chunks to keep queued ahead of the reader. One by default. */
  readonly highWaterMark?: number;
}

export type ReadResult<R> = { readonly done: false; readonly value: R } | { readonly done: true; readonly value: undefined };

/** A read waiting for a chunk: settled by the next chunk, the end, or an error. */
interface PendingRead<R> {
  resolve(result: ReadResult<R>): void;
  reject(reason: unknown): void;
}

type State = 'readable' | 'closed' | 'errored';

export class ReadableStream<R = Uint8Array> {
  /** @internal The stream's state. Read through the reader, the controller and `locked`. */
  state: State = 'readable';
  /** @internal Why the stream failed, once errored. */
  storedError: unknown = undefined;
  /** @internal The reader holding the stream, or null. */
  reader: ReadableStreamDefaultReader<R> | null = null;
  /**
   * @internal Whether the stream has been read from or canceled. A response whose body stream is
   * disturbed has used its body (`Body.bodyUsed`).
   */
  disturbed = false;

  private readonly queue: R[] = [];
  private readonly highWaterMark: number;
  private readonly source: UnderlyingSource<R>;
  private readonly controller: ReadableStreamController<R>;

  /** Whether `start` has settled, so `pull` may be called. */
  private started = false;
  /** Whether a `pull` is in progress, and whether another was wanted meanwhile. */
  private pulling = false;
  private pullAgain = false;
  /** Whether the source closed the stream; it ends once the reader has taken what is queued. */
  private closeRequested = false;

  constructor(source: UnderlyingSource<R> = {}, strategy: QueuingStrategy = {}) {
    if (source.type !== undefined) {
      throw new TypeError(`auwla: a "${String(source.type)}" stream is not available on a native host; only the default kind is.`);
    }

    this.source = source;
    this.highWaterMark = strategy.highWaterMark ?? 1;
    if (!(this.highWaterMark >= 0)) {
      throw new RangeError('auwla: a stream\'s highWaterMark must be a number of zero or more.');
    }

    this.controller = this.makeController();

    let started: unknown;
    try {
      started = source.start?.(this.controller);
    } catch (error) {
      this.fail(error);
      return;
    }

    Promise.resolve(started).then(
      () => {
        this.started = true;
        this.pullIfNeeded();
      },
      (error: unknown) => {
        this.fail(error);
      },
    );
  }

  /** A stream of the values `iterable` yields, synchronous or not. */
  static from<R>(iterable: Iterable<R> | AsyncIterable<R>): ReadableStream<R> {
    const iterator = Symbol.asyncIterator in iterable
      ? (iterable as AsyncIterable<R>)[Symbol.asyncIterator]()
      : (iterable as Iterable<R>)[Symbol.iterator]();

    return new ReadableStream<R>({
      async pull(controller) {
        const result = await iterator.next();
        if (result.done === true) {
          controller.close();
        } else {
          controller.enqueue(result.value);
        }
      },
      async cancel(reason) {
        await iterator.return?.(reason);
      },
    }, { highWaterMark: 0 });
  }

  /** Whether a reader holds the stream. A locked stream cannot get a second reader. */
  get locked(): boolean {
    return this.reader !== null;
  }

  /** Lock the stream to a new reader, which reads its chunks in order. */
  getReader(options: { readonly mode?: 'byob' } = {}): ReadableStreamDefaultReader<R> {
    if (options.mode !== undefined) {
      throw new TypeError(`auwla: a "${options.mode}" reader is not available on a native host; only the default reader is.`);
    }

    return new ReadableStreamDefaultReader(this);
  }

  /** Stop the stream: what is queued is dropped, and the source's `cancel` is told `reason`. */
  cancel(reason?: unknown): Promise<void> {
    if (this.locked) {
      return Promise.reject(new TypeError('auwla: the stream is locked to a reader; cancel through the reader.'));
    }

    return this.cancelStream(reason);
  }

  /**
   * Two streams, each with every chunk of this one. Reading one does not wait for the other: a
   * chunk waits in the slower one's queue. This stream is locked to the two from now on.
   */
  tee(): [ReadableStream<R>, ReadableStream<R>] {
    const reader = this.getReader();
    const canceled = [false, false];
    const reasons: unknown[] = [undefined, undefined];
    const controllers: ReadableStreamController<R>[] = [];
    let reading = false;
    let readAgain = false;
    let finished = false;

    // Each branch pulls from the one reader; whichever asks first reads for both.
    const pull = (): Promise<void> => {
      if (reading) {
        readAgain = true;
        return Promise.resolve();
      }

      reading = true;
      return reader.read().then(
        (result) => {
          reading = false;
          if (result.done) {
            finished = true;
            controllers.forEach((controller, index) => {
              if (!canceled[index]) controller.close();
            });
            return;
          }

          controllers.forEach((controller, index) => {
            if (!canceled[index]) controller.enqueue(result.value);
          });
          if (readAgain) {
            readAgain = false;
            void pull();
          }
        },
        (error: unknown) => {
          reading = false;
          finished = true;
          controllers.forEach((controller) => {
            controller.error(error);
          });
        },
      );
    };

    // This stream stops only when both branches have been canceled.
    const cancel = (index: number) => (reason: unknown): Promise<void> => {
      canceled[index] = true;
      reasons[index] = reason;
      if (canceled[0] && canceled[1] && !finished) {
        return reader.cancel(reasons);
      }
      return Promise.resolve();
    };

    const branch = (index: number) => new ReadableStream<R>({
      start(controller) {
        controllers[index] = controller;
      },
      pull,
      cancel: cancel(index),
    });

    return [branch(0), branch(1)];
  }

  /** An async iterator over the stream's chunks. It cancels the stream when the loop stops early. */
  values(options: { readonly preventCancel?: boolean } = {}): AsyncIterableIterator<R> {
    const reader = this.getReader();
    // Set once the iteration is over: the stream ended, or the loop stopped early.
    let finished = false;

    return {
      async next(): Promise<IteratorResult<R>> {
        if (finished) {
          return { done: true, value: undefined };
        }

        const result = await reader.read();
        if (result.done) {
          finished = true;
          reader.releaseLock();
          return { done: true, value: undefined };
        }
        return { done: false, value: result.value };
      },
      async return(value?: unknown): Promise<IteratorResult<R>> {
        // A `break` out of `for await`, or an error in its body, lands here; so may the end of
        // a loop that already read the stream to its end, which has nothing left to stop.
        if (finished) {
          return { done: true, value: undefined };
        }

        finished = true;
        if (options.preventCancel !== true) {
          await reader.cancel(value);
        }
        reader.releaseLock();
        return { done: true, value: undefined };
      },
      [Symbol.asyncIterator]() {
        return this;
      },
    };
  }

  [Symbol.asyncIterator](): AsyncIterableIterator<R> {
    return this.values();
  }

  /** @internal A read from the stream's reader (`ReadableStreamDefaultReader.read`). */
  readChunk(): Promise<ReadResult<R>> {
    this.disturbed = true;
    if (this.state === 'closed') {
      return Promise.resolve({ done: true, value: undefined });
    }
    if (this.state === 'errored') {
      return Promise.reject(this.storedError);
    }

    if (this.queue.length > 0) {
      const value = this.queue.shift()!;
      if (this.closeRequested && this.queue.length === 0) {
        this.finishClose();
      } else {
        this.pullIfNeeded();
      }
      return Promise.resolve({ done: false, value });
    }

    return new Promise<ReadResult<R>>((resolve, reject) => {
      this.reader!.pendingReads.push({ resolve, reject });
      this.pullIfNeeded();
    });
  }

  /** @internal Cancel from the stream itself or from its reader. */
  cancelStream(reason: unknown): Promise<void> {
    this.disturbed = true;
    if (this.state === 'closed') {
      return Promise.resolve();
    }
    if (this.state === 'errored') {
      return Promise.reject(this.storedError);
    }

    this.queue.length = 0;
    this.finishClose();

    try {
      return Promise.resolve(this.source.cancel?.(reason)).then(() => undefined);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  /** The controller handed to the source. Its methods act on this stream. */
  private makeController(): ReadableStreamController<R> {
    // The controller's getter and methods are called with the controller as `this`.
    const stream = this;

    return {
      get desiredSize() {
        if (stream.state === 'errored') return null;
        if (stream.state === 'closed') return 0;
        return stream.highWaterMark - stream.queue.length;
      },
      enqueue(chunk: R) {
        if (stream.closeRequested || stream.state !== 'readable') {
          throw new TypeError('auwla: the stream has ended; it takes no more chunks.');
        }

        // A read already waiting takes the chunk straight away.
        const waiting = stream.reader?.pendingReads.shift();
        if (waiting !== undefined) {
          waiting.resolve({ done: false, value: chunk });
        } else {
          stream.queue.push(chunk);
        }
        stream.pullIfNeeded();
      },
      close() {
        if (stream.closeRequested || stream.state !== 'readable') {
          throw new TypeError('auwla: the stream has already ended.');
        }

        stream.closeRequested = true;
        if (stream.queue.length === 0) {
          stream.finishClose();
        }
      },
      error(reason?: unknown) {
        stream.fail(reason);
      },
    };
  }

  /** Ask the source for more, if it can give some and the stream wants it. */
  private pullIfNeeded(): void {
    if (!this.started || this.closeRequested || this.state !== 'readable' || this.source.pull === undefined) {
      return;
    }

    const readWaiting = (this.reader?.pendingReads.length ?? 0) > 0;
    const roomInQueue = this.highWaterMark - this.queue.length > 0;
    if (!readWaiting && !roomInQueue) {
      return;
    }

    if (this.pulling) {
      this.pullAgain = true;
      return;
    }

    this.pulling = true;
    let pulled: unknown;
    try {
      pulled = this.source.pull(this.controller);
    } catch (error) {
      this.fail(error);
      return;
    }

    Promise.resolve(pulled).then(
      () => {
        this.pulling = false;
        if (this.pullAgain) {
          this.pullAgain = false;
          this.pullIfNeeded();
        }
      },
      (error: unknown) => {
        this.fail(error);
      },
    );
  }

  /** End the stream: waiting reads finish with `done`, and the reader's `closed` resolves. */
  private finishClose(): void {
    this.state = 'closed';
    const reader = this.reader;
    if (reader === null) {
      return;
    }

    for (const read of reader.pendingReads.splice(0)) {
      read.resolve({ done: true, value: undefined });
    }
    reader.settleClosed(null);
  }

  /** Fail the stream with `reason`: queued chunks are dropped and every read rejects. */
  private fail(reason: unknown): void {
    if (this.state !== 'readable') {
      return;
    }

    this.state = 'errored';
    this.storedError = reason;
    this.queue.length = 0;

    const reader = this.reader;
    if (reader === null) {
      return;
    }

    for (const read of reader.pendingReads.splice(0)) {
      read.reject(reason);
    }
    reader.settleClosed({ reason });
  }
}

export class ReadableStreamDefaultReader<R = Uint8Array> {
  /** Settles when the stream ends (resolved) or fails, or the lock is released (rejected). */
  readonly closed: Promise<void>;

  /** @internal Reads waiting for chunks, oldest first. */
  readonly pendingReads: PendingRead<R>[] = [];

  private stream: ReadableStream<R> | null;
  private resolveClosed!: () => void;
  private rejectClosed!: (reason: unknown) => void;
  private closedSettled = false;

  constructor(stream: ReadableStream<R>) {
    if (stream.locked) {
      throw new TypeError('auwla: the stream is already locked to a reader.');
    }

    this.stream = stream;
    stream.reader = this;

    this.closed = new Promise<void>((resolve, reject) => {
      this.resolveClosed = resolve;
      this.rejectClosed = reject;
    });
    // A rejection nobody waits for is expected here (a released lock), not an error to report.
    this.closed.catch(() => {});

    if (stream.state === 'closed') {
      this.settleClosed(null);
    } else if (stream.state === 'errored') {
      this.settleClosed({ reason: stream.storedError });
    }
  }

  /** The next chunk, or `{ done: true }` once the stream has ended. */
  read(): Promise<ReadResult<R>> {
    if (this.stream === null) {
      return Promise.reject(new TypeError('auwla: the reader has released its stream.'));
    }

    return this.stream.readChunk();
  }

  /** Stop the stream (`ReadableStream.cancel`), through the reader holding it. */
  cancel(reason?: unknown): Promise<void> {
    if (this.stream === null) {
      return Promise.reject(new TypeError('auwla: the reader has released its stream.'));
    }

    return this.stream.cancelStream(reason);
  }

  /** Unlock the stream, so another reader can read the rest. Reads still waiting reject. */
  releaseLock(): void {
    if (this.stream === null) {
      return;
    }

    const released = new TypeError('auwla: the reader released its stream.');
    for (const read of this.pendingReads.splice(0)) {
      read.reject(released);
    }
    this.settleClosed({ reason: released });

    this.stream.reader = null;
    this.stream = null;
  }

  /** @internal Settle `closed`: resolved with null, rejected with a reason. Once only. */
  settleClosed(failure: { readonly reason: unknown } | null): void {
    if (this.closedSettled) {
      return;
    }

    this.closedSettled = true;
    if (failure === null) {
      this.resolveClosed();
    } else {
      this.rejectClosed(failure.reason);
    }
  }
}
