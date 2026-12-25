/** What the first bytes of a picture's file say of it: its type, its size, and which way a camera held it. */

/** `{ type, width, height, turn }`, or null for what is no picture that Lynx can show. `turn` is the Exif orientation, 1 to 8. */
export function pictureIn(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length < 30) {
    return null;
  }
  if (view.getUint32(0) === 0x89504e47) {
    return { type: 'png', width: view.getUint32(16), height: view.getUint32(20), turn: 1 };
  }
  if (text(0, 4) === 'GIF8') {
    return { type: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true), turn: 1 };
  }
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') {
    return webp(view, text(12, 16));
  }
  return view.getUint16(0) === 0xffd8 ? jpeg(view) : null;
}

/** https://developers.google.com/speed/webp/docs/riff_container */
function webp(view, chunk) {
  if (chunk === 'VP8X') {
    const size = (at) => 1 + view.getUint16(at, true) + (view.getUint8(at + 2) << 16);
    return { type: 'webp', width: size(24), height: size(27), turn: 1 };
  }
  if (chunk === 'VP8L') {
    const bits = view.getUint32(21, true);
    return { type: 'webp', width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff), turn: 1 };
  }
  return { type: 'webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff, turn: 1 };
}

/** A JPEG is a row of parts, each with its length. One of them has the size, and one may have what the camera noted. */
function jpeg(view) {
  let turn = 1;
  for (let at = 2; at + 9 < view.byteLength;) {
    if (view.getUint8(at) !== 0xff) {
      return null;
    }
    const marker = view.getUint8(at + 1);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // SOF0 to SOF15, but for the three of these numbers that are something else.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { type: 'jpeg', width: view.getUint16(at + 7), height: view.getUint16(at + 5), turn };
    }
    if (marker === 0xe1) {
      turn = exifTurn(view, at + 4) ?? turn;
    }
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

/** The orientation in an Exif part that begins at `at`: `Exif\0\0`, then a TIFF header and a list of twelve bytes for each entry. */
function exifTurn(view, at) {
  if (at + 14 > view.byteLength || view.getUint32(at) !== 0x45786966) {
    return undefined;
  }
  const start = at + 6;
  const isLittle = view.getUint16(start) === 0x4949;
  const list = start + view.getUint32(start + 4, isLittle);
  if (list + 2 > view.byteLength) {
    return undefined;
  }
  const count = view.getUint16(list, isLittle);
  for (let entry = list + 2; entry < list + 2 + count * 12 && entry + 12 <= view.byteLength; entry += 12) {
    if (view.getUint16(entry, isLittle) === 0x0112) {
      const turn = view.getUint16(entry + 8, isLittle);
      return turn >= 1 && turn <= 8 ? turn : undefined;
    }
  }
  return undefined;
}

/**
 * The pixels of a picture, four bytes each, the right way up: `turn` is how the camera held it. Any other than 1 to 4 also
 * swaps its sides.
 */
export function upright(data, width, height, turn) {
  if (turn === 1) {
    return { data, width, height };
  }
  const swaps = turn > 4;
  const [across, down] = swaps ? [height, width] : [width, height];
  // As whole pixels: a copy, as bytes need not begin where four of them are one number.
  const from = new Uint32Array(Uint8Array.from(data).buffer);
  const to = new Uint32Array(across * down);
  for (let y = 0; y < down; y++) {
    for (let x = 0; x < across; x++) {
      const [along, below] = swaps ? [y, x] : [x, y];
      const left = turn === 2 || turn === 3 || turn === 7 || turn === 8 ? width - 1 - along : along;
      const top = turn === 3 || turn === 4 || turn === 6 || turn === 7 ? height - 1 - below : below;
      to[y * across + x] = from[top * width + left];
    }
  }
  return { data: new Uint8Array(to.buffer), width: across, height: down };
}
