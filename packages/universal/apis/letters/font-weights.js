/**
 * A font with all its weights in one file has the outline of one of them, and how far each point moves for the others.
 *
 * https://learn.microsoft.com/typography/opentype/spec/otvaroverview, and of its parts `fvar`, `avar` and `gvar`.
 */

const WEIGHT = 'wght';

/**
 * Where a browser has a font on its other axes when nobody says: the cut for text, as wide as it was drawn. Some files
 * begin elsewhere, such as at the cut for posters. As in https://github.com/googlefonts/axisregistry.
 *
 * @type {Readonly<Record<string, number>>}
 */
export const USUAL_PLACES = { opsz: 14, wdth: 100 };

/** The lightest and the heaviest that a font can be, from its `fvar` part, or undefined for one that has no others. */
export function weightsIn(view) {
  const axis = axesIn(view, 0).find(({ tag }) => tag === WEIGHT);
  return axis === undefined ? undefined : [axis.least, axis.most];
}

/** Each axis of a font, from its `fvar` part at `start`: its name, how far it goes, and where the font's own outline is. */
export function axesIn(view, start) {
  const [first, count, size] = [view.getUint16(start + 4), view.getUint16(start + 8), view.getUint16(start + 10)];
  return Array.from({ length: count }, (_, index) => {
    const at = start + first + index * size;
    const number = (place) => view.getInt32(at + place) / 65536;
    const tag = String.fromCharCode(...[0, 1, 2, 3].map((place) => view.getUint8(at + place)));
    return { tag, least: number(4), own: number(8), most: number(12) };
  });
}

/** Where the asked weight, and the usual place on the others, lies on each axis: 0 for the font's own, 1 for its heaviest, -1 for its lightest. */
function placeOf(view, parts, weight) {
  const axes = axesIn(view, parts.get('fvar').offset);
  const places = axes.map(({ tag, least, own, most }) => {
    const asked = Math.min(most, Math.max(least, tag === WEIGHT ? weight : USUAL_PLACES[tag] ?? own));
    return asked === own ? 0 : asked < own ? (asked - own) / (own - least) : (asked - own) / (most - own);
  });
  return parts.has('avar') ? bent(view, parts.get('avar').offset, places) : places;
}

/** A font may say that its weights do not lie evenly: `from, to` for some places, and in between is in between. */
function bent(view, start, places) {
  let at = start + 8;
  return places.map((place) => {
    const count = view.getUint16(at);
    const pairs = Array.from({ length: count }, (_, index) => [view.getInt16(at + 2 + index * 4) / 16384, view.getInt16(at + 4 + index * 4) / 16384]);
    at += 2 + count * 4;
    const next = pairs.findIndex(([from]) => from >= place);
    if (next < 1) {
      return next === 0 ? pairs[0][1] : place;
    }
    const [[fromLow, toLow], [fromHigh, toHigh]] = [pairs[next - 1], pairs[next]];
    return toLow + ((place - fromLow) / (fromHigh - fromLow)) * (toHigh - toLow);
  });
}

/**
 * How far each point of a letter moves for this weight, `{ x, y }`, and after those the four that say how wide it is: the
 * first of them is where the letter begins, the second where the next one does. Empty for a font with one weight.
 *
 * `ends` has the last point of each closed line.
 */
export function shiftsFor(view, parts, glyph, weight, points, ends) {
  if (!parts.has('gvar') || !parts.has('fvar')) {
    return [];
  }
  const start = parts.get('gvar').offset;
  const isLong = (view.getUint16(start + 14) & 1) !== 0;
  const place = (index) => (isLong ? view.getUint32(start + 20 + index * 4) : view.getUint16(start + 20 + index * 2) * 2);
  const all = Array.from({ length: points.length + 4 }, () => ({ x: 0, y: 0 }));
  if (glyph >= view.getUint16(start + 12) || place(glyph) === place(glyph + 1)) {
    return all;
  }

  const places = placeOf(view, parts, weight);
  const axes = places.length;
  const letter = start + view.getUint32(start + 16) + place(glyph);
  const about = view.getUint16(letter);
  let data = letter + view.getUint16(letter + 2);
  let shared;
  if ((about & 0x8000) !== 0) {
    [shared, data] = numbersOfPoints(view, data);
  }

  let header = letter + 4;
  for (let index = 0; index < (about & 0x0fff); index++) {
    const [size, kind] = [view.getUint16(header), view.getUint16(header + 2)];
    header += 4;
    const corner = (at) => Array.from({ length: axes }, (_, axis) => view.getInt16(at + axis * 2) / 16384);
    let peak;
    if ((kind & 0x8000) !== 0) {
      peak = corner(header);
      header += axes * 2;
    } else {
      peak = corner(start + view.getUint32(start + 8) + (kind & 0x0fff) * axes * 2);
    }
    let [from, to] = [peak.map((value) => Math.min(value, 0)), peak.map((value) => Math.max(value, 0))];
    if ((kind & 0x4000) !== 0) {
      [from, to] = [corner(header), corner(header + axes * 2)];
      header += axes * 4;
    }

    const part = peak.reduce((product, value, axis) => product * shareOf(places[axis], from[axis], value, to[axis]), 1);
    if (part !== 0) {
      let at = data;
      let moved = shared;
      if ((kind & 0x2000) !== 0) {
        [moved, at] = numbersOfPoints(view, at);
      }
      const count = moved?.length ?? all.length;
      let [across, up] = [[], []];
      [across, at] = distances(view, at, count);
      [up, at] = distances(view, at, count);
      add(all, moved, across, up, part, points, ends);
    }
    data += size;
  }
  return all;
}

/** How much of a change counts at `place`: all of it at its peak, and less towards where it begins and ends. */
function shareOf(place, from, peak, to) {
  if (peak === 0 || place === peak) {
    return 1;
  }
  if (place <= from || place >= to) {
    return 0;
  }
  return place < peak ? (place - from) / (peak - from) : (to - place) / (to - peak);
}

/** Which points a change moves, or undefined for all of them, and where the bytes go on. */
function numbersOfPoints(view, start) {
  let at = start;
  let count = view.getUint8(at++);
  if (count === 0) {
    return [undefined, at];
  }
  if ((count & 0x80) !== 0) {
    count = ((count & 0x7f) << 8) | view.getUint8(at++);
  }
  const numbers = [];
  let number = 0;
  while (numbers.length < count) {
    const run = view.getUint8(at++);
    for (let index = 0; index <= (run & 0x7f) && numbers.length < count; index++) {
      const isWide = (run & 0x80) !== 0;
      number += isWide ? view.getUint16(at) : view.getUint8(at);
      at += isWide ? 2 : 1;
      numbers.push(number);
    }
  }
  return [numbers, at];
}

/** How far those points move along one side, and where the bytes go on. */
function distances(view, start, count) {
  let at = start;
  const values = [];
  while (values.length < count) {
    const run = view.getUint8(at++);
    for (let index = 0; index <= (run & 0x3f); index++) {
      if ((run & 0x80) !== 0) {
        values.push(0);
      } else if ((run & 0x40) !== 0) {
        values.push(view.getInt16(at));
        at += 2;
      } else {
        values.push(view.getInt8(at));
        at += 1;
      }
    }
  }
  return [values, at];
}

/** Move the points of one change. A point that it does not name goes along with those before and after it on its line. */
function add(all, moved, across, up, part, points, ends) {
  if (moved === undefined) {
    all.forEach((shift, index) => {
      shift.x += across[index] * part;
      shift.y += up[index] * part;
    });
    return;
  }
  const named = new Map(moved.map((point, index) => [point, { x: across[index], y: up[index] }]));
  const isLetter = ends.some((end, index) => end !== index);
  ends.forEach((end, index) => {
    const first = index === 0 ? 0 : ends[index - 1] + 1;
    const fixed = moved.filter((point) => point >= first && point <= end).sort((one, other) => one - other);
    if (!isLetter || fixed.length === 0) {
      return;
    }
    for (let point = first; point <= end; point++) {
      if (!named.has(point)) {
        const before = fixed.findLast((other) => other < point) ?? fixed.at(-1);
        const after = fixed.find((other) => other > point) ?? fixed[0];
        const along = (side) => between(points[point][side], points[before][side], points[after][side], named.get(before)[side], named.get(after)[side]);
        all[point].x += along('x') * part;
        all[point].y += along('y') * part;
      }
    }
  });
  for (const [point, { x, y }] of named) {
    if (all[point] !== undefined) {
      all[point].x += x * part;
      all[point].y += y * part;
    }
  }
}

/** How far a point moves that lies between two others, or beside them. */
function between(at, one, other, moveOfOne, moveOfOther) {
  if (one === other) {
    return moveOfOne === moveOfOther ? moveOfOne : 0;
  }
  const [low, high, moveOfLow, moveOfHigh] = one < other ? [one, other, moveOfOne, moveOfOther] : [other, one, moveOfOther, moveOfOne];
  if (at <= low) {
    return moveOfLow;
  }
  return at >= high ? moveOfHigh : moveOfLow + ((at - low) / (high - low)) * (moveOfHigh - moveOfLow);
}
