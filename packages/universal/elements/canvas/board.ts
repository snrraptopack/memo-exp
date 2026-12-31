/**
 * What a canvas's paints go to: a phone's own canvas (`phone-board.ts`), or the drawing that the desktop shows
 * (`desktop-board.ts`).
 */
import type { TextSize } from './context';
import type { Bitmap, Font, Paint } from './paint';
import type { Source } from './pictures';

/** Where a canvas's picture is on the platform's side. */
export interface Place {
  /** What the platform knows it by. */
  readonly name: string;
  /** A picture that the platform keeps by this name now, for as long as someone here has what this gives. */
  stored(name: string, width: number, height: number): Bitmap;
}

/** What is on a canvas, to be painted on and read apart from it. */
export type Apart = Pick<Board, 'paint' | 'read' | 'address'>;

export interface Board {
  /** For a context that draws on the platform's side by itself (`elements/webgl/`). None where the picture is the page's own. */
  readonly place?: Place;
  /** The canvas was given a size, which empties it. */
  startAgain(width: number, height: number): void;
  paint(paint: Paint): void;
  /** Put what is new on the screen, as the page is about to be flushed. */
  show(): void;
  /** The pixels in a part, four bytes each. */
  read(x: number, y: number, width: number, height: number): Uint8ClampedArray;
  /** How large some words are. */
  measure(text: string, font: Font): TextSize;
  /** All of it as a file: `toDataURL()`. */
  address(type: string, quality: number): string;
  /** The same of a picture that this gave, for `toBlob()`, where something faster than the page can make it in a moment. */
  file?(source: Source, type: string, quality: number): Promise<string>;
  /** What is on it now, as a picture that does not change with it. */
  picture(): Source;
  /** The same to go on painting on, where paints may wait for something: words for their letters. */
  apart?(): Apart;
  /** Nothing more is painted with such a picture. */
  letGo(source: Source): void;
}
