/** What the hand feels. A device that can't buzz, such as a PC, leaves it out. */
const BUZZES = {
  /** Something is taken in the hand, or would happen if the finger let go now. */
  tick: 12,
  /** It is done. */
  done: 30,
  /** That does not go. */
  no: [20, 60, 20],
  /** All of today is done. */
  hooray: [20, 60, 20, 60, 60],
};

export function buzz(kind: keyof typeof BUZZES): void {
  navigator.vibrate?.(BUZZES[kind]);
}
