/**
 * `FormData`: named fields, each text or a file, sent as a `multipart/form-data` body. A server
 * function's arguments travel this way when they hold files (`@auwla/data`,
 * `server-function-body.ts`), and an app can send one to any endpoint with `fetch`.
 *
 * It also reads a `<form>`'s fields into one, as in a browser (`new FormData(form, submitter)`, `fields.ts`).
 *
 * https://xhr.spec.whatwg.org/#interface-formdata
 * https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#multipart-form-data
 */
import { Blob, File } from './blob';
import { concatBytes } from './bytes';
import { utf8Decoder, utf8Encoder } from './text';

/** A field's value: text, or a file. A plain `Blob` is kept as a `File` named "blob". */
export type FormDataEntryValue = string | File;

export class FormData {
  /** The fields in the order they were added. Two fields can share a name. */
  private readonly entryList: [string, FormDataEntryValue][] = [];

  constructor(form?: unknown, submitter?: unknown) {
    if (form === undefined || form === null) {
      return;
    }
    const { formEntries } = form as { formEntries?(submitter?: unknown): [string, string | Blob][] };
    if (typeof formEntries !== 'function') {
      throw new TypeError('auwla: new FormData(form) reads a <form> element.');
    }
    for (const [name, value] of formEntries.call(form, submitter)) {
      this.append(name, value);
    }
  }

  /** Add a field, after any with the same name. */
  append(name: string, value: string | Blob, filename?: string): void {
    this.entryList.push(entry(name, value, filename));
  }

  /** Replace every field named `name` with this one, where the first of them was. */
  set(name: string, value: string | Blob, filename?: string): void {
    const replacement = entry(name, value, filename);
    const first = this.entryList.findIndex(([key]) => key === replacement[0]);
    if (first === -1) {
      this.entryList.push(replacement);
      return;
    }

    this.entryList[first] = replacement;
    for (let index = this.entryList.length - 1; index > first; index--) {
      if (this.entryList[index]![0] === replacement[0]) {
        this.entryList.splice(index, 1);
      }
    }
  }

  /** The first field named `name`'s value, or null. */
  get(name: string): FormDataEntryValue | null {
    return this.entryList.find(([key]) => key === String(name))?.[1] ?? null;
  }

  /** Every value of the fields named `name`. */
  getAll(name: string): FormDataEntryValue[] {
    return this.entryList.filter(([key]) => key === String(name)).map(([, value]) => value);
  }

  has(name: string): boolean {
    return this.entryList.some(([key]) => key === String(name));
  }

  delete(name: string): void {
    for (let index = this.entryList.length - 1; index >= 0; index--) {
      if (this.entryList[index]![0] === String(name)) {
        this.entryList.splice(index, 1);
      }
    }
  }

  forEach(callback: (value: FormDataEntryValue, name: string, form: FormData) => void, thisArg?: unknown): void {
    for (const [name, value] of [...this.entryList]) {
      callback.call(thisArg, value, name, this);
    }
  }

  *entries(): IterableIterator<[string, FormDataEntryValue]> {
    for (const [name, value] of [...this.entryList]) {
      yield [name, value];
    }
  }

  *keys(): IterableIterator<string> {
    for (const [name] of this.entries()) {
      yield name;
    }
  }

  *values(): IterableIterator<FormDataEntryValue> {
    for (const [, value] of this.entries()) {
      yield value;
    }
  }

  [Symbol.iterator](): IterableIterator<[string, FormDataEntryValue]> {
    return this.entries();
  }

  get [Symbol.toStringTag](): string {
    return 'FormData';
  }
}

/** One field: text stays text; a blob becomes a file named by `filename`, its own name, or "blob". */
function entry(name: string, value: string | Blob, filename?: string): [string, FormDataEntryValue] {
  if (!(value instanceof Blob)) {
    return [String(name), String(value)];
  }

  if (value instanceof File && filename === undefined) {
    return [String(name), value];
  }

  const file = new File([value], filename ?? (value instanceof File ? value.name : 'blob'), {
    type: value.type,
    lastModified: value instanceof File ? value.lastModified : undefined,
  });
  return [String(name), file];
}

/** A `multipart/form-data` body: its bytes and the content type naming its boundary. */
export interface MultipartBody {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

/**
 * `form` as a `multipart/form-data` body. Each field is a part opened by the boundary line, with
 * its name, and a file's name and type, in the part's headers. Line breaks in names and text
 * values become CRLF, and quotes and line breaks in names are escaped, as the HTML standard says.
 */
export function encodeMultipart(form: FormData): MultipartBody {
  const boundary = `----AuwlaFormBoundary${randomHex(16)}`;
  const parts: Uint8Array[] = [];

  for (const [name, value] of form.entries()) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${escapeName(name)}"`;
    if (typeof value === 'string') {
      head += '\r\n\r\n';
      parts.push(utf8Encoder.encode(head), utf8Encoder.encode(crlf(value)), utf8Encoder.encode('\r\n'));
    } else {
      head += `; filename="${escapeName(value.name)}"\r\nContent-Type: ${value.type || 'application/octet-stream'}\r\n\r\n`;
      parts.push(utf8Encoder.encode(head), value.bytesValue, utf8Encoder.encode('\r\n'));
    }
  }

  parts.push(utf8Encoder.encode(`--${boundary}--\r\n`));
  return { bytes: concatBytes(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

/** The fields of an `application/x-www-form-urlencoded` body, read into a `FormData`. */
export function decodeUrlEncoded(text: string): FormData {
  const form = new FormData();
  for (const [name, value] of new URLSearchParams(text)) {
    form.append(name, value);
  }
  return form;
}

/**
 * The fields of a `multipart/form-data` body, read into a `FormData`: the reverse of
 * `encodeMultipart`. `contentType` names the boundary between the parts. A part with a file name
 * becomes a `File` of its bytes and type; any other part, the UTF-8 text of its bytes.
 *
 * https://datatracker.ietf.org/doc/html/rfc7578
 */
export function decodeMultipart(bytes: Uint8Array, contentType: string): FormData {
  const boundary = /;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (boundary === null) {
    throw new TypeError(`auwla: the multipart body's content type names no boundary: "${contentType}".`);
  }

  const delimiter = utf8Encoder.encode(`--${boundary[1] ?? boundary[2]}`);
  const form = new FormData();

  // Each part runs from the end of one delimiter line to the CRLF before the next delimiter.
  let start = indexOfBytes(bytes, delimiter, 0);
  if (start === -1) {
    throw new TypeError('auwla: the multipart body has no part.');
  }

  while (true) {
    const afterDelimiter = start + delimiter.length;
    // `--` straight after a delimiter ends the body.
    if (bytes[afterDelimiter] === 0x2d && bytes[afterDelimiter + 1] === 0x2d) {
      return form;
    }

    const partStart = afterDelimiter + 2;
    const next = indexOfBytes(bytes, delimiter, partStart);
    if (next === -1) {
      throw new TypeError('auwla: the multipart body ends without its closing boundary.');
    }

    readPart(bytes.subarray(partStart, next - 2), form);
    start = next;
  }
}

/** One part, its headers then a blank line then its content, added to `form`. */
function readPart(part: Uint8Array, form: FormData): void {
  const blankLine = indexOfBytes(part, utf8Encoder.encode('\r\n\r\n'), 0);
  if (blankLine === -1) {
    throw new TypeError('auwla: a multipart part has no blank line after its headers.');
  }

  const headers = utf8Decoder.decode(part.subarray(0, blankLine)).split('\r\n');
  const content = part.subarray(blankLine + 4);

  let name: string | null = null;
  let filename: string | null = null;
  let type = '';
  for (const header of headers) {
    const colon = header.indexOf(':');
    const field = header.slice(0, colon).trim().toLowerCase();
    const value = header.slice(colon + 1).trim();
    if (field === 'content-disposition') {
      name = parameter(value, 'name');
      filename = parameter(value, 'filename');
    } else if (field === 'content-type') {
      type = value;
    }
  }

  if (name === null) {
    throw new TypeError('auwla: a multipart part has no name.');
  }

  if (filename === null) {
    form.append(name, utf8Decoder.decode(content));
  } else {
    form.append(name, new File([content], filename, { type }));
  }
}

/** A quoted parameter of a header value, as `name` in `form-data; name="title"`, unescaped. */
function parameter(value: string, key: string): string | null {
  const match = new RegExp(`;\\s*${key}="([^"]*)"`, 'i').exec(value);
  if (match === null) {
    return null;
  }
  return match[1]!.replace(/%22/g, '"').replace(/%0D/g, '\r').replace(/%0A/g, '\n');
}

/** Where `needle` first appears in `haystack` at or after `from`, or -1. */
function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let index = from; index <= haystack.length - needle.length; index++) {
    for (let offset = 0; offset < needle.length; offset++) {
      if (haystack[index + offset] !== needle[offset]) {
        continue outer;
      }
    }
    return index;
  }
  return -1;
}

/** Line breaks as CRLF, the only line break a multipart body has. */
function crlf(text: string): string {
  return text.replace(/\r\n|\r|\n/g, '\r\n');
}

/** A name in a part's header: line breaks as CRLF, then escaped with the quote that ends it. */
function escapeName(name: string): string {
  return crlf(name).replace(/\n/g, '%0A').replace(/\r/g, '%0D').replace(/"/g, '%22');
}

/** `length` random hexadecimal digits, so a boundary does not turn up in the fields it separates. */
function randomHex(length: number): string {
  let digits = '';
  while (digits.length < length) {
    digits += Math.floor(Math.random() * 16).toString(16);
  }
  return digits;
}
