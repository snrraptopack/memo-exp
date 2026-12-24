/**
 * A `<Video>`'s player, with the part of the web's `HTMLVideoElement` an app drives one with: `play()`,
 * `pause()`, `paused`, `currentTime` and `duration`. A `ref` gives it, and so does an event's
 * `currentTarget`.
 *
 * Lynx's `<video>` answers its methods later and tells how it goes in events, so this keeps what the last
 * ones said.
 *
 * https://lynxjs.org/api/elements/built-in/video
 */
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { listen } from '../../lynx/tree/listeners';

export class Playback {
  paused = true;
  ended = false;
  /** How long it is, in seconds. Not a number until its first picture is there, as on the web. */
  duration = Number.NaN;
  private time = 0;

  constructor(element: ElementRef, private readonly call: (method: string, parameters?: Record<string, unknown>) => void) {
    const on = (event: string, heard: (detail: { readonly current?: number; readonly duration?: number }) => void) => {
      listen(element, event, (lynxEvent: ElementEvent) => heard((lynxEvent.detail ?? {}) as never), {});
    };
    on('firstframe', ({ duration }) => this.lasts(duration));
    on('playing', () => {
      this.paused = false;
      this.ended = false;
    });
    on('paused', () => {
      this.paused = true;
    });
    on('ended', () => {
      this.paused = true;
      this.ended = true;
    });
    on('timeupdate', ({ current, duration }) => {
      this.time = current ?? this.time;
      this.lasts(duration);
    });
  }

  get currentTime(): number {
    return this.time;
  }

  set currentTime(seconds: number) {
    this.time = seconds;
    this.call('seek', { position: seconds });
  }

  private lasts(duration: number | undefined): void {
    if (duration !== undefined && duration > 0) {
      this.duration = duration;
    }
  }
}
