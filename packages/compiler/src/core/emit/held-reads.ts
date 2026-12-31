/** Reads of a library's object that count only by which object it is (`MemoGroupPlan.held`). */
import type { Expression, Node } from 'yuku';
import { is } from 'yuku/utils';
import type { MemoGroupPlan } from '../plan/model';
import { expression } from './quote';

/**
 * Wrap those reads in `replacements`, once each tracked name has its own and before anything copies them: an argument of a
 * call goes into that call's replacement.
 */
export function wrapHeldReads(replacements: Map<Node, Node>, groups: readonly MemoGroupPlan[], runtime: string): void {
  for (const group of groups) {
    for (const name of group.held?.reads ?? []) {
      // `paints.red` of a whole file is read by its name there, and the file's own name is what is replaced.
      const read = replacements.get(name) ?? (is.MemberExpression(name) ? name : undefined);
      // Without one it is not tracked, and compared by itself (`features/derived/dom.ts`, `heldChange`).
      if (read !== undefined) replacements.set(name, expression('$$runtime.heldRead(() => $$read)', { runtime, read: read as Expression }));
    }
  }
}
