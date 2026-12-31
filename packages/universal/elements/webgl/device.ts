/**
 * What carries out a page's WebGL: the graphics chip of the phone or the PC, whatever the way to it.
 *
 *     the app ──▶ context.ts ──▶ commands.ts ──▶ a Device
 *                                                ├─ element-device.ts   a phone: an element of ours
 *                                                └─ (the desktop's own, when its Lynx has a way)
 *
 * **All that WebGL is stands on this side of it, once, and knows no platform.** A platform brings two things: a class with
 * these few functions, and a player in its own language that reads the commands and calls OpenGL ES with them. The commands
 * and their numbers are the same for every player.
 */
import type { Batch } from './commands';

/** What is asked. `json` answers with a text, and `bytes` with memory. */
export interface Question {
  readonly ask: string;
  readonly numbers?: readonly number[];
  readonly texts?: readonly string[];
}

export interface Answer {
  readonly json?: string;
  readonly bytes?: ArrayBuffer;
}

export interface Device {
  /** Have it ready for the page, which is new and has nothing on it. */
  open(): void;
  /**
   * Carry out these commands of the context on `canvas`, beside the page, which goes on at once. `isFrame` has what is
   * drawn then come on the screen. False when nobody takes them: the page is going away.
   */
  tell(canvas: string, batch: Batch, isFrame: boolean): boolean;
  /**
   * Whether some canvas has a frame that still waits for the one before it to be drawn. The page then runs no
   * `requestAnimationFrame` until it has caught up, as a browser does, and has time for the person meanwhile.
   */
  isBehind(): boolean;
  /**
   * Carry out these, and answer something after them. WebGL answers at once, `gl.getUniformLocation(…)`, so this returns
   * with the answer. Undefined when there is none.
   */
  ask(canvas: string, batch: Batch, question: Question): Answer | undefined;
}
