/** Which values others are derived from, so that an edit inside one of them has to be noticed (`optimize/unread-roots.ts`). */
import type { BindingNode } from '../graph';
import type { MemoGroupPlan } from './model';

/** The values an edit of which makes a value of `groups` anew. What a step only builds, or holds, is not among them. */
export function derivedFrom(groups: readonly MemoGroupPlan[]): ReadonlySet<BindingNode> {
  const read = new Set<BindingNode>();
  for (const group of groups) {
    for (const input of group.inputs) if (group.held?.inputs.has(input) !== true) read.add(input);
    if (group.mutual !== undefined) {
      for (const { edits } of group.mutual.values()) for (const edited of edits) read.add(edited);
      continue;
    }
    const targets = group.computations.flatMap((memo) => memo.targets);
    // One statement that may build several: which of them it only reads is seen as it runs.
    if (targets.length > 1 && group.possibleOutputs.size > 0) for (const target of targets) read.add(target);
  }
  return read;
}
