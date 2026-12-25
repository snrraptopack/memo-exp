/** The name a file is saved under on the desktop. `DownloadApi.java` goes by the same order, with Android's own means. */
import { extname } from 'node:path';
import { MEDIA_TYPES } from '../files/picked-files.js';

/** What no file on Windows may have in its name, and a name must not lead to another folder. */
// eslint-disable-next-line no-control-regex
const NOT_IN_A_NAME = /[<>:"/\\|?*\u0000-\u001F]/g;

/**
 * The name the link gives, or the server, or the last part of the address. With the ending that its type has, when it is
 * without one.
 */
export function nameFor(given, address, headers) {
  const name = (given || namedBy(headers) || lastPartOf(address) || 'download').replace(NOT_IN_A_NAME, '_');
  if (extname(name) !== '') {
    return name;
  }
  const type = (headers.get('content-type') ?? '').split(';')[0].trim();
  const ending = Object.keys(MEDIA_TYPES).find((key) => MEDIA_TYPES[key] === type);
  return name + (ending ?? '');
}

/** `Content-Disposition: attachment; filename="invoice.pdf"`, or the one of its two forms that takes any letter. */
function namedBy(headers) {
  const text = headers.get('content-disposition') ?? '';
  const wide = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(text)?.[1];
  return wide === undefined ? /filename\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(text)?.slice(1).find((part) => part !== undefined) : decoded(wide);
}

function lastPartOf(address) {
  return address.startsWith('data:') ? undefined : decoded(new URL(address).pathname.split('/').pop());
}

function decoded(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
