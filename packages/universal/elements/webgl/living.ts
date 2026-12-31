/**
 * The WebGL contexts there are, and when each goes.
 *
 * A context has several screens of the graphics chip's memory (about 45 MB on a phone), and what the app made in it. A browser
 * takes that back once nobody has the canvas any more, and so does this. The page's engine tells of no object that it freed, so
 * a context is looked for: as one is asked for, and for a while after a canvas left the page.
 *
 * That alone is not enough: the engine frees a circle of objects only once the page has made many new ones, which a quiet page
 * never does, and a person who went from one 3D view to the next kept the memory of those before (2026-12-31). So a context
 * whose canvas is off the page rests meanwhile (`WebGLContext.rest`).
 */
import { afterAnyFlush } from '../../lynx/tree/flush';
import type { WebGLContext } from './context';

/** The contexts there can be at once, as in a browser. The oldest one goes then. */
const MOST_CONTEXTS = 16;

/** How long until the first look after a canvas left. Each next one waits twice as long, as an app may keep a canvas aside. */
const FIRST_LOOK_MS = 500;
const LAST_LOOK_MS = 64_000;

/** One of them, held weakly where the engine can. */
interface Living {
  readonly gl: () => WebGLContext | undefined;
  readonly name: string;
}

/** Those there are, the oldest first. */
let living: Living[] = [];
/** Have the device let go of the context of the canvas by this name. */
let letGo: (name: string) => void = () => {};

/** How many there are off the page, as of the last flush. */
let away = 0;
let nextLook: ReturnType<typeof setTimeout> | undefined;
let isWatching = false;

/** A new page, with no context yet. */
export function noContexts(free: (name: string) => void): void {
  living = [];
  letGo = free;
  away = 0;
  clearTimeout(nextLook);
}

export function addLiving(gl: WebGLContext, name: string): void {
  const held = typeof WeakRef === 'function' ? new WeakRef(gl) : undefined;
  living.push({ gl: held === undefined ? () => gl : () => held.deref(), name });
  if (!isWatching) {
    isWatching = true;
    afterAnyFlush(watch);
  }
}

/** Take those back that nobody has any more, and the oldest when there are too many. */
export function makeRoom(): void {
  freeUnheld();
  if (living.length >= MOST_CONTEXTS) {
    console.warn(`auwla: there are ${MOST_CONTEXTS} WebGL contexts already, so the oldest is lost.`);
    living.shift()!.gl()?.lose();
  }
}

function freeUnheld(): void {
  living = living.filter(({ gl, name }) => {
    const context = gl();
    if (context === undefined) {
      letGo(name);
    }
    return context !== undefined && !context.isContextLost();
  });
}

function countAway(): number {
  return living.reduce((count, { gl }) => count + (gl()?.isOnPage() === true ? 0 : 1), 0);
}

/** After each flush, as long as there is a context: one more off the page than before is worth a look. */
function watch(): void {
  const now = countAway();
  if (now > away) {
    lookIn(FIRST_LOOK_MS);
  }
  away = now;
  isWatching = living.length > 0;
  if (isWatching) {
    afterAnyFlush(watch);
  }
}

function lookIn(time: number): void {
  clearTimeout(nextLook);
  nextLook = setTimeout(() => {
    freeUnheld();
    for (const { gl } of living) {
      const context = gl();
      if (context?.isOnPage() === false) {
        context.rest();
      }
    }
    away = countAway();
    if (away > 0 && time < LAST_LOOK_MS) {
      lookIn(time * 2);
    }
  }, time);
}
