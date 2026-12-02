/**
 * `$snapshot(value)`: a value taken once (`wiki/compiler/state-and-derived.md`, "Snapshots").
 *
 * A binding whose initializer reads something reactive is derived: it follows what it reads. A
 * write in the component body is part of that derivation too, so plain JavaScript has no way to
 * say "keep the value this had at the start", as an undo or a "changed since opened" check needs:
 *
 *   const saved = $snapshot(state.user);   // keeps this object; `state.user` may change later
 *
 * The analysis does not count what the argument reads (`InputQueries.inputsOf`,
 * `summarizeFunctions`), so the binding is a constant, or state once something writes it: the
 * table's "nothing reactive" rows. The output evaluates the argument once, untracked
 * (`emitSnapshots`), so no computation running the setup subscribes to it either.
 *
 * `$snapshot` is a marker like `$effect`: only a declaration's initializer may call it, with one
 * value. A module that declares or assigns its own `$snapshot` has an ordinary function.
 */
import { b, type Expression, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { unresolvedReferences } from '../../core/syntax';
import { CompileError, type Explanation } from '../../core/diagnostics';
import type { Module, Resolved } from '../../core/resolve';
import { snapshotCalls } from '../../core/resolve/ambient';
import { expression } from '../../core/emit/quote';

const NAME = '$snapshot';

type CallNode = Extract<Node, { type: 'CallExpression' }>;

/**
 * Throws a `CompileError` at the first `$snapshot` used other than as a declaration's initializer
 * with one value: `$snapshot` as a value, two arguments, a spread, or a call inside an expression
 * (`f($snapshot(x))`), where taking a value once has no binding to keep it in.
 */
export function checkSnapshots(resolved: Resolved): void {
  for (const entry of resolved.modules) {
    const module = entry.module;
    const references = unresolvedReferences(module).filter((reference) => !reference.inTypePosition && reference.name === NAME);
    if (references.length === 0 || references.some((reference) => reference.isWrite)) continue;

    const fail = (explanation: Explanation, at: number): never => {
      throw CompileError.at(explanation, entry.path, module.source, at);
    };
    for (const reference of references) {
      const call = module.parentOf(reference.node);
      if (call === null || !is.CallExpression(call) || call.callee !== reference.node) {
        fail({
          what: '`$snapshot` is used here as a value instead of being called',
          why: 'The compiler replaces each `$snapshot(…)` call with its own code, so there is no `$snapshot` function to pass around.',
          fix: 'Call it where the copy is declared.',
          example: { before: 'const copy = $snapshot;', after: 'const saved = $snapshot(draft);' },
          code: 'AW-E002',
        }, reference.node.start);
      }
      const snapshot = call as CallNode;
      if (snapshot.arguments.length !== 1 || is.SpreadElement(snapshot.arguments[0]!)) {
        fail({
          what: snapshot.arguments.length === 0
            ? '`$snapshot()` is called with no value'
            : snapshot.arguments.length === 1
              ? '`$snapshot(…)` is given a spread (`...`) instead of one value'
              : '`$snapshot(…)` is called with more than one value',
          why: 'It keeps a copy of one value as it is now, so it needs exactly that value.',
          fix: 'Pass one value. For several, take a snapshot of each.',
          example: { before: 'const saved = $snapshot(name, email);', after: 'const savedName = $snapshot(name);\nconst savedEmail = $snapshot(email);' },
          code: 'AW-E002',
        }, snapshot.start);
      }
      const declarator = module.parentOf(snapshot);
      if (declarator === null || !is.VariableDeclarator(declarator) || declarator.init !== snapshot) {
        fail({
          what: '`$snapshot(…)` is called inside an expression',
          why: 'The value it takes once is kept in the constant it initializes; inside a larger expression there is nowhere to keep it.',
          fix: 'Declare the snapshot as a constant of its own, then use the constant.',
          example: { before: 'send($snapshot(draft));', after: 'const saved = $snapshot(draft);\nsend(saved);' },
          code: 'AW-E002',
        }, snapshot.start);
      }
    }
  }
}

/** Each snapshot call becomes `runtime.untracked(() => value)`, evaluated once where it stands. */
export function emitSnapshots(module: Module, runtime: string, replacements: Map<Node, Node>): void {
  for (const call of snapshotCalls(module)) {
    const value = call.arguments[0] as Expression;
    const read = b.ArrowFunctionExpression({ id: null, params: [], async: false, generator: false, expression: true, body: value });
    replacements.set(call, expression('$$runtime.untracked($$read)', { runtime, read }));
  }
}
