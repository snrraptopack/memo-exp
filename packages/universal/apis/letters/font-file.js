/**
 * Reading a TrueType font: its name, which letters it has, and the outline of each. https://learn.microsoft.com/typography/opentype/spec/
 *
 * Only outlines of the `glyf` table are read, which nearly all fonts of Windows, macOS and Google Fonts have. One with
 * others (`CFF `, mostly an `.otf`) is passed over. Of a font with all weights in one file (`fvar`, `gvar`) the letters are
 * made for the weight that is asked for.
 */
import { shiftsFor } from './font-weights.js';

/** Each letter is given in this many units to the size of the font, whatever its file counts in. */
export const UNITS = 2048;

/** Where the fonts begin in a file: a `.ttc` has several. `head` is at least its first 4 KB. */
export function fontsIn(head) {
  if (head.byteLength < 12) {
    return [];
  }
  if (head.getUint32(0) !== 0x74746366) {
    return [0];
  }
  return Array.from({ length: Math.min(head.getUint32(8), 64) }, (_, index) => head.getUint32(12 + index * 4));
}

/** The parts of a font by their names, each `{ offset, length }` in the file. `view` begins at `from` in it. */
export function partsAt(view, start, from = 0) {
  const parts = new Map();
  const at = start - from;
  // `true` is Apple's word for it, and `OTTO` one without outlines that are read here.
  const kind = view.getUint32(at);
  if (kind !== 0x00010000 && kind !== 0x74727565) {
    return parts;
  }
  for (let index = 0, entry = at + 12; index < view.getUint16(at + 4); index++, entry += 16) {
    const name = String.fromCharCode(view.getUint8(entry), view.getUint8(entry + 1), view.getUint8(entry + 2), view.getUint8(entry + 3));
    parts.set(name, { offset: view.getUint32(entry + 8), length: view.getUint32(entry + 12) });
  }
  return parts;
}

/** The families a font says it is of, in small letters, from its `name` part. */
export function familiesIn(view) {
  const families = new Set();
  const texts = view.getUint16(4);
  for (let index = 0, entry = 6; index < view.getUint16(2); index++, entry += 12) {
    const [platform, name] = [view.getUint16(entry), view.getUint16(entry + 6)];
    // The family, and the one that also has the weights that Windows does not know.
    if (name !== 1 && name !== 16) {
      continue;
    }
    const [length, at] = [view.getUint16(entry + 8), texts + view.getUint16(entry + 10)];
    let text = '';
    for (let place = at; place < at + length; place += platform === 1 ? 1 : 2) {
      text += String.fromCharCode(platform === 1 ? view.getUint8(place) : view.getUint16(place));
    }
    families.add(text.toLowerCase());
  }
  return [...families];
}

/** How heavy a font is, and whether it is an italic one, from its `OS/2` part. */
export function lookIn(view) {
  return { weight: view.getUint16(4), isItalic: (view.getUint16(62) & 1) !== 0 };
}

/** A font in the bytes of its file. */
export class Font {
  #view;
  #parts;
  #scale;
  /** Where the `glyf` part has each letter: four bytes each, or two that count for double. */
  #isLong;
  #count;
  #widths;
  #glyphOf;

  constructor(bytes, start = 0) {
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.#parts = partsAt(this.#view, start);
    const view = this.#view;
    const head = this.#at('head');
    this.#scale = UNITS / view.getUint16(head + 18);
    this.#isLong = view.getInt16(head + 50) === 1;
    this.#count = view.getUint16(this.#at('maxp') + 4);
    const across = this.#at('hhea');
    this.#widths = view.getUint16(across + 34);
    this.ascent = view.getInt16(across + 4) * this.#scale;
    this.descent = -view.getInt16(across + 6) * this.#scale;
    this.#glyphOf = lettersOf(view, this.#at('cmap'));
  }

  #at(name) {
    return this.#parts.get(name).offset;
  }

  /** Whether it has this letter, by its number in Unicode. */
  has(letter) {
    return this.#glyphOf(letter) !== 0;
  }

  /**
   * How far the next letter stands from this one, and its outline, with y going up from the line it stands on:
   * `[1366, 'M 10 0 L 30 0 Q 40 10 30 20 Z']`.
   */
  letter(letter, weight) {
    const glyph = this.#glyphOf(letter);
    const { contours, width } = this.#outline(glyph, weight, 0);
    return [Math.round(width * this.#scale), contours.map((points) => this.#written(points)).join(' ')];
  }

  #width(glyph) {
    return this.#view.getUint16(this.#at('hmtx') + Math.min(glyph, this.#widths - 1) * 4);
  }

  /** The points of each closed line of a letter, `{ x, y, isOn }`, and its width. */
  #outline(glyph, weight, depth) {
    const view = this.#view;
    const width = this.#width(glyph);
    const places = this.#at('loca');
    const place = (index) => (this.#isLong ? view.getUint32(places + index * 4) : view.getUint16(places + index * 2) * 2);
    if (glyph >= this.#count || place(glyph) === place(glyph + 1) || depth > 5) {
      const [, across] = shiftsFor(view, this.#parts, glyph, weight, [], []).slice(-4);
      return { contours: [], width: width + (across?.x ?? 0) };
    }
    const at = this.#at('glyf') + place(glyph);
    return view.getInt16(at) < 0 ? this.#madeOfOthers(at, glyph, width, weight, depth) : this.#simple(at, glyph, width, weight);
  }

  #simple(start, glyph, width, weight) {
    const view = this.#view;
    const ends = Array.from({ length: view.getInt16(start) }, (_, index) => view.getUint16(start + 10 + index * 2));
    const count = (ends.at(-1) ?? -1) + 1;
    let at = start + 10 + ends.length * 2;
    // Instructions for screens with few pixels.
    at += 2 + view.getUint16(at);
    const flags = [];
    while (flags.length < count) {
      const flag = view.getUint8(at++);
      const times = (flag & 8) === 0 ? 1 : 1 + view.getUint8(at++);
      for (let time = 0; time < times; time++) {
        flags.push(flag);
      }
    }
    const side = (isShort, isSameOrMore) => {
      let value = 0;
      return flags.map((flag) => {
        if ((flag & isShort) !== 0) {
          value += (flag & isSameOrMore) !== 0 ? view.getUint8(at) : -view.getUint8(at);
          at += 1;
        } else if ((flag & isSameOrMore) === 0) {
          value += view.getInt16(at);
          at += 2;
        }
        return value;
      });
    };
    const across = side(2, 16);
    const up = side(4, 32);
    const points = flags.map((flag, index) => ({ x: across[index], y: up[index], isOn: (flag & 1) !== 0 }));
    const shifts = shiftsFor(view, this.#parts, glyph, weight, points, ends);
    const moved = points.map(({ x, y, isOn }, index) => ({ x: x + (shifts[index]?.x ?? 0), y: y + (shifts[index]?.y ?? 0), isOn }));
    return {
      contours: ends.map((end, index) => moved.slice(index === 0 ? 0 : ends[index - 1] + 1, end + 1)),
      width: width + (shifts[count + 1]?.x ?? 0) - (shifts[count]?.x ?? 0),
    };
  }

  /** A letter such as é: an e, and an accent put above it. */
  #madeOfOthers(start, glyph, width, weight, depth) {
    const view = this.#view;
    const parts = [];
    for (let at = start + 10, goesOn = true; goesOn;) {
      const flags = view.getUint16(at);
      const part = { glyph: view.getUint16(at + 2), x: 0, y: 0, matrix: [1, 0, 0, 1], isWidth: (flags & 0x200) !== 0 };
      at += 4;
      const isWide = (flags & 1) !== 0;
      if ((flags & 2) !== 0) {
        [part.x, part.y] = isWide ? [view.getInt16(at), view.getInt16(at + 2)] : [view.getInt8(at), view.getInt8(at + 1)];
      }
      at += isWide ? 4 : 2;
      const number = () => {
        at += 2;
        return view.getInt16(at - 2) / 16384;
      };
      if ((flags & 8) !== 0) {
        const scale = number();
        part.matrix = [scale, 0, 0, scale];
      } else if ((flags & 0x40) !== 0) {
        part.matrix = [number(), 0, 0, number()];
      } else if ((flags & 0x80) !== 0) {
        part.matrix = [number(), number(), number(), number()];
      }
      parts.push(part);
      goesOn = (flags & 0x20) !== 0;
    }

    // Here each part counts as a point.
    const shifts = shiftsFor(view, this.#parts, glyph, weight, parts, parts.map((_, index) => index));
    let whole = width + (shifts[parts.length + 1]?.x ?? 0) - (shifts[parts.length]?.x ?? 0);
    const contours = parts.flatMap(({ glyph: other, x, y, matrix: [a, b, c, d], isWidth }, index) => {
      const inner = this.#outline(other, weight, depth + 1);
      if (isWidth) {
        whole = inner.width;
      }
      const [right, higher] = [x + (shifts[index]?.x ?? 0), y + (shifts[index]?.y ?? 0)];
      return inner.contours.map((points) => points.map((point) => ({ x: a * point.x + c * point.y + right, y: b * point.x + d * point.y + higher, isOn: point.isOn })));
    });
    return { contours, width: whole };
  }

  /** A closed line as a path. Between two points that are not on the line, one in their middle is. */
  #written(points) {
    if (points.length < 2) {
      return '';
    }
    const middle = (one, other) => ({ x: (one.x + other.x) / 2, y: (one.y + other.y) / 2, isOn: true });
    const number = (value) => Math.round(value * this.#scale);
    const text = ({ x, y }) => `${number(x)} ${number(y)}`;
    const firstOn = points.findIndex(({ isOn }) => isOn);
    const begin = firstOn === -1 ? middle(points.at(-1), points[0]) : points[firstOn];
    const rest = firstOn === -1 ? points : [...points.slice(firstOn + 1), ...points.slice(0, firstOn)];
    let path = `M ${text(begin)}`;
    let bend;
    for (const point of [...rest, begin]) {
      if (point.isOn) {
        path += bend === undefined ? ` L ${text(point)}` : ` Q ${text(bend)} ${text(point)}`;
        bend = undefined;
      } else {
        path += bend === undefined ? '' : ` Q ${text(bend)} ${text(middle(bend, point))}`;
        bend = point;
      }
    }
    return `${path} Z`;
  }
}

/** Which outline a letter has, by its number in Unicode: 0 for none. From the `cmap` part at `start`. */
function lettersOf(view, start) {
  const lists = Array.from({ length: view.getUint16(start + 2) }, (_, index) => {
    const entry = start + 4 + index * 8;
    const at = start + view.getUint32(entry + 4);
    return { platform: view.getUint16(entry), at, format: view.getUint16(at) };
  });
  const isUnicode = ({ platform }) => platform === 0 || platform === 3;
  const all = lists.find((list) => isUnicode(list) && list.format === 12);
  const most = lists.find((list) => isUnicode(list) && list.format === 4);
  if (all !== undefined) {
    return (letter) => inGroups(view, all.at, letter);
  }
  return most === undefined ? () => 0 : (letter) => inSegments(view, most.at, letter);
}

/** The list for all of Unicode: groups of letters that follow each other, `first, last, outline of the first`. */
function inGroups(view, start, letter) {
  let [low, high] = [0, view.getUint32(start + 12) - 1];
  while (low <= high) {
    const middle = (low + high) >> 1;
    const at = start + 16 + middle * 12;
    if (letter < view.getUint32(at)) {
      high = middle - 1;
    } else if (letter > view.getUint32(at + 4)) {
      low = middle + 1;
    } else {
      return view.getUint32(at + 8) + letter - view.getUint32(at);
    }
  }
  return 0;
}

/** The older list, for the letters below 65536. */
function inSegments(view, start, letter) {
  if (letter > 0xffff) {
    return 0;
  }
  const size = view.getUint16(start + 6);
  const ends = start + 14;
  const firsts = ends + size + 2;
  for (let at = 0; at < size; at += 2) {
    if (letter > view.getUint16(ends + at)) {
      continue;
    }
    const first = view.getUint16(firsts + at);
    if (letter < first) {
      return 0;
    }
    const more = view.getUint16(firsts + size + at);
    const place = firsts + size * 2 + at;
    const away = view.getUint16(place);
    const glyph = away === 0 ? letter : view.getUint16(place + away + (letter - first) * 2);
    return glyph === 0 ? 0 : (glyph + more) & 0xffff;
  }
  return 0;
}
