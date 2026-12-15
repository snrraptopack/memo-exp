import type { RenderProgram } from './render-value';

export interface CapturedRender {
  /** Consumed at most once when a row cache returns this exact value. */
  verifiedAt: number | undefined;
  readonly bounded: boolean;
  readonly program: RenderProgram;
  readonly values: readonly unknown[];
  /** The root element's `key`; undefined when it has none. */
  readonly key: unknown;
}

// A derived class installs its private fields on the object returned by
// super(). Keep the same plain {} visible to application code, including
// its prototype and own keys, without indexing every temporary JSX value.
class PlainValue {
  constructor() {
    return {};
  }
}

export class RenderValue extends PlainValue {
  readonly #capture: CapturedRender;

  constructor(capture: CapturedRender) {
    super();
    this.#capture = capture;
  }

  static read(value: object): CapturedRender | undefined {
    // A private brand check never calls an authored getter or proxy trap.
    return #capture in value ? value.#capture : undefined;
  }
}
