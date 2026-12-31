/**
 * `<image>` in an `<svg>`, on the desktop: a photo in a round frame, a map under some lines.
 *
 *     <image href="/map.png" x="10" y="10" width="80" height="60" preserveAspectRatio="xMidYMid slice" />
 *
 * Lynx's desktop makes one of another size than its file larger or smaller twice, and its `x` and `y` count for nothing. So each
 * gets the size of its file, which the host tells (`../canvas/pictures.ts`), and a transform that puts it where it belongs.
 * A drawing is shown without a picture that is still loaded, and drawn again once it is here.
 *
 * Only a desktop's page has this file, and only of an app with such a picture (`src/build/native-build.ts`).
 *
 * https://www.w3.org/TR/SVG2/embedded.html#ImageElement
 */
import { isPhone } from '../../lynx/platform';
import { wholeAddress } from '../../lynx/tree/default-actions';
import type { Bitmap } from '../canvas/paint';
import { pictureAt, type PictureFile } from '../canvas/pictures';
import { short } from '../canvas/path';
import { clippedBy } from './limits';
import { drawingSize } from './placing';
import { rewriteDrawingsBy } from './redraw';
import { attributesIn, plainWords, writtenAttributes } from './written-tags';

const IMAGE = /<image\b((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(?:\/>|>[^]*?<\/image>)/g;

/** What says which picture it is and where, and is said by the transform now. */
const OF_PICTURES = /^(?:(?:xlink:)?href|x|y|width|height|preserveAspectRatio)$/;

/** Where each word of a `preserveAspectRatio` puts a picture in the room that is left. */
const PARTS: Readonly<Record<string, number>> = { Min: 0, Mid: 0.5, Max: 1 };

let lastName = 0;

/** The files of each drawing. One that failed is not asked for again each time that something in the drawing changes. */
const files = new WeakMap<object, Map<string, PictureFile>>();

function fileFor(drawing: object, address: string): PictureFile {
  let own = files.get(drawing);
  if (own === undefined) {
    own = new Map();
    files.set(drawing, own);
  }
  let file = own.get(address);
  if (file === undefined) {
    file = pictureAt(address);
    own.set(address, file);
  }
  return file;
}

/** One picture where its attributes say. `svg` is it in its own size. */
function placedPicture(attributes: ReadonlyMap<string, string>, { svg, width, height }: Bitmap, whole: readonly [number, number]): string {
  const at = (name: string, room: number) => {
    const value = attributes.get(name);
    const number = Number.parseFloat(value ?? '');
    return Number.isNaN(number) ? undefined : value!.trim().endsWith('%') ? number * room / 100 : number;
  };
  const [x, y] = [at('x', whole[0]) ?? 0, at('y', whole[1]) ?? 0];
  const [wide, tall] = [at('width', whole[0]), at('height', whole[1])];
  // A side that is not said is as long as the other one makes it.
  const across = wide ?? (tall === undefined ? width : tall * width / height);
  const down = tall ?? across * height / width;
  if (!(across > 0 && down > 0)) {
    return '';
  }

  const [, alignX = 'Mid', alignY = 'Mid', how] = /^\s*(?:x(Min|Mid|Max)Y(Min|Mid|Max))?\s*(meet|slice)?/.exec(attributes.get('preserveAspectRatio') ?? '') ?? [];
  let [scaleX, scaleY] = [across / width, down / height];
  if (!/^\s*none\b/.test(attributes.get('preserveAspectRatio') ?? '')) {
    scaleX = scaleY = how === 'slice' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
  }
  const left = x + (across - width * scaleX) * PARTS[alignX]!;
  const top = y + (down - height * scaleY) * PARTS[alignY]!;
  const scale = (value: number) => Math.round(value * 1e6) / 1e6;
  const picture = `<g transform="matrix(${scale(scaleX)} 0 0 ${scale(scaleY)} ${short(left)} ${short(top)})">${svg}</g>`;
  if (how !== 'slice') {
    return picture;
  }
  const name = `aw-picture-${++lastName}`;
  return `<clipPath id="${name}"><path d="M${x} ${y}h${across}v${down}h${-across}Z"/></clipPath>${clippedBy(`url(#${name})`, picture)}`;
}

rewriteDrawingsBy('pictures in drawings', (text, drawing, after) => {
  if (!text.includes('<image') || isPhone()) {
    return text;
  }
  lastName = 0;
  const size = drawingSize(drawing);
  return text.replace(IMAGE, (_whole, said: string) => {
    const attributes = attributesIn(said);
    const address = attributes.get('href') ?? attributes.get('xlink:href') ?? '';
    if (address === '') {
      return '';
    }
    const file = fileFor(drawing, wholeAddress(plainWords(address)));
    if (!file.isReady) {
      after(file.done);
    }
    const { bitmap } = file;
    if (bitmap === undefined) {
      return '';
    }
    const picture = placedPicture(attributes, bitmap, size);
    const others = new Map([...attributes].filter(([name]) => !OF_PICTURES.test(name)));
    return picture === '' || others.size === 0 ? picture : `<g${writtenAttributes(others)}>${picture}</g>`;
  });
});
