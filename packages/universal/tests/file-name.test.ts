/** What a file is called that a link with `download` saves on the desktop (`apis/download/file-name.js`). */
import { expect, it } from 'bun:test';
import { nameFor } from '../apis/download/file-name.js';

const named = (given: string, address: string, headers: Record<string, string> = {}) => nameFor(given, address, new Headers(headers));

it.each([
  ['drawing.png', 'drawing.png', 'data:image/png;base64,AA==', {}],
  ['the ending of its type', 'drawing', 'data:image/png;base64,AA==', { 'content-type': 'image/png' }, 'drawing.png'],
  ['what the server says', '', 'https://shop.dev/get?id=1', { 'content-disposition': 'attachment; filename="Invoice 12.pdf"' }, 'Invoice 12.pdf'],
  ['what it says in any letters', '', 'https://shop.dev/get', { 'content-disposition': "attachment; filename=a.pdf; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf" }, 'résumé.pdf'],
  ['the end of the address', '', 'https://shop.dev/files/a%20b.txt?x=1', {}, 'a b.txt'],
  ['nothing at all', '', 'data:text/plain,Hi', {}, 'download'],
  ['no way to another folder', '../../up:date?.txt', 'data:,', {}, '.._.._up_date_.txt'],
] as const)('goes by %s', (_what, given, address, headers, expected: string = given) => {
  expect(named(given, address, headers)).toBe(expected);
});
