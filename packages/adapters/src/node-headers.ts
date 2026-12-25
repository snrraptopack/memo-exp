/**
 * `Headers` over what Node already has: the object `node:http` parsed a request into, or the one it is
 * to write. Reading a header, or setting an ordinary one, uses that object. Anything else (going
 * through them all, appending, deleting, a value that isn't plain text) makes a real `Headers` of it
 * first, which every later call then goes to, so the rules of the standard are Node's own to apply.
 *
 * Making a real one for each request and answer was a good part of what Node's built server cost
 * (`bench/server`).
 */

/** Names in lower case. A name given more than once has a list, as `node:http` writes them. */
export type HeaderRecord = Record<string, string | string[]>;

const NAME = /^[\w!#$%&'*+.^`|~-]+$/;
/** What `Headers` would keep as it is: nothing at the ends to trim, and nothing it refuses. */
const VALUE = /^[\x21-\x7e\x80-\xff](?:[\t\x20-\x7e\x80-\xff]*[\x21-\x7e\x80-\xff])?$/;

export class NodeHeaders {
  #record: HeaderRecord;
  #owned: boolean;
  #real: Headers | undefined;

  /** `owned`: whether the record is this object's to change. Otherwise it is copied first. */
  constructor(record: HeaderRecord, owned: boolean) {
    this.#record = record;
    this.#owned = owned;
  }

  /** The record, for as long as it is what these headers say. */
  get record(): HeaderRecord | undefined {
    return this.#real === undefined ? this.#record : undefined;
  }

  /** Real headers with the same content. `made` takes over as these: a request or response made from them. */
  real(made?: Headers): Headers {
    if (made !== undefined) return this.#real = made;
    if (this.#real === undefined) {
      const real = new Headers();
      for (const [name, value] of Object.entries(this.#record)) {
        if (Array.isArray(value)) for (const item of value) real.append(name, item);
        else if (value !== undefined) real.set(name, value);
      }
      this.#real = real;
    }
    return this.#real;
  }

  get(name: string): string | null {
    const value = this.#own(name);
    if (value === undefined) return this.#real?.get(name) ?? checked(name, null);
    return Array.isArray(value) ? value.join(', ') : value;
  }

  has(name: string): boolean {
    return this.#own(name) !== undefined || (this.#real?.has(name) ?? checked(name, false));
  }

  #own(name: string): string | string[] | undefined {
    if (this.#real !== undefined) return undefined;
    const key = String(name).toLowerCase();
    return Object.hasOwn(this.#record, key) ? this.#record[key] : undefined;
  }

  set(name: string, value: string): void {
    if (this.#real !== undefined || typeof value !== 'string' || !NAME.test(name) || !VALUE.test(value)) {
      this.real().set(name, value);
      return;
    }
    if (!this.#owned) {
      this.#record = { ...this.#record };
      this.#owned = true;
    }
    this.#record[name.toLowerCase()] = value;
  }

  append(name: string, value: string): void {
    this.real().append(name, value);
  }

  delete(name: string): void {
    this.real().delete(name);
  }

  getSetCookie(): string[] {
    return this.real().getSetCookie();
  }

  forEach(callback: (value: string, name: string, headers: Headers) => void, self?: unknown): void {
    this.real().forEach((value, name) => callback.call(self, value, name, this as unknown as Headers));
  }

  entries(): ReturnType<Headers['entries']> {
    return this.real().entries();
  }

  keys(): ReturnType<Headers['keys']> {
    return this.real().keys();
  }

  values(): ReturnType<Headers['values']> {
    return this.real().values();
  }

  [Symbol.iterator](): ReturnType<Headers['entries']> {
    return this.real().entries();
  }

  get [Symbol.toStringTag](): string {
    return 'Headers';
  }
}

// What `instanceof Headers` looks at. Not `extends`, whose constructor would make a real one.
Object.setPrototypeOf(NodeHeaders.prototype, Headers.prototype);

/** `value`, for a name that can be a header's. The real one says what is wrong with another. */
function checked<TValue>(name: string, value: TValue): TValue {
  if (!NAME.test(name)) new Headers().has(name);
  return value;
}
