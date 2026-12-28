/**
 * The gradients that only the page can write: with stops in pixels in a box whose size the layout decides, with a variable
 * for the place of a stop, and all that an element's own `style` has. How one is written is in `src/shared/gradients.ts`,
 * and what the app's CSS leaves to the page in `src/css/css-gradients.ts`.
 *
 * It is done with the other styles that depend on where an element is (`live-styles.ts`), and again each time Lynx lays the
 * box out with another size, before that is drawn. The build puts this file into the pages of apps that have any.
 */
import { declarationsOf, drawnLayers, isDrawn, layerOf, picturesOf, saysJoins, type Layer, type Size } from '../../src/shared/gradients';
import { clipWithJoins } from '../../src/shared/mask-joins';
import { withSumsWorkedOut } from '../../src/shared/sums';
import { commaParts, partsBy } from '../../src/shared/value-parts';
import type { MeasuredImages } from '../../src/css/css-gradients';
import { attachedPage, onPage } from '../tree/attached-page';
import { callMethod } from '../tree/call-method';
import { hearSize } from '../layout/measured';
import { setPagePictures } from '../layout/safe-area';
import { pageChanged } from '../tree/flush';
import type { NativeNode } from '../tree/native-tree';
import { windowSize } from '../window/device';
import type { LiveStyle } from './live-hook';
import { drawGradientsBy } from './live-styles';
import { hintsAt, imagesFor, valueAt, type PlacedNode } from './style-notes';

const PAGE: PlacedNode = { allClasses: '', shownClasses: '', parentNode: null };
const OF_PICTURES = /^\s*(?:-webkit-)?((?:background|mask)(?:-image|-color|-size|-position|-repeat)?)\s*:(.*)$/s;

/** `text` with what its variables and sums come to at `node`, and the window's units in pixels. */
function plain(text: string, node: PlacedNode): string | undefined {
  const known = valueAt(text, node);
  if (known === undefined) {
    return undefined;
  }
  const { width, height } = windowSize();
  return withSumsWorkedOut(known.replace(/(?<![\w.#-])([\d.]+)[dsl]?v([wh])\b/g, (_, size: string, side: string) => `${(Number(size) * (side === 'w' ? width : height)) / 100}px`));
}

/** The pictures of a background as Lynx draws them in a box, and none for those it cannot. */
function drawnIn(layers: readonly Layer[], box: Size | undefined): Layer[] {
  // One alone that Lynx does not know takes all the others with it.
  return layers.flatMap((layer) => drawnLayers(layer, box, true)).map((layer) => (isDrawn(layer.image) ? layer : { ...layer, image: 'none' }));
}

/** Whether some picture is another for each size of the box. */
function asksForSize(layers: readonly Layer[]): boolean {
  return layers.some((layer) => drawnLayers(layer).some(({ image }) => !isDrawn(image)));
}

/** The variables that a rule takes its pictures from. */
function variablesOf({ name, images, sizes, places, isMask }: MeasuredImages, node: PlacedNode, own: ReadonlyMap<string, string>, tile: string | undefined, box: Size | undefined): { readonly text: string; readonly asks: boolean } {
  const said = plain(images, node);
  const elsewhere = isMask === true ? own.get('mask-size') : own.get('background-size') ?? tile;
  const size = commaParts(plain(elsewhere ?? sizes, node) ?? 'auto');
  const place = commaParts(plain(places, node) ?? '0% 0%');
  let color: string | undefined;
  const layers = commaParts(said ?? 'none').map((text, index): Layer => {
    // A variable may bring more than its picture: `--dots: radial-gradient(…) 0 0 / 20px 20px`.
    const read = layerOf(text) ?? { image: 'none', size: 'auto', position: '0% 0%', repeat: 'repeat', color: undefined };
    color = read.color ?? color;
    const [sized, placed] = [size[index % size.length]!, place[index % place.length]!];
    return { ...read, size: sized === 'auto' ? read.size : sized, position: placed === '0% 0%' ? read.position : placed };
  });
  const drawn = drawnIn(layers, box);
  const list = (part: keyof Layer) => drawn.map((layer) => layer[part]).join(', ');
  return {
    text: `${name}: ${list('image')}; ${name}-size: ${list('size')}; ${name}-at: ${list('position')}; ${name}-color: ${color ?? 'transparent'}; `,
    asks: asksForSize(layers),
  };
}

/** What an element's own `style` says of its background and of its mask. */
function ownPictures(style: string): Map<string, string> {
  return new Map(partsBy(/;/, style).flatMap((text) => {
    const [, name, value] = OF_PICTURES.exec(text) ?? [];
    return name === undefined ? [] : [[name, value!.replace(/!important\s*$/, '').trim()] as const];
  }));
}

/** An element's own `style`, with the gradients in it as Lynx draws them. */
function writtenOwn(style: string, said: ReadonlyMap<string, string>, node: PlacedNode, box: Size | undefined): { readonly style: string; readonly asks: boolean } {
  let written = style;
  let asks = false;
  for (const painted of ['background', 'mask'] as const) {
    const pairs = [...said].filter(([name]) => name.startsWith(painted)).map(([name, value]) => [name, plain(value, node) ?? 'none'] as const);
    const pictures = pairs.some(([, value]) => value.includes('gradient(')) ? picturesOf(painted, pairs) : undefined;
    if (pictures === undefined || (pictures.layers.every(({ image }) => isDrawn(image)) && !pairs.some(([name, value]) => saysJoins(name, value)))) {
      continue;
    }
    const others = partsBy(/;/, written).filter((text) => OF_PICTURES.exec(text)?.[1]!.startsWith(painted) !== true);
    const own = declarationsOf(pictures, drawnIn(pictures.layers, box), painted).map(([name, value]) => `${name}: ${value}`);
    written = [...others, ...own].join('; ');
    asks ||= asksForSize(pictures.layers);
  }
  return { style: joinedForAndroid(written), asks };
}

/** `style` with its `mask-composite` said for Android too (`src/shared/mask-joins.ts`). */
function joinedForAndroid(style: string): string {
  const said = (property: string) => new RegExp(`.*(?:^|;)\\s*${property}\\s*:([^;]*)`, 's').exec(style)?.[1];
  const composite = said('mask-composite');
  const joined = composite === undefined ? undefined : clipWithJoins(said('mask-clip'), composite);
  return joined === undefined ? style : `${style}; mask-clip: ${joined}`;
}

/** Whether an element's own `style` may have one that Lynx does not draw. `writtenOwn` leaves those that it does. */
function hasOwn(style: string): boolean {
  return /background|mask/.test(style) && /gradient\(|(?:background|mask)(?:-image)?\s*:[^;]*var\(/.test(style);
}

/** Have `live` know how large its box is, or no more. */
function keepSize(node: NativeNode, live: LiveStyle, asks: boolean): void {
  if (!asks) {
    live.box?.stop();
    live.box = undefined;
    return;
  }
  if (live.box !== undefined) {
    return;
  }
  const heard = ({ width, height }: { readonly width?: unknown; readonly height?: unknown }) => {
    const { box } = live;
    if (box !== undefined && typeof width === 'number' && typeof height === 'number' && width * height > 0 && (width !== box.size?.[0] || height !== box.size[1])) {
      box.size = [width, height];
      node.showStyle();
    }
  };
  live.box = { size: undefined, stop: hearSize(node, heard) };
  // One that was laid out before has a size already, and may not get another.
  callMethod(node, 'boundingClientRect', {}, (size) => {
    if (live.box?.size === undefined) {
      heard(size);
    }
  });
}

drawGradientsBy({
  isIn: (node, style) => imagesFor(node.shownClasses) !== undefined || hasOwn(style),
  write(node, style, live) {
    const said = ownPictures(style);
    const images = imagesFor(node.shownClasses) ?? [];
    const { tile } = images.length === 0 ? {} as { readonly tile?: string } : hintsAt(node);
    const box = live?.box?.size;
    const given = images.map((one) => variablesOf(one, node, said, tile, box));
    const own = hasOwn(style) ? writtenOwn(style, said, node, box) : { style, asks: false };
    if (live !== undefined) {
      keepSize(node, live, own.asks || given.some(({ asks }) => asks));
    }
    return { before: given.map(({ text }) => text).join(''), style: own.style };
  },
  onPage: writePage,
});

let heardPage: NativeNode | undefined;

/** Write the pictures of the page itself, which is as large as the window. */
function writePage(): void {
  const page = attachedPage();
  const images = imagesFor('') ?? [];
  if (page?.element !== undefined && images.length > 0) {
    if (heardPage !== page) {
      heardPage = page;
      // A phone says how large it is with its first layout.
      hearSize(page, writePage);
    }
    const { width, height } = windowSize();
    setPagePictures(page.element, images.map((one) => variablesOf(one, PAGE, new Map(), undefined, [width, height]).text).join(''));
    pageChanged();
  }
}

onPage(writePage);
