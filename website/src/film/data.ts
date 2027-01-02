/**
 * What a film is drawn from. `film-data.json` is written by `website/film/build.ts` from a recording
 * of the real app: every key pressed in the editor and every page the browsers showed, on one clock.
 */

export type BrowserId = 'A' | 'B';
export type WindowId = 'ed' | BrowserId;

/** Each entry of a track holds from its time `t`, in seconds, until the next one. */
interface Timed {
  t: number;
}

export interface EditorState extends Timed {
  /** The open file. */
  f: string;
  /** Its lines, as places in `FilmData.lines`. */
  l: number[];
  /** The caret: line and column. */
  c: [number, number];
  /** How many lines are scrolled away. */
  y: number;
  /** The file has changes that are not saved. */
  d?: number;
  /** What is selected: from and to. */
  s?: [[number, number], [number, number]];
  /** The suggestions: how many letters are typed, and the list with the kind of each. */
  p?: [number, [string, string][]];
}

export interface BrowserState extends Timed {
  /** The page on show, as a place in `FilmData.pages`, or -1 for none. */
  h: number;
  /** The text field has the focus. */
  f?: number;
  /** What the devtools over the page show, as a place in `FilmData.tools`, and what is written in their box. */
  d?: number;
  n?: string;
  /** When the newest item of the page's list came in. Worked out as the film starts. */
  born?: number | null;
}

interface MouseState extends Timed {
  x: number;
  y: number;
  /** The button is down. */
  p?: number;
}

export interface View {
  /** The window looked at, and how far beside its middle. */
  win: string;
  u?: number;
  v?: number;
  w: number;
  h: number;
  yaw: number;
  pitch: number;
}

export interface Shot {
  a: number;
  b: number;
  to: View & { p?: Partial<View> };
  ease: 'move' | 'drift';
}

export interface Chapter extends Timed {
  name: string;
  color: string;
}

export interface FilmData {
  length: number;
  /** The editor's colors, used by the classes `k0`, `k1`, … in `lines`. */
  colors: string[];
  lines: string[];
  /** The app's pages and their styles. */
  pages: string[];
  css: string;
  /** What the devtools showed, and their styles. */
  tools: string[];
  toolsCss: string;
  editor: EditorState[];
  /** The explorer: 0 before `todos.ts`, 1 while its name is typed, 2 after. */
  tree: (Timed & { n: number; v?: string })[];
  notes: (Timed & { text: string })[];
  /** The terminal's lines. One with `c` is the first of a new terminal. */
  term: (Timed & { s: string; c?: number })[];
  /** Whether the terminal fills the editor. */
  panel: (Timed & { big: number })[];
  camera: Shot[];
  chapters: Chapter[];
  tabs: Record<BrowserId, BrowserState[]>;
  mouse: Record<BrowserId, MouseState[]>;
  chrome: Record<BrowserId, (Timed & { r: number })[]>;
  /** For the second film: the browser's first page, then the pages of each of the three items typed. */
  first: number;
  again: number[][];
}

/** The last entry of a track that has begun at this time, or -1. */
export function lastAt(track: readonly Timed[], t: number): number {
  let low = 0;
  let high = track.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (track[middle]!.t <= t) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}

export function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function prefersCalm(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

let loading: Promise<FilmData> | undefined;

/** Both films use the same data; it loads once, as the first of them comes near. */
export function loadFilmData(): Promise<FilmData> {
  loading ??= import('./film-data.json').then((module) => module.default as unknown as FilmData);
  return loading;
}
