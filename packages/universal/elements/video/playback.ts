/**
 * The player of Lynx's `<video>`, which is behind HTML's, and behind an `<audio>` too once that is played (`sound.ts`).
 *
 * Lynx's `<video>` answers its methods later and tells how it goes in events, so this keeps what the last
 * ones said.
 *
 * https://lynxjs.org/api/elements/built-in/video
 */
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { pageChanged } from '../../lynx/tree/flush';
import { listen } from '../../lynx/tree/listeners';
import type { Player } from './player';

export class Playback implements Player {
  paused = true;
  ended = false;
  duration = Number.NaN;
  private time = 0;
  private speed = 1;
  /** Where the film it was given is. */
  private shown = '';

  /** `address` gives where the film is, and `call` calls one of the element's own methods. */
  constructor(
    private readonly element: ElementRef,
    private readonly address: () => string,
    private readonly call: (method: string, parameters?: Record<string, unknown>) => void,
  ) {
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

  play(): void {
    this.call('play');
  }

  pause(): void {
    this.call('pause');
  }

  get currentTime(): number {
    return this.time;
  }

  set currentTime(seconds: number) {
    this.time = seconds;
    this.call('seek', { position: seconds });
  }

  get playbackRate(): number {
    return this.speed;
  }

  set playbackRate(speed: number) {
    this.speed = speed;
    __SetAttribute(this.element, 'speed', speed);
    pageChanged();
  }

  sourceChanged(): void {
    const address = this.address();
    if (address !== this.shown) {
      this.shown = address;
      this.time = 0;
      this.duration = Number.NaN;
      __SetAttribute(this.element, 'src', address);
      pageChanged();
    }
  }

  set(name: 'loop' | 'muted', is: boolean): void {
    __SetAttribute(this.element, name, is);
    pageChanged();
  }

  private lasts(duration: number | undefined): void {
    if (duration !== undefined && duration > 0) {
      this.duration = duration;
    }
  }
}
