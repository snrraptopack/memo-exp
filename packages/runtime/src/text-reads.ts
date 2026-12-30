/**
 * Text-SSR computation read helpers (`text-view.ts`).
 * Kept separate from `computation.ts` so browser bundles never ship SSR text-read helpers.
 */
import { borrowComputation, computationStore, type Computation, type ComputationStore, type Frame } from './computation';

/** What the running computation is, held by a page written as text: its views ask for it at each site. */
export type TextReads = ComputationStore;

export function textReads(): TextReads {
  return computationStore();
}

/**
 * A guarded site of such a page (`TextView.same`), which asks whether what it read changed
 * (`changed`) and is never notified. `known`: the frame of its last run, which holds what it edited
 * then; without one it borrows a frame, and keeps it only when something was read.
 */
export function beginTextRead(state: TextReads, known: Computation | null): Computation {
  if (known !== null) {
    known.begin();
    return known;
  }
  return borrowComputation(state);
}

export function endTextRead(state: TextReads, frame: Computation, known: boolean): Computation | null {
  if (!known && frame.giveBack(state)) return null;
  frame.end();
  return frame;
}

/** The running computation takes a value evaluated before it began: what `frame` read is its own from here on. */
export function followReads(state: TextReads, frame: Computation): void {
  (state.current as Computation | null)?.follow(frame);
}

/** Leaves the running computation until `resumeReads`: what is read meanwhile is not its own. */
export function pauseReads(state: TextReads): unknown {
  const { current } = state;
  state.current = null;
  return current;
}

export function resumeReads(state: TextReads, current: unknown): void {
  state.current = current as Frame | null;
}
