/**
 * The player of an HTML `<audio>` on a native page, which shows nothing itself.
 *
 * Lynx has no element for sound alone, but its `<video>` plays any: Android's ExoPlayer is behind it. Each of those
 * has a player of its own, and a chat may show fifty voice messages, so one is made only when it is first played. It
 * stands on the page, too small to see. The desktop's Lynx has no player, so there nothing is heard.
 *
 * Its state is what a `<video>` has (`playback.ts`), and its events are sent to the `<audio>`'s handlers.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { nativePage } from '../../lynx/tree/attached-page';
import { flushPage } from '../../lynx/tree/flush';
import { listen, silence } from '../../lynx/tree/listeners';
import { Playback } from './playback';
import type { Player } from './player';

const UNSEEN = 'position: fixed; left: 0px; top: 0px; width: 1px; height: 1px; opacity: 0;';

/** Lynx's events, each with the name the web has for it. */
const EVENTS = { playing: 'play', paused: 'pause', ended: 'ended', timeupdate: 'timeupdate', error: 'error' } as const;

export class Sound implements Player {
  /** Lynx's element and its player, once it has been played. */
  private film: { readonly element: ElementRef; readonly playback: Playback } | undefined;
  /** Where it was sent before there was a player. */
  private startsAt = 0;
  private speed = 1;
  private readonly states = new Map<'loop' | 'muted', boolean>();

  /** `address` gives where the sound is, and `send` an event to the handlers of the `<audio>`. */
  constructor(private readonly address: () => string, private readonly send: (event: string) => void) {}

  get paused(): boolean {
    return this.film?.playback.paused ?? true;
  }

  get ended(): boolean {
    return this.film?.playback.ended ?? false;
  }

  get duration(): number {
    return this.film?.playback.duration ?? Number.NaN;
  }

  get currentTime(): number {
    return this.film?.playback.currentTime ?? this.startsAt;
  }

  set currentTime(seconds: number) {
    if (this.film === undefined) {
      this.startsAt = seconds;
    } else {
      this.film.playback.currentTime = seconds;
    }
  }

  get playbackRate(): number {
    return this.speed;
  }

  set playbackRate(speed: number) {
    this.speed = speed;
    if (this.film !== undefined) {
      this.film.playback.playbackRate = speed;
    }
  }

  play(): void {
    if (this.film === undefined) {
      this.film = this.makeFilm();
      if (this.startsAt > 0) {
        this.film.playback.currentTime = this.startsAt;
      }
    }
    this.film.playback.play();
  }

  pause(): void {
    this.film?.playback.pause();
  }

  set(name: 'loop' | 'muted', is: boolean): void {
    this.states.set(name, is);
    this.film?.playback.set(name, is);
  }

  /** The player is made anew when it is played. */
  sourceChanged(): void {
    this.leavePage();
  }

  /** The sound leaves with its element. */
  leavePage(): void {
    if (this.film !== undefined) {
      const { element } = this.film;
      silence(element);
      __RemoveElement(nativePage().element, element);
      this.film = undefined;
      this.startsAt = 0;
    }
  }

  private makeFilm(): { readonly element: ElementRef; readonly playback: Playback } {
    const { element: page, pageId } = nativePage();
    const element = __CreateElement('video', pageId);
    __SetInlineStyles(element, UNSEEN);
    // Its own listeners first, so that a handler reads the state the event tells of.
    const playback = new Playback(element, this.address, (method, parameters) => this.call(method, parameters));
    playback.sourceChanged();
    playback.playbackRate = this.speed;
    this.states.forEach((is, name) => playback.set(name, is));
    for (const [event, name] of Object.entries(EVENTS)) {
      listen(element, event, () => {
        // One more may come from a player that has been closed.
        if (this.film?.element === element) {
          this.send(name);
        }
      }, {});
    }
    __AppendElement(page, element);
    return { element, playback };
  }

  /** Call one of Lynx's methods, once the player is on the page. */
  private call(method: string, parameters: Record<string, unknown> = {}): void {
    setTimeout(() => {
      if (this.film !== undefined) {
        flushPage();
        __InvokeUIMethod(this.film.element, method, parameters, () => {});
      }
    }, 0);
  }
}
