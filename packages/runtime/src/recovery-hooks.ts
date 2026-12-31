/**
 * Recovery that only exists when its feature does. Write batches and build scopes
 * must restore mutation observations and running computations after a throw, but a
 * program with no opaque call or hidden read has neither. Those modules install
 * themselves here when loaded, so a counter does not retain them.
 */
const nothing = (): void => {};
const nothingToRestore = (): (() => void) => nothing;

export const recoveryHooks = {
  recoverMutations: nothing,
  /** Compare what foreign code can touch with its snapshot, before a listener commits. */
  checkForeign: nothing,
  /** A boundary of the app's code begins: a check is due at the next recovery. */
  foreignBoundary: nothing,
  /** The check a boundary left due, if one that threw did not reach its end. */
  checkForeignIfDue: nothing,
  /** Compare what calls of foreign code were handed, for a reader that comes before the next boundary: an effect. */
  checkCrossed: nothing,
  /** A value foreign code passed in: it becomes something foreign code can touch. */
  touchedByForeign: nothing as (value: unknown) => void,
  /** A callback foreign code may call begins, outside any other code of the app. */
  noteOutsideCaller: nothing,
  resumeMutations: nothing,
  captureMutations: nothingToRestore,
  /** Report what the observed calls changed that a throw left open: those begun since `opened`, and those above the `calls` still running then. */
  recoverMutationsSince: nothing as (opened: number, calls: number) => void,
  resetComputations: nothing,
  captureComputations: nothingToRestore as (kept: boolean) => () => void,
};
