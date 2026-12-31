/**
 * `<image>` in an `<svg>`, on a phone.
 *
 * A phone's Lynx loads such a picture and puts it in its place, and three things are left for the page:
 *
 * - `/map.png` is on the app's server, which Lynx does not know of.
 * - A picture that fills its box (`slice`) is drawn whole, past the box too.
 * - One that is a drawing itself, `logo.svg`, is none that Lynx can load. Its shapes go into the drawing around it.
 *
 * Only a phone's page has this file, and only of an app with such a picture (`src/build/native-build.ts`). A desktop's has
 * `pictures.ts`.
 */
import { isPhone } from '../../lynx/platform';
import { mediaAddress } from '../../lynx/tree/media-address';
import { drawingAt, isDrawing, sizeOfDrawing } from '../image/vector';
import { boxOfPicture, fillsItsBox, placedPicture, withinBox, withPictures, type PictureShapes } from './placed-picture';
import { sizeInText } from './placing';
import { rewriteDrawingsBy, styledFile } from './redraw';
import { attributesIn, writtenAttributes } from './written-tags';

/** A drawing that is a picture in others: on its way, there, or not to be had. */
class DrawingFile {
  text: string | undefined;
  isReady = false;
  readonly done: Promise<void>;

  constructor(address: string) {
    this.done = drawingAt(address).then(
      (text) => { this.text = text; },
      (error: unknown) => { console.error(error); },
    ).then(() => { this.isReady = true; });
  }
}

/** By their addresses. */
const files = new Map<string, DrawingFile>();

function fileAt(address: string): DrawingFile {
  let file = files.get(address);
  if (file === undefined) {
    file = new DrawingFile(address);
    files.set(address, file);
  }
  return file;
}

/** What only the outermost `<svg>` says, and not a group in its place. */
const OF_ROOTS = /^(?:xmlns(?::.*)?|version|id|class|width|height|x|y|viewBox|preserveAspectRatio|data-.*|aria-.*|role)$/;

/** How shapes look that nothing says anything of. What is around a picture does not reach into it. */
const PLAIN: readonly (readonly [string, string])[] = [['fill', 'black'], ['stroke', 'none'], ['stroke-width', '1'], ['stroke-dasharray', 'none']];

/** The shapes in the text of a drawing. The names in it begin with `name`, so that none is one of the drawing around it. */
function shapesIn(text: string, name: string): PictureShapes | undefined {
  const size = sizeOfDrawing(text);
  const [, said = '', inside] = /<svg\b((?:[^>"']|"[^"]*"|'[^']*')*)>([^]*)<\/svg>/i.exec(styledFile(text)) ?? [];
  if (size === undefined || inside === undefined) {
    return undefined;
  }

  const attributes = attributesIn(said);
  const [left = 0, top = 0, width = size.width, height = size.height] = attributes.get('viewBox')?.trim().split(/[\s,]+/).map(Number) ?? [];
  const scale = Math.min(size.width / width, size.height / height);
  const at = [(size.width - width * scale) / 2 - left * scale, (size.height - height * scale) / 2 - top * scale];
  const look = new Map([...PLAIN, ...[...attributes].filter(([attribute]) => !OF_ROOTS.test(attribute))]);
  const isMoved = scale !== 1 || at[0] !== 0 || at[1] !== 0;
  if (isMoved) {
    look.set('transform', `matrix(${[scale, 0, 0, scale, ...at].map((value) => Math.round(value * 1e4) / 1e4).join(' ')})`);
  }
  const shapes = `<g${writtenAttributes(look)}>${inside}</g>`
    .replace(/<!--[^]*?-->|<metadata\b[^]*?<\/metadata>/g, '')
    .replace(/(\sid\s*=\s*["']|url\(\s*#|href\s*=\s*["']#)/g, `$1${name}-`)
    // There is no color around it either.
    .replace(/currentColor/gi, 'black');
  return { svg: shapes, ...size };
}

rewriteDrawingsBy('pictures in drawings, on a phone', (text, drawing, after) => {
  if (!text.includes('<image') || !isPhone()) {
    return text;
  }
  const size = sizeInText(text, drawing);
  return withPictures(text, (address, attributes, name) => {
    if (isDrawing(address)) {
      const file = fileAt(address);
      if (!file.isReady) {
        after(file.done);
      }
      const shapes = file.text === undefined ? undefined : shapesIn(file.text, name);
      return shapes === undefined ? '' : placedPicture(attributes, shapes, size, name);
    }

    const own = new Map([...attributes].filter(([attribute]) => /^(?:x|y|width|height|preserveAspectRatio)$/.test(attribute)));
    own.set('href', mediaAddress(address).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;'));
    const picture = `<image${writtenAttributes(own)}/>`;
    const [x, y, width, height] = boxOfPicture(attributes, size);
    return fillsItsBox(attributes) && width !== undefined && height !== undefined ? withinBox(name, [x, y, width, height], picture) : picture;
  });
});
