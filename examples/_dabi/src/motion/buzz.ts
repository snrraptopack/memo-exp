/** What the hand feels. A device that can't buzz, such as a PC, leaves it out. */
const BUZZES = {
  /** Something is taken in the hand, or would happen if the finger let go now. */
  tick: 22,
  /** It is done. */
  done: 45,
  /** That does not go. */
  no: [30, 60, 30],
  /** All of today is done. */
  hooray: [30, 60, 30, 60, 90],
};

export function buzz(kind: keyof typeof BUZZES): void {
  navigator.vibrate?.(BUZZES[kind]);
}
