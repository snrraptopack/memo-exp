/**
 * What an app drives a `<Video>` and an `<audio>` with: the part of the web's `HTMLMediaElement` that a native page has.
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
  /** Its `src` is another. */
  sourceChanged?(): void;
  /** Its element has left the page. */
  leavePage?(): void;
}
