/**
 * The player of an HTML `<audio>` on a native page, which shows nothing itself.
 *
 * Lynx has no element for sound alone, but its `<video>` plays any: Android's ExoPlayer is behind it. Each of those
 * has a player of its own, and a chat may show fifty voice messages, so one is made only when it is first played. It
 * stands on the page, too small to see. The desktop's Lynx has no player, so there nothing is heard.
 *
 * Its state is what a `<Video>` has (`playback.ts`), and its events are sent to the `<audio>`'s handlers.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { nativePage } from '../../lynx/tree/attached-page';
import { flushPage, pageChanged } from '../../lynx/tree/flush';
import { Playback } from './playback';
import { listen, silence } from '../../lynx/tree/listeners';

const UNSEEN = 'position: fixed; left: 0px; top: 0px; width: 1px; height: 1px; opacity: 0;';

/** Lynx's events, each with the name the web has for it. */
const EVENTS = { playing: 'play', paused: 'pause', ended: 'ended', timeupdate: 'timeupdate', error: 'error' } as const;

export class Sound {
  private element: ElementRef | undefined;
  private state: Playback | undefined;
  /** Where it was sent before there was a player. */
  private startsAt = 0;
  private speed = 1;

  /** `address` gives where the sound is, and `send` an event to the handlers of the `<audio>`. */
  constructor(private readonly address: () => string, private readonly send: (event: string) => void) {}

  get paused(): boolean {
    return this.state?.paused ?? true;
  }

  get ended(): boolean {
    return this.state?.ended ?? false;
  }

  get duration(): number {
    return this.state?.duration ?? Number.NaN;
  }

  get currentTime(): number {
    return this.state?.currentTime ?? this.startsAt;
  }

  set currentTime(seconds: number) {
    if (this.state === undefined) {
      this.startsAt = seconds;
    } else {
      this.state.currentTime = seconds;
    }
  }

  get playbackRate(): number {
    return this.speed;
  }

  set playbackRate(speed: number) {
    this.speed = speed;
    if (this.element !== undefined) {
      __SetAttribute(this.element, 'speed', speed);
      pageChanged();
    }
  }

  play(): void {
    if (this.element === undefined) {
      this.makePlayer();
      if (this.startsAt > 0) {
        this.state!.currentTime = this.startsAt;
      }
    }
    this.call('play');
  }

  pause(): void {
    if (this.element !== undefined) {
      this.call('pause');
    }
  }

  /** The `<audio>` names another sound: the player is made anew when it is played. */
  changed(): void {
    this.close();
  }

  /** The `<audio>` has left the page, and its sound with it. */
  close(): void {
    if (this.element !== undefined) {
      silence(this.element);
      __RemoveElement(nativePage().element, this.element);
      this.element = undefined;
      this.state = undefined;
      this.startsAt = 0;
    }
  }

  private makePlayer(): void {
    const { element: page, pageId } = nativePage();
    const element = __CreateElement('video', pageId);
    __SetInlineStyles(element, UNSEEN);
    __SetAttribute(element, 'src', this.address());
    __SetAttribute(element, 'speed', this.speed);
    // Its own listeners first, so that a handler reads the state the event tells of.
    this.state = new Playback(element, (method, parameters) => this.call(method, parameters));
    for (const [event, name] of Object.entries(EVENTS)) {
      listen(element, event, () => {
        // One more may come from a player that has been closed.
        if (this.element === element) {
          this.send(name);
        }
      }, {});
    }
    __AppendElement(page, element);
    this.element = element;
  }

  /** Call one of Lynx's methods, once the player is on the page. */
  private call(method: string, parameters: Record<string, unknown> = {}): void {
    setTimeout(() => {
      if (this.element !== undefined) {
        flushPage();
        __InvokeUIMethod(this.element, method, parameters, () => {});
      }
    }, 0);
  }
}
