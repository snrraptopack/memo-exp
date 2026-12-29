/**
 * A response made from a text, on Node: what nearly every route and server function answers with. A
 * `Response` there reads its body as a stream, which costs more than the rest of such an answer, so
 * this keeps the text, and the host writes it as it is (`node-host.ts`).
 *
 * To everything else it is a `Response`: `instanceof` says so, and what isn't here is asked of a real
 * one, made then (`#asReal`).
 */
import { NodeHeaders, type HeaderRecord } from './node-headers';

/** The status codes a response with a body can't have. `Response` says what is wrong with them. */
const NO_BODY = new Set([101, 103, 204, 205, 304]);

export class NodeResponse {
  readonly #body: string | Uint8Array | null;
  readonly #status: number;
  readonly #statusText: string;
  readonly #headers: NodeHeaders;
  #used = false;
  #real: Response | undefined;

  private constructor(body: string | Uint8Array | null, status: number, statusText: string, headers: NodeHeaders) {
    this.#body = body;
    this.#status = status;
    this.#statusText = statusText;
    this.#headers = headers;
  }

  /** `defaults` are headers `init` doesn't have to name: their names in lower case. */
  static of(text: string, defaults: HeaderRecord, init?: ResponseInit): Response {
    const status = init?.status ?? 200;
    const statusText = init?.statusText ?? '';
    if (!Number.isInteger(status) || status < 200 || status > 599 || NO_BODY.has(status) || statusText !== '') {
      const headers = new Headers(init?.headers);
      for (const [name, value] of Object.entries(defaults)) if (!headers.has(name)) headers.set(name, String(value));
      return new Response(text, { ...init, headers });
    }
    // The defaults are copied when a header is set: most answers set none.
    const headers = new NodeHeaders(defaults, false);
    if (init?.headers !== undefined) addAll(headers, init.headers);
    return new NodeResponse(text, status, statusText, headers) as unknown as Response;
  }

  /** A response from known bytes (or `null` for HEAD / 304 / 416) and a lowercase header record. */
  static ofBytes(body: Uint8Array | null, status: number, defaults: HeaderRecord): Response {
    return new NodeResponse(body, status, '', new NodeHeaders(defaults, false)) as unknown as Response;
  }

  /** What to write, if nothing has read the body or put a stream in its place. */
  static textOf(response: Response): string | undefined {
    if (!(#body in response)) return undefined;
    const own = response as unknown as NodeResponse;
    return own.#real === undefined && !own.#used && typeof own.#body === 'string' ? own.#body : undefined;
  }

  /** Known body (`string`, `Uint8Array`, or `null` for empty) for direct write in `node-host.ts`. */
  static bodyOf(response: Response): { readonly body: string | Uint8Array | null } | undefined {
    if (!(#body in response)) return undefined;
    const own = response as unknown as NodeResponse;
    return own.#real === undefined && !own.#used ? { body: own.#body } : undefined;
  }

  get status(): number { return this.#status; }
  get statusText(): string { return this.#statusText; }
  get ok(): boolean { return this.#status >= 200 && this.#status < 300; }
  get headers(): Headers { return this.#headers as unknown as Headers; }
  get type(): ResponseType { return 'default'; }
  get url(): string { return ''; }
  get redirected(): boolean { return false; }
  get bodyUsed(): boolean { return this.#real?.bodyUsed ?? this.#used; }
  get body(): Response['body'] { return this.#asReal().body; }

  text(): Promise<string> {
    if (this.#real !== undefined || this.#used) return this.#asReal().text();
    this.#used = true;
    if (this.#body === null) return Promise.resolve('');
    if (typeof this.#body === 'string') return Promise.resolve(this.#body);
    return Promise.resolve(new TextDecoder().decode(this.#body));
  }

  async json(): Promise<unknown> {
    return JSON.parse(await this.text());
  }

  arrayBuffer(): Promise<ArrayBuffer> {
    if (this.#real === undefined && !this.#used && this.#body instanceof Uint8Array) {
      this.#used = true;
      const copy = new Uint8Array(this.#body.byteLength);
      copy.set(this.#body);
      return Promise.resolve(copy.buffer);
    }
    return this.#asReal().arrayBuffer();
  }
  blob(): Promise<Blob> { return this.#asReal().blob(); }
  bytes(): Promise<Uint8Array<ArrayBuffer>> {
    if (this.#real === undefined && !this.#used && this.#body instanceof Uint8Array) {
      this.#used = true;
      const copy = new Uint8Array(this.#body.byteLength);
      copy.set(this.#body);
      return Promise.resolve(copy);
    }
    return this.#asReal().bytes();
  }
  formData(): Promise<FormData> { return this.#asReal().formData(); }
  clone(): Response { return this.#asReal().clone(); }

  #asReal(): Response {
    if (this.#real === undefined) {
      const initBody: BodyInit | null = this.#body === null ? null
        : typeof this.#body === 'string' ? this.#body
        : new Uint8Array(this.#body);
      const real = new Response(initBody, { status: this.#status, statusText: this.#statusText, headers: this.#headers.real() });
      // Read here already, so the real one is read too, and refuses to be read again.
      if (this.#used) void real.arrayBuffer();
      this.#headers.real(real.headers);
      this.#real = real;
    }
    return this.#real;
  }

  get [Symbol.toStringTag](): string { return 'Response'; }
}

// What `instanceof Response` looks at. Not `extends`, whose constructor would make a real one.
Object.setPrototypeOf(NodeResponse.prototype, Response.prototype);

function addAll(headers: NodeHeaders, given: NonNullable<ResponseInit['headers']>): void {
  if (given instanceof Headers || Symbol.iterator in given) {
    // One given twice is added to, as `new Headers(given)` does, but takes the place of a default.
    for (const [name, value] of new Headers(given as Headers)) {
      if (name === 'set-cookie') headers.append(name, value);
      else headers.set(name, value);
    }
    return;
  }
  for (const [name, value] of Object.entries(given as Record<string, string>)) headers.set(name, value);
}
