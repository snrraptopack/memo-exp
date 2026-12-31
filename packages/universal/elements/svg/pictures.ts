/**
 * `<image>` in an `<svg>`, on the desktop: a photo in a round frame, a map under some lines.
 *
 *     <image href="/map.png" x="10" y="10" width="80" height="60" preserveAspectRatio="xMidYMid slice" />
 *
 * Lynx's desktop makes one of another size than its file larger or smaller twice, and its `x` and `y` count for nothing. So each
 * gets the size of its file, which the host tells (`../canvas/pictures.ts`), and a transform that puts it where it belongs.
 * A drawing is shown without a picture that is still loaded, and drawn again once it is here.
 *
 * Only a desktop's page has this file, and only of an app with such a picture (`src/build/native-build.ts`). A phone's has
 * `phone-pictures.ts`.
 */
import { isPhone } from '../../lynx/platform';
import { wholeAddress } from '../../lynx/tree/default-actions';
import { pictureAt, type PictureFile } from '../canvas/pictures';
import { placedPicture, withPictures } from './placed-picture';
import { sizeInText } from './placing';
import { rewriteDrawingsBy } from './redraw';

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

rewriteDrawingsBy('pictures in drawings', (text, drawing, after) => {
  if (!text.includes('<image') || isPhone()) {
    return text;
  }
  const size = sizeInText(text, drawing);
  return withPictures(text, (address, attributes, name) => {
    const file = fileFor(drawing, wholeAddress(address));
    if (!file.isReady) {
      after(file.done);
    }
    return file.bitmap === undefined ? '' : placedPicture(attributes, file.bitmap, size, name);
  });
});
