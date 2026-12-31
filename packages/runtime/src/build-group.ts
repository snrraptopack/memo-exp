/**
 * Which values of a group an edit makes anew (`compiler/src/features/derived/plan.ts`, `planMutual`).
 *
 * `const world = new World(); const box = new Box(); world.add(box);` is a group: one call may build both. Whether it did
 * is seen as it runs, so what has to be made again after an edit is worked out here. Each value of the group is one bit.
 */

/**
 * One step of a group, an initializer or a statement: the values it reads, those of them of which an edit makes it run
 * again, those it surely makes, and those it was seen to change.
 */
export type BuildStep = [reads: number, edits: number, makes: number, changes: number];

/**
 * The values to make again, `again` among them. `edited`: those edited since the last update. `taken`: those a handler
 * has assigned, which hold what it gave them and are made by no step any more.
 *
 * A step runs again if a value it reads is made again, or was edited by something else than the step itself. All that it
 * makes starts anew with it, so each other step that makes one of those runs again too.
 */
export function madeAgain(steps: readonly BuildStep[], edited: number, again = 0, taken = 0): number {
  again &= ~taken;
  for (let before = -1; before !== again;) {
    before = again;
    for (const [reads, edits, makes, changes] of steps) {
      const outputs = (makes | changes) & ~taken;
      if (((reads | outputs) & again) !== 0 || (edits & edited & ~outputs) !== 0) again |= outputs;
    }
  }
  return again;
}
