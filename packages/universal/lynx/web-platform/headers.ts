/**
 * `Headers`: a request's or response's HTTP headers, read and written by name in any case.
 *
 * Names are kept in lower case. Iterating gives the names sorted, each once with its values joined
 * by ", ", except `Set-Cookie`, whose values are given one by one: a cookie's own text can hold a
 * comma, so joined cookies could not be told apart (`getSetCookie` gives them as a list too).
 *
 * https://fetch.spec.whatwg.org/#headers-class
 */

/** What a `Headers` can be made from: another one, pairs of name and value, or an object. */
export type HeadersInit = Headers | Iterable<readonly [string, string]> | Record<string, string>;

/** The characters an HTTP header name may hold (a "token", RFC 9110). */
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/** HTTP whitespace, which a header value loses at its ends. */
const EDGE_WHITESPACE = /^[\t\n\r ]+|[\t\n\r ]+$/g;

export class Headers {
  /** Each header as written, in the order it was added: lower-case name and value. */
  private readonly list: [string, string][] = [];

  constructor(init?: HeadersInit) {
    if (init === undefined || init === null) {
      return;
    }

    if (init instanceof Headers) {
      for (const [name, value] of init.list) {
        this.list.push([name, value]);
      }
    } else if (typeof (init as Iterable<unknown>)[Symbol.iterator] === 'function') {
      for (const pair of init as Iterable<readonly [string, string]>) {
        const fields = [...pair];
        if (fields.length !== 2) {
          throw new TypeError('auwla: each header must be a [name, value] pair.');
        }
        this.append(String(fields[0]), String(fields[1]));
      }
    } else if (typeof init === 'object') {
      for (const name of Object.keys(init)) {
        this.append(name, String((init as Record<string, string>)[name]));
      }
    } else {
      throw new TypeError('auwla: headers are a Headers, a list of [name, value] pairs, or an object.');
    }
  }

  /** Add a value for `name`, after any it has. */
  append(name: string, value: string): void {
    this.list.push([checkedName(name), checkedValue(value)]);
  }

  /** Make `value` the only value of `name`, where its first value was. */
  set(name: string, value: string): void {
    const key = checkedName(name);
    const normalized = checkedValue(value);
    const first = this.list.findIndex(([existing]) => existing === key);
    if (first === -1) {
      this.list.push([key, normalized]);
      return;
    }

    this.list[first] = [key, normalized];
    for (let index = this.list.length - 1; index > first; index--) {
      if (this.list[index]![0] === key) {
        this.list.splice(index, 1);
      }
    }
  }

  /** `name`'s values joined by ", ", or null when it has none. */
  get(name: string): string | null {
    const key = checkedName(name);
    const values = this.list.filter(([existing]) => existing === key).map(([, value]) => value);
    return values.length === 0 ? null : values.join(', ');
  }

  /** Each `Set-Cookie` value, one cookie each. */
  getSetCookie(): string[] {
    return this.list.filter(([name]) => name === 'set-cookie').map(([, value]) => value);
  }

  has(name: string): boolean {
    const key = checkedName(name);
    return this.list.some(([existing]) => existing === key);
  }

  delete(name: string): void {
    const key = checkedName(name);
    for (let index = this.list.length - 1; index >= 0; index--) {
      if (this.list[index]![0] === key) {
        this.list.splice(index, 1);
      }
    }
  }

  forEach(callback: (value: string, name: string, headers: Headers) => void, thisArg?: unknown): void {
    for (const [name, value] of this.entries()) {
      callback.call(thisArg, value, name, this);
    }
  }

  /** The headers sorted by name: each name once, but each `Set-Cookie` on its own. */
  *entries(): IterableIterator<[string, string]> {
    const names = [...new Set(this.list.map(([name]) => name))].sort();
    for (const name of names) {
      if (name === 'set-cookie') {
        for (const cookie of this.getSetCookie()) {
          yield [name, cookie];
        }
      } else {
        yield [name, this.get(name)!];
      }
    }
  }

  *keys(): IterableIterator<string> {
    for (const [name] of this.entries()) {
      yield name;
    }
  }

  *values(): IterableIterator<string> {
    for (const [, value] of this.entries()) {
      yield value;
    }
  }

  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.entries();
  }

  get [Symbol.toStringTag](): string {
    return 'Headers';
  }
}

/** `name` in lower case, after checking it is a header name. */
function checkedName(name: string): string {
  const text = String(name);
  if (!TOKEN.test(text)) {
    throw new TypeError(`auwla: "${text}" is not a valid HTTP header name.`);
  }
  return text.toLowerCase();
}

/** `value` without whitespace at its ends, after checking it holds no line break or NUL. */
function checkedValue(value: string): string {
  const text = String(value).replace(EDGE_WHITESPACE, '');
  if (/[\0\r\n]/.test(text)) {
    throw new TypeError(`auwla: a header value cannot hold a line break or NUL: "${text}".`);
  }
  return text;
}
