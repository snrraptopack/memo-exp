/**
 * Where the attributes of an `<image>` put a picture in a drawing, for what writes one anew: on the desktop each
 * (`pictures.ts`), and on a phone one that is a drawing itself or fills its box (`phone-pictures.ts`).
 *
 * https://www.w3.org/TR/SVG2/embedded.html#ImageElement
 */
import { short } from '../canvas/path';
import { clippedBy } from './limits';
import { attributesIn, plainWords, writtenAttributes } from './written-tags';

const IMAGE = /<image\b((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(?:\/>|>[^]*?<\/image>)/g;

/** What says which picture it is and where, and is said by the picture's own text then. */
const OF_PICTURES = /^(?:(?:xlink:)?href|x|y|width|height|preserveAspectRatio)$/;

/** Where each word of a `preserveAspectRatio` puts a picture in the room that is left. */
const PARTS: Readonly<Record<string, number>> = { Min: 0, Mid: 0.5, Max: 1 };

/** A picture as shapes, and the size that these have. */
export interface PictureShapes {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
}

/** What is to be in the place of the `<image>` with this address. `name` is one that nothing else in the drawing has. */
type Place = (address: string, attributes: ReadonlyMap<string, string>, name: string) => string;

/** The text of a drawing with what `place` makes of each `<image>` in it. What else one says is on a group around that. */
export function withPictures(text: string, place: Place): string {
  let count = 0;
  return text.replace(IMAGE, (_whole, said: string) => {
    const attributes = attributesIn(said);
    const address = plainWords(attributes.get('href') ?? attributes.get('xlink:href') ?? '');
    const picture = address === '' ? '' : place(address, attributes, `aw-picture-${++count}`);
    const others = new Map([...attributes].filter(([name]) => !OF_PICTURES.test(name)));
    return picture === '' || others.size === 0 ? picture : `<g${writtenAttributes(others)}>${picture}</g>`;
  });
}

/** `x`, `y`, `width` and `height`, as far as they are said. */
export function boxOfPicture(attributes: ReadonlyMap<string, string>, whole: readonly [number, number]): readonly [x: number, y: number, width?: number, height?: number] {
  const at = (name: string, room: number) => {
    const value = attributes.get(name);
    const number = Number.parseFloat(value ?? '');
    return Number.isNaN(number) ? undefined : value!.trim().endsWith('%') ? number * room / 100 : number;
  };
  return [at('x', whole[0]) ?? 0, at('y', whole[1]) ?? 0, at('width', whole[0]), at('height', whole[1])];
}

/** Whether a picture fills its box, so that some of it is outside. */
export function fillsItsBox(attributes: ReadonlyMap<string, string>): boolean {
  return /^\s*(?:x\w+\s+)?slice\b/.test(attributes.get('preserveAspectRatio') ?? '');
}

/** What is `inside`, as far as a box. */
export function withinBox(name: string, [x, y, width, height]: readonly [number, number, number, number], inside: string): string {
  return `<clipPath id="${name}"><path d="M${x} ${y}h${width}v${height}h${-width}Z"/></clipPath>${clippedBy(`url(#${name})`, inside)}`;
}

/** One picture where its attributes say, in a drawing that is `whole` wide and high. */
export function placedPicture(attributes: ReadonlyMap<string, string>, { svg, width, height }: PictureShapes, whole: readonly [number, number], name: string): string {
  const [x, y, wide, tall] = boxOfPicture(attributes, whole);
  // A side that is not said is as long as the other one makes it.
  const across = wide ?? (tall === undefined ? width : tall * width / height);
  const down = tall ?? across * height / width;
  if (!(across > 0 && down > 0)) {
    return '';
  }

  const ratio = attributes.get('preserveAspectRatio') ?? '';
  const [, alignX = 'Mid', alignY = 'Mid'] = /^\s*x(Min|Mid|Max)Y(Min|Mid|Max)/.exec(ratio) ?? [];
  const isFilled = fillsItsBox(attributes);
  let [scaleX, scaleY] = [across / width, down / height];
  if (!/^\s*none\b/.test(ratio)) {
    scaleX = scaleY = isFilled ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
  }
  const left = x + (across - width * scaleX) * PARTS[alignX]!;
  const top = y + (down - height * scaleY) * PARTS[alignY]!;
  const scale = (value: number) => Math.round(value * 1e6) / 1e6;
  const picture = `<g transform="matrix(${scale(scaleX)} 0 0 ${scale(scaleY)} ${short(left)} ${short(top)})">${svg}</g>`;
  return isFilled ? withinBox(name, [x, y, across, down], picture) : picture;
}
