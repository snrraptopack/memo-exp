/**
 * CSS colours as numbers: `#ef476f`, `rgb(239 71 111 / 50%)`, `hsl(347, 84%, 61%)` and the names.
 *
 * Lynx reads the colours in an app's CSS itself, and tells nobody what they are. What mixes two of them has to know: a
 * canvas, with what is under what it draws, and a gradient with its middle set apart (`gradients.ts`).
 */

/** Red, green and blue from 0 to 255, and how much covers what is under it, from 0 to 1. */
export type Rgba = readonly [number, number, number, number];

const NAMES = 'aliceblue f0f8ff antiquewhite faebd7 aqua 0ff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000 '
  + 'blanchedalmond ffebcd blue 00f blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e '
  + 'coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 0ff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b '
  + 'darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 '
  + 'darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f '
  + 'darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff '
  + 'firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia f0f gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 '
  + 'gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 '
  + 'khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 '
  + 'lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a '
  + 'lightseagreen 20b2aa lightskyblue 87cefa lightslategray 789 lightslategrey 789 lightsteelblue b0c4de lightyellow ffffe0 lime 0f0 '
  + 'limegreen 32cd32 linen faf0e6 magenta f0f maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 '
  + 'mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 '
  + 'midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 '
  + 'olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee '
  + 'palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 '
  + 'rebeccapurple 639 red f00 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 '
  + 'seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa '
  + 'springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 '
  + 'white fff whitesmoke f5f5f5 yellow ff0 yellowgreen 9acd32 transparent 0000';

/** What each text was read as. An app draws with a few colours, thousands of times. */
const known = new Map<string, Rgba | undefined>();
const MOST_KNOWN = 500;

/** The names with their colours, once one is asked for. */
let names: ReadonlyMap<string, string> | undefined;

/** The colour `text` names, or undefined when it is none. */
export function colorFrom(text: string): Rgba | undefined {
  const before = known.get(text);
  if (before !== undefined) {
    return before;
  }
  if (!known.has(text)) {
    if (known.size >= MOST_KNOWN) {
      known.clear();
    }
    known.set(text, read(text.trim().toLowerCase()));
  }
  return known.get(text);
}

function read(text: string): Rgba | undefined {
  if (text.startsWith('#')) {
    return fromHex(text.slice(1));
  }
  const [, model, inside] = /^(rgb|hsl)a?\(([^)]*)\)$/.exec(text) ?? [];
  if (model !== undefined) {
    const parts = inside!.split(/[\s,/]+/).filter((part) => part !== '');
    const [first, second, third, alpha = '1'] = parts;
    if (third === undefined || parts.some((part) => Number.isNaN(Number.parseFloat(part)))) {
      return undefined;
    }
    const cover = within(share(alpha, 1), 1);
    return model === 'rgb'
      ? [byte(share(first!, 255)), byte(share(second!, 255)), byte(share(third, 255)), cover]
      : [...fromHsl(degrees(first!), within(Number.parseFloat(second!) / 100, 1), within(Number.parseFloat(third) / 100, 1)), cover];
  }

  if (names === undefined) {
    const words = NAMES.split(' ');
    names = new Map(words.flatMap((word, index) => (index % 2 === 0 ? [[word, words[index + 1]!] as const] : [])));
  }
  const hex = names.get(text);
  return hex === undefined ? undefined : fromHex(hex);
}

function fromHex(digits: string): Rgba | undefined {
  if (!/^(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.test(digits)) {
    return undefined;
  }
  const long = digits.length < 6 ? digits.replace(/./g, '$&$&') : digits;
  const at = (place: number) => Number.parseInt(long.slice(place, place + 2), 16);
  return [at(0), at(2), at(4), long.length === 8 ? at(6) / 255 : 1];
}

/** A number, or a part of `whole` when it is a percentage. */
function share(text: string, whole: number): number {
  const value = Number.parseFloat(text);
  return text.endsWith('%') ? (value / 100) * whole : value;
}

function degrees(text: string): number {
  const value = Number.parseFloat(text);
  if (text.endsWith('turn')) {
    return value * 360;
  }
  return text.endsWith('rad') ? (value * 180) / Math.PI : value;
}

function fromHsl(hue: number, saturation: number, lightness: number): [number, number, number] {
  const channel = (offset: number) => {
    const place = (((offset + hue / 30) % 12) + 12) % 12;
    const reach = saturation * Math.min(lightness, 1 - lightness);
    return byte((lightness - reach * Math.max(-1, Math.min(place - 3, 9 - place, 1))) * 255);
  };
  return [channel(0), channel(8), channel(4)];
}

function within(value: number, most: number): number {
  return Math.min(Math.max(value, 0), most);
}

function byte(value: number): number {
  return Math.round(within(value, 255));
}

// A colour between two others may be no whole number, which a colour cannot be written with.
const twoDigits = (value: number) => Math.round(value).toString(16).padStart(2, '0');

/** `#rrggbb`. */
export function hexOf([red, green, blue]: Rgba): string {
  return `#${twoDigits(red)}${twoDigits(green)}${twoDigits(blue)}`;
}

/** `#rrggbbaa`, which has all of it. */
export function hexWithAlpha(color: Rgba, alpha = 1): string {
  return hexOf(color) + twoDigits(Math.round(color[3] * alpha * 255));
}

/** What lies between two colours, `part` of the way to the second, as a browser has it: a clear one brings no colour with it. */
export function mixed(one: Rgba, other: Rgba, part: number): Rgba {
  const alpha = one[3] + (other[3] - one[3]) * part;
  const channel = (at: 0 | 1 | 2) => (alpha === 0 ? 0 : (one[at] * one[3] * (1 - part) + other[at] * other[3] * part) / alpha);
  return [channel(0), channel(1), channel(2), alpha];
}

/** A colour as a browser's context gives it back: `#ef476f`, or `rgba(239, 71, 111, 0.5)`. */
export function colorText(color: Rgba): string {
  const [red, green, blue, alpha] = color;
  return alpha === 1 ? hexOf(color) : `rgba(${red}, ${green}, ${blue}, ${Math.round(alpha * 1000) / 1000})`;
}
