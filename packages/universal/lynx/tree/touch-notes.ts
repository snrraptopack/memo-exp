/**
 * Notes on each touch as the page heard it, for the report `auwla android --watch` writes on the PC: which elements were
 * told, whether one took the pointer for itself, what scrolled, and how long the handlers took. The app on the phone adds
 * what the phone saw of the same touch (`TouchReport.java`).
 *
 * Off unless the page was started by `--watch` (`page.ts`).
 */
import type { ElementEvent } from '@lynx-js/type-element-api';
import { touchOf } from './native-events';

/** What the page heard of the touch going on now. */
interface Touch {
  /** Such as `pointerdown #0 at 120,300 on div.row`. */
  readonly parts: string[];
  moves: number;
  /** Scroll events, and how many of them came though nothing had moved. */
  scrolls: number;
  stillScrolls: number;
  longest: number;
}

let send: ((text: string) => void) | undefined;
let touch: Touch | undefined;

/** Whether each click is told by itself, as it is heard: what comes after it may end the app. */
let clicksAtOnce = false;

/** Give `sendNote` a text for each touch from now on, or with `atOnce` for each click alone. */
export function startTouchNotes(sendNote: (text: string) => void, atOnce = false): void {
  send = sendNote;
  clicksAtOnce = atOnce;
}

/** An element, as far as a note names it. */
interface Named {
  readonly localName: string;
  getAttribute(name: string): string | null;
}

/** Lynx sent a scroll event, for a list that `moved` or did not. */
export function noteScroll(moved: boolean): void {
  if (touch !== undefined) {
    touch.scrolls += 1;
    touch.stillScrolls += moved ? 0 : 1;
  }
}

/** `node` was told of `event`, and its handlers took `took` milliseconds. */
export function noteEvent(event: string, node: Named, lynxEvent: ElementEvent, took: number): void {
  if (send === undefined) {
    return;
  }
  if (clicksAtOnce) {
    if (event === 'click') {
      const { clientX, clientY } = touchOf(lynxEvent);
      send(`Click at ${rounded(clientX)},${rounded(clientY)} on ${nameOf(node)} (${took} ms)`);
    }
    return;
  }
  if (event === 'pointerdown' || touch === undefined && event === 'click') {
    touch ??= { parts: [], moves: 0, scrolls: 0, stillScrolls: 0, longest: 0 };
  }
  if (touch === undefined) {
    return;
  }

  touch.longest = Math.max(touch.longest, took);
  if (event === 'pointermove') {
    touch.moves += 1;
  } else if (event === 'pointerdown' || event === 'pointerup' || event === 'pointercancel' || event === 'click') {
    // As Lynx gave them, so a number that is missing shows.
    const { identifier, clientX, clientY } = touchOf(lynxEvent);
    touch.parts.push(`${event} #${identifier} at ${rounded(clientX)},${rounded(clientY)} on ${nameOf(node)} (${took} ms)`);
  }

  if (event === 'pointerup' || event === 'pointercancel' || event === 'click') {
    tellSoon();
  }
}

/** An element took the pointer for itself, so the lists around it stand still. */
export function noteCapture(scrollers: number): void {
  touch?.parts.push(`captured after ${touch.moves} moves, with ${scrollers} scrollers stopped`);
}

/** How long to wait for what follows a touch: its click, and a list that scrolls on. */
const AFTER_TOUCH = 400;

let timer: ReturnType<typeof setTimeout> | undefined;

function tellSoon(): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (touch !== undefined) {
      const { parts, moves, scrolls, stillScrolls, longest } = touch;
      send?.(`Touch, as the page heard it: ${parts.join('; ')}. ${moves} moves, ${scrolls} scroll events (${stillScrolls} without moving), the longest handlers took ${longest} ms.`);
      touch = undefined;
    }
  }, AFTER_TOUCH);
}

function rounded(place: number | undefined): string {
  return place === undefined ? '?' : String(Math.round(place));
}

/** Such as `div.row.active`. */
function nameOf(node: Named): string {
  const classes = (node.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
  return [node.localName, ...classes].join('.');
}
