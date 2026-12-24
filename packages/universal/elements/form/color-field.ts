/**
 * `<input type="color">` on a native page. A browser shows the color in a small box and opens a picker of its own.
 * Lynx has neither, so the box and the picker are made here: a sheet with the color, and a slider each for its hue,
 * its strength and its lightness. `html.css` draws them.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { flushPage } from '../../lynx/tree/flush';
import { openLayer } from '../dialog/layer';
import { Range, valueInRange, type RangeLimits } from './range';

/** A color as the sliders have it: the hue in degrees, the others in percent. */
export interface HueColor {
  readonly hue: number;
  readonly strength: number;
  readonly lightness: number;
}

/** What a browser starts with, and what it makes of a value that is no color. */
const BLACK = '#000000';

/** `value` as the web has a color field's: `#` and six small letters or digits. */
export function colorValue(value: string | null): string {
  return value !== null && /^#[\da-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : BLACK;
}

/** `#b85d43` as hue, strength and lightness (HSL). */
export function toHueColor(hex: string): HueColor {
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const most = Math.max(red, green, blue);
  const least = Math.min(red, green, blue);
  const spread = most - least;
  const lightness = (most + least) / 2;
  if (spread === 0) {
    return { hue: 0, strength: 0, lightness: lightness * 100 };
  }
  const sixth = most === red
    ? ((green - blue) / spread + 6) % 6
    : most === green ? (blue - red) / spread + 2 : (red - green) / spread + 4;
  return { hue: sixth * 60, strength: (spread / (1 - Math.abs(2 * lightness - 1))) * 100, lightness: lightness * 100 };
}

/** The other way around. */
export function toHex({ hue, strength, lightness }: HueColor): string {
  const light = lightness / 100;
  const reach = (strength / 100) * Math.min(light, 1 - light);
  const part = (at: number) => {
    const step = (at + hue / 30) % 12;
    const share = light - reach * Math.max(-1, Math.min(step - 3, 9 - step, 1));
    return Math.round(share * 255).toString(16).padStart(2, '0');
  };
  return `#${part(0)}${part(8)}${part(4)}`;
}

/** The box that shows the color, within the field's own element. */
export function addColorMark(element: ElementRef, pageId: number): ElementRef {
  const mark = __CreateView(pageId);
  __SetClasses(mark, 'aw-color-mark');
  __AppendElement(element, mark);
  return mark;
}

/** The sliders, from the top down: what each changes, its name for a screen reader, and how far it goes. */
const SLIDERS = [
  { part: 'hue', name: 'Hue', limits: { min: '0', max: '360', step: '1' } },
  { part: 'strength', name: 'Saturation', limits: { min: '0', max: '100', step: '1' } },
  { part: 'lightness', name: 'Lightness', limits: { min: '0', max: '100', step: '1' } },
] as const satisfies readonly { readonly part: keyof HueColor; readonly name: string; readonly limits: RangeLimits }[];

/** Open the picker at `hex`. `changed` gets each color on the way, and `closed` runs once the person is done. */
export function openColorSheet(
  { page, pageId, hex, changed, closed }: {
    readonly page: ElementRef;
    readonly pageId: number;
    readonly hex: string;
    readonly changed: (hex: string) => void;
    readonly closed: () => void;
  },
): void {
  let color = toHueColor(hex);
  const sheet = __CreateView(pageId);
  __SetClasses(sheet, 'aw-sheet aw-color-sheet');
  const sample = __CreateView(pageId);
  __SetClasses(sample, 'aw-color-sample');
  __AppendElement(sheet, sample);

  const ranges = SLIDERS.map(({ part, name, limits }) => {
    const element = __CreateView(pageId);
    __SetClasses(element, `aw-range aw-color-range aw-color-${part}`);
    __SetAttribute(element, 'accessibility-element', true);
    __SetAttribute(element, 'accessibility-label', name);
    __AppendElement(sheet, element);
    return new Range(element, pageId, (share) => {
      color = { ...color, [part]: valueInRange(share * Number(limits.max), limits) };
      show();
      changed(toHex(color));
    }, () => {});
  });

  function show(): void {
    __SetInlineStyles(sample, `background-color: ${toHex(color)};`);
    SLIDERS.forEach(({ part, limits }, index) => ranges[index]!.show(Math.round(color[part]), limits));
  }
  show();
  openLayer({ page, pageId, classes: 'aw-sheet-layer', content: sheet, closed });
  flushPage();
}
