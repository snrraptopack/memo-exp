/**
 * Callbacks commit as they return (`wiki/compiler/handlers.md`, "Callbacks").
 *
 * An event handler's writes commit when it returns, because its listener is wrapped
 * (`setListener`). A function that writes state and is handed to other code, such as a
 * subscription, a timer or a listener added with `addEventListener`, had no such
 * boundary: its writes waited for the recovery microtask, so code that called it and then
 * read the page saw the old value. The rule is that the UI updates at the end of each
 * callback, so these functions get the same boundary.
 *
 * The body is instrumented, not wrapped: `enterCallback()` first, `leaveCallback(value)` where it
 * ends (`emitCallbackBoundaries`: after a `finally`, at an async function's first `await`). The
 * function keeps its identity (`removeEventListener(f)` still finds it), its name, its length and
 * its hoisting. A throw leaves the count to the recovery microtask, as a throwing handler does; no
 * `try` is added.
 *
 * Which functions:
 * - a function writes state if a planned write or mutation is in its own body, or it calls a
 *   function that does (`() => dismiss(id)`, where `dismiss` edits module state);
 * - it is handed out if it escapes (`core/resolve/escapes.ts`): passed, stored, returned,
 *   exported or a method. A function that is only called directly is part of its caller's
 *   stretch, which already has a boundary;
 * - also, writing state or not, a handed-out function in which foreign code may run, or which
 *   foreign code may call, unless it only runs inside its caller's stretch (`items.map(fn)`):
 *   what foreign code changed shows when it returns (`foreign-values.ts`). One foreign code may
 *   call passes its parameters to `enterCallback` and its return values to `touchedByForeign`,
 *   so the runtime keeps what that code gives and gets;
 * - not a component or a function holding its own state, whose bodies their own emitters build
 *   (`emitShared` rewrites the returns of the latter, and its copies would take this rewrite back),
 *   not an element's `on*` handler (already wrapped) and not a generator. An async function ends
 *   its synchronous stretch at its first `await` (`emitCallbackBoundaries`).
 *
 * Inside a component's setup, render or effect the runtime does not commit at the end
 * (`leaveCallback`, `runtime/src/write-batch.ts`); a callback that runs there
 * (`items.forEach((item) => total += item)`) leaves its writes to that component's commit.
 */
import { b, walk, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../../core/syntax';
import type { Module } from '../../core/syntax';
import { findEscapingFunctions } from '../../core/resolve/escapes';
import { functionValue, type FunctionNode } from '../../core/resolve/functions';
import type { Names } from '../../core/emit/names';
import { expression, statement } from '../../core/emit/quote';
import { unwrap } from '../../core/plan/jsx';
import { patternNames } from '../../core/emit/patterns';
import { mayBeCalledByForeign, mayRunForeignCode, runsInItsCaller } from './foreign-values';

/** A function that gets a boundary, and whether foreign code may call it (`mayBeCalledByForeign`). */
export interface CallbackBoundary {
  readonly fn: FunctionNode;
  readonly foreign: boolean;
}

/**
 * The functions of `module` that get a boundary: those that write state through `operations` and
 * are handed out, and those foreign code may call. `composed` are functions whose body another
 * emitter builds (components, functions holding their own state).
 */
export function planCallbackBoundaries(
  module: Module, operations: Iterable<Node>, composed: ReadonlySet<Node>,
): CallbackBoundary[] {
  const writers = new Set<FunctionNode>();
  for (const operation of operations) {
    const fn = enclosingFunction(module, operation);
    if (fn !== null) writers.add(fn);
  }
  // A function that calls a writer by name writes too. Repeat until nothing is added.
  const calls: { caller: FunctionNode; callee: FunctionNode }[] = [];
  for (const call of findAll(module.program, ['CallExpression'])) {
    if (!is.CallExpression(call) || !is.Identifier(unwrap(call.callee))) continue;
    const callee = functionValue(module, unwrap(call.callee));
    const caller = callee === null ? null : enclosingFunction(module, call);
    if (callee !== null && caller !== null) calls.push({ caller, callee });
  }
  for (let added = true; added;) {
    added = false;
    for (const { caller, callee } of calls) {
      if (writers.has(callee) && !writers.has(caller)) {
        writers.add(caller);
        added = true;
      }
    }
  }
  const boundaries: CallbackBoundary[] = [];
  for (const fn of findEscapingFunctions(module)) {
    if (composed.has(fn) || fn.generator || isElementHandler(module, fn)) continue;
    // A function that may begin a stretch of its own (a timer, a listener) and in which foreign
    // code may run, or which foreign code may call, ends that stretch: what foreign code changed,
    // before or during it, shows there (`runtime`, `checkTouchable`). One foreign code may call
    // also makes what it is passed and what it returns touchable: that code may change either.
    const foreign = mayBeCalledByForeign(module, fn);
    const stretch = !runsInItsCaller(module, fn) && (foreign || mayRunForeignCode(module, fn));
    if (stretch || writers.has(fn)) boundaries.push({ fn, foreign });
  }
  return boundaries;
}

/**
 * Add the boundaries to `replacements`. Each replacement holds the authored nodes it
 * surrounds, so `copy` still applies the other features' replacements inside it.
 *
 * Where the callback ends:
 * - at a `return`, or falling off the end;
 * - for a `return` inside a `try` or `catch` that has a `finally`: after that `finally`, which may
 *   still write (`try { count = 1; return; } finally { count = 2; }`). The `return` records that
 *   it is returning and the outermost such `finally` leaves at its end. A `return` in a `finally`
 *   replaces the first one and leaves itself;
 * - for an async function: at its first `await`, where its synchronous stretch ends, or at its
 *   return if it has none (`async () => { count = 1; }`). After an `await` it runs from a microtask,
 *   and the recovery microtask commits that stretch.
 *
 * A function with any of the last two leaves through one flag (`_open`), so it leaves exactly once
 * whichever way it ends: a `finally` that returns again, or a `break` in a `finally` that cancels
 * a return.
 */
export function emitCallbackBoundaries(
  boundaries: readonly CallbackBoundary[], names: Names, runtime: string, replacements: Map<Node, Node>,
): void {
  for (const { fn, foreign } of boundaries) {
    const body = fn.body;
    if (body === null) continue;
    // Called by foreign code: `enterCallback(a, b)` takes the parameters (each name a pattern
    // binds, so what the function keeps of a destructured argument, a getter's result included),
    // and a function with its own `this` and `arguments` takes those too: foreign code chooses
    // both, and may pass more than the parameters name. Each return value goes through
    // `touchedByForeign`.
    const given = foreign ? fn.params.flatMap((param) => patternNames(is.TSParameterProperty(param) ? param.parameter : param)) : [];
    if (foreign && !is.ArrowFunctionExpression(fn)) given.unshift('this', '...arguments');
    const enter = expression(`$$runtime.enterCallback(${given.join(', ')})`, { runtime });
    const returned = (value: Node): Node => foreign ? expression('$$runtime.touchedByForeign($$value)', { runtime, value }) : value;
    if (!is.BlockStatement(body) && !fn.async) {
      // `() => count++`: the body may itself be a planned write, so replace the function.
      replacements.set(fn, { ...fn, body: expression('$$runtime.leaveCallback($$value)', {
        runtime, value: returned(expression('($$enter, $$body)', { enter, body })),
      }) } as Node);
      continue;
    }

    const own = is.BlockStatement(body) ? ownSyntax(body) : ownSyntax(body as Node);
    const protectedReturns = own.returns.filter((node) => protectingTry(own, node) !== null);
    const guarded = fn.async || protectedReturns.length > 0;
    const open = guarded ? names.fresh('_open') : null;
    const returning = protectedReturns.length > 0 ? names.fresh('_returning') : null;

    // `leaveCallback(value)`, or once only: `leaveCallback(value, _open && !(_open = false))`.
    const leave = (value: Node | null): Expression => {
      const argument = value ?? expression('void 0');
      return open === null
        ? expression('$$runtime.leaveCallback($$argument)', { runtime, argument })
        : expression('$$runtime.leaveCallback($$argument, $$open && !($$open = false))', { runtime, argument, open });
    };

    for (const node of own.returns) {
      replacements.set(node, b.ReturnStatement({
        argument: protectedReturns.includes(node)
          ? expression('($$returning = true, $$argument)', { returning: returning!, argument: node.argument === null ? expression('void 0') : returned(node.argument) })
          : leave(node.argument === null ? null : returned(node.argument)),
      }) as Node);
    }
    if (returning !== null) {
      for (const tried of own.tries) {
        if (tried.finalizer === null || protectingTry(own, tried) !== null) continue;
        replacements.set(tried.finalizer, b.BlockStatement({ body: [
          ...tried.finalizer.body,
          statement('if ($$returning) $$leave;', { returning, leave: leave(null) }),
        ] as Statement[] }) as Node);
      }
    }
    if (fn.async) {
      for (const node of own.awaits) {
        if (is.AwaitExpression(node)) {
          replacements.set(node, b.AwaitExpression({ argument: leave(node.argument) as Expression }) as Node);
        } else {
          // `for await (… of items)`: the loop's first wait follows evaluating `items`.
          replacements.set(node.right, leave(node.right));
        }
      }
    }

    const start: Statement[] = [
      b.ExpressionStatement({ expression: enter }) as Statement,
      ...(open === null ? [] : [statement('let $$open = true;', { open })]),
      ...(returning === null ? [] : [statement('let $$returning = false;', { returning })]),
    ];
    if (!is.BlockStatement(body)) {
      // `async () => value`: the same as `{ return value; }`.
      replacements.set(fn, { ...fn, expression: false, body: b.BlockStatement({ body: [
        ...start, b.ReturnStatement({ argument: leave(returned(body)) as Expression }),
      ] as Statement[] }) } as Node);
      continue;
    }
    // Build on what the body already became: source readiness declares its per-call records at
    // the top of the body (`sourceReadinessStorage`), and they must stay. Copies keep their
    // authored origin (`core/emit/copy.ts`), so the returns replaced above are still reached.
    const current = replacements.get(body);
    const statements = (current !== undefined && is.BlockStatement(current) ? current.body : body.body) as Statement[];
    const directives = statements.filter((entry) => is.ExpressionStatement(entry) && typeof entry.directive === 'string');
    replacements.set(body, b.BlockStatement({ body: [
      ...directives,
      ...start,
      ...statements.slice(directives.length),
      // Falling off the end is a return too. After a `return` this line never runs.
      b.ExpressionStatement({ expression: leave(null) as Expression }) as Statement,
    ] as Statement[] }) as Node);
  }
}

/** The nearest function whose own body holds `node`. */
function enclosingFunction(module: Module, node: Node): FunctionNode | null {
  for (const ancestor of module.ancestors(node)) {
    if (ancestor !== node && is.Function(ancestor)) return ancestor as FunctionNode;
  }
  return null;
}

/** `<button onClick={expr}>` on an intrinsic element without spreads: `setListener` already commits as it returns. */
function isIntrinsicEventPosition(module: Module, node: Node): boolean {
  let container = module.parentOf(node);
  while (container !== null && (is.ParenthesizedExpression(container) || is.TSAsExpression(container))) {
    container = module.parentOf(container);
  }
  if (!is.JSXExpressionContainer(container)) return false;
  const attribute = module.parentOf(container);
  if (!is.JSXAttribute(attribute) || !is.JSXIdentifier(attribute.name) || !attribute.name.name.startsWith('on')) return false;
  const element = module.parentOf(attribute);
  return is.JSXOpeningElement(element)
    && is.JSXIdentifier(element.name)
    && /^[a-z]/.test(element.name.name)
    && !element.attributes.some((attr) => is.JSXSpreadAttribute(attr));
}

/**
 * `<button onClick={() => …}>` or a local unexported `const fn = () => …` / `function fn()`
 * that only ever reaches intrinsic element `on*` attributes (already wrapped by `setListener`)
 * or direct calls inside callers that carry their own boundary.
 */
function isElementHandler(module: Module, fn: FunctionNode): boolean {
  if (isIntrinsicEventPosition(module, fn)) return true;
  let nameNode: Extract<Node, { type: 'Identifier' }> | null = null;
  if (is.FunctionDeclaration(fn) && fn.id !== null) {
    nameNode = fn.id;
  } else {
    const parent = module.parentOf(fn);
    const decl = parent === null ? null : module.parentOf(parent);
    if (is.VariableDeclarator(parent) && parent.init === fn && is.Identifier(parent.id)
      && is.VariableDeclaration(decl) && decl.kind === 'const') {
      nameNode = parent.id;
    }
  }
  if (nameNode === null) return false;
  const binding = module.bindings.find((candidate) => candidate.declarations[0] === nameNode);
  if (binding === undefined || binding.declarations.length !== 1) return false;
  if (module.exportedNames().some((exported) => module.resolveExport(exported)?.binding === binding)) return false;
  let hasEventUse = false;
  for (const reference of binding.references) {
    if (reference.inTypePosition) continue;
    if (reference.isWrite) return false;
    if (isIntrinsicEventPosition(module, reference.node)) {
      hasEventUse = true;
      continue;
    }
    let current: Node = reference.node;
    let parent = module.parentOf(current);
    while (is.ParenthesizedExpression(parent)) {
      current = parent;
      parent = module.parentOf(current);
    }
    if (is.CallExpression(parent) && parent.callee === current) continue;
    return false;
  }
  return hasEventUse;
}

type ReturnNode = Extract<Node, { type: 'ReturnStatement' }>;
type TryNode = Extract<Node, { type: 'TryStatement' }>;
type AwaitNode = Extract<Node, { type: 'AwaitExpression' }> | Extract<Node, { type: 'ForOfStatement' }>;

/** The returns, `try` statements and waits of this function, not of a function nested in it. */
interface OwnSyntax {
  readonly returns: ReturnNode[];
  readonly tries: TryNode[];
  readonly awaits: AwaitNode[];
}

function ownSyntax(body: Node): OwnSyntax {
  const own: OwnSyntax = { returns: [], tries: [], awaits: [] };
  walk(body, {
    enter(node, context) {
      if (is.Function(node)) context.skip();
      else if (is.ReturnStatement(node)) own.returns.push(node);
      else if (is.TryStatement(node)) own.tries.push(node);
      else if (is.AwaitExpression(node) || (is.ForOfStatement(node) && node.await)) own.awaits.push(node);
    },
  });
  return own;
}

/**
 * The `try` whose `finally` runs after `node` completes: the nearest one holding `node` in its
 * block or its `catch`, not in its `finally`. Null when no `finally` follows it in this function.
 */
function protectingTry(own: OwnSyntax, node: Node): TryNode | null {
  const inside = (outer: Node | null) => outer !== null && outer.start <= node.start && node.end <= outer.end;
  let nearest: TryNode | null = null;
  for (const candidate of own.tries) {
    if (candidate === node || candidate.finalizer === null) continue;
    if (!inside(candidate.block) && !inside(candidate.handler)) continue;
    if (nearest === null || nearest.start < candidate.start) nearest = candidate;
  }
  return nearest;
}
