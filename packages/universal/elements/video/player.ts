/**
 * What an app drives a `<video>` and an `<audio>` with: the part of the web's `HTMLMediaElement` that a native page has.
 * A `ref` gives it, and so does an event's `currentTarget`.
 */
export interface Player {
  readonly paused: boolean;
  readonly ended: boolean;
  /** How long it is, in seconds. Not a number until that is known, as on the web. */
  readonly duration: number;
  /** Where it is, in seconds. Setting it goes there. */
  currentTime: number;
  /** How fast it plays: 2 is twice as fast. */
  playbackRate: number;
  /** Play, from where it stands. */
  play(): void;
  pause(): void;
  /** Its `src` is another, or that of a `<source>` in it. */
  sourceChanged(): void;
  /** Its `loop` or its `muted` was set, or taken away. */
  set(name: 'loop' | 'muted', is: boolean): void;
  /** Its element has left the page. */
  leavePage?(): void;
}
