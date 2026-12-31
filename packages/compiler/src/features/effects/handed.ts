/**
 * What an effect only hands on: `scene` in `$effect(() => openView(canvas, scene))`.
 *
 * An effect that gives a cleanup set up something that lasts. That holds the scene itself, so an edit inside the scene is
 * there already, and opening the view again for it would make a new one at every picture of an animation. Whether the
 * effect gave a cleanup, and whether a library made the object, is known as it runs (`runtime/src/effect.ts`); here is found
 * which of its inputs it reads in no other way.
 */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../../core/syntax';
import { runnerOf, type ResolvedModule } from '../../core/resolve';

type Module = ResolvedModule['module'];

/** Whether the callback may give a cleanup. A promise of one tells too late. */
export function mayGiveCleanup(module: Module, callback: Extract<Node, { type: 'ArrowFunctionExpression' | 'FunctionExpression' | 'FunctionDeclaration' }>): boolean {
  if (callback.async || callback.generator || callback.body === null) return false;
  if (!is.BlockStatement(callback.body)) return true;
  return findAll(callback.body, 'ReturnStatement').some((statement) => statement.argument !== null && runnerOf(module, statement) === callback);
}

/** Whether `node` is given to a call as it is, on its own or in an object or a list: `open(scene)`, `new View({ scene })`. */
export function isHandedOn(module: Module, node: Node): boolean {
  let given = node;
  for (;;) {
    const around = module.parentOf(given);
    if (around === null) return false;
    if (is.CallExpression(around) || is.NewExpression(around)) return around.callee !== given;
    const only = is.TSNonNullExpression(around) || is.TSAsExpression(around) || is.TSSatisfiesExpression(around)
      || is.ArrayExpression(around) || is.ObjectExpression(around) || is.Property(around) && around.value === given;
    if (!only) return false;
    given = around;
  }
}
