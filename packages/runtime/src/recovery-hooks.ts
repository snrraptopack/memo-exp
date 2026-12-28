/**
 * Recovery that only exists when its feature does. Write batches and build scopes
 * must restore mutation observations and running computations after a throw, but a
 * program with no opaque call or hidden read has neither. Those modules install
 * themselves here when loaded, so a counter does not retain them.
 */
import type { KernelState } from './kernel';

const nothing = (): void => {};
const nothingToRestore = (): (() => void) => nothing;
const alwaysFalse = (): boolean => false;
const returnNull = (): unknown => null;

/** Sentinel returned by `peekComputation` when active notifications need full closure capture. */
export const SLOW_CAPTURE: unique symbol = Symbol('auwla:slow-capture');

export const recoveryHooks = {
  recoverMutations: nothing,
  /** Compare what foreign code can touch with its snapshot, before a listener commits. */
  checkForeign: nothing,
  /** A boundary of the app's code begins: a check is due at the next recovery. */
  foreignBoundary: nothing,
  /** The check a boundary left due, if one that threw did not reach its end. */
  checkForeignIfDue: nothing,
  /** A value foreign code passed in: it becomes something foreign code can touch. */
  touchedByForeign: nothing as (value: unknown) => void,
  /** A callback foreign code may call begins, outside any other code of the app. */
  noteOutsideCaller: nothing,
  resumeMutations: nothing,
  captureMutations: nothingToRestore,
  hasPendingMutations: alwaysFalse as (state?: KernelState) => boolean,
  restoreEmptyMutations: nothing,
  resetComputations: nothing,
  captureComputations: nothingToRestore as (kept: boolean) => () => void,
  peekComputation: returnNull as (state?: KernelState) => unknown,
  restoreComputation: nothing as (saved: unknown) => void,
};
