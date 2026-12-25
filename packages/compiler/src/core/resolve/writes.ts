/**
 * Write sites: every place code may change a binding's value. yuku's references
 * see reassignment (`isWrite`) but not mutation (`wiki/compiler/toolchain.md`),
 * so mutation is found here, attributed to the binding at its root:
 * `user.address.city = 'x'` and `items.push(x)` write `user` and `items`.
 *
 * Bindings at any scope are covered alike: a component, a module, a helper, a
 * factory closure, a class (`wiki/compiler/output.md`, "State lives anywhere").
 */
import type { Binding, Reference, Node } from 'yuku';
import { is } from 'yuku/utils';
import { memberKey, type Module } from '../syntax';
import { callOnlyReads } from '../../optimize/effects';
import { snapshotCalls } from './ambient';

export type WriteKind =
  /** `x = 1`, `x += 1`, `[x] = pair`, `for (x of xs)` */
  | 'assign'
  /** `x++`, `--x` */
  | 'update'
  /** `x.a = 1`, `x.a += 1`, `x.a++` */
  | 'member'
  /** `delete x.a` */
  | 'delete'
  /** `x.push(1)`, `x.list.push(1)`: any method call may change its receiver */
  | 'call'
  /** `f(x)`, `new F(x.list)`: the callee may change what it is given */
  | 'argument';

/** A property step from the root: a name, or `null` for a computed key (`x[i]`). */
export type PathKey = string | null;

export interface WriteSite {
  readonly kind: WriteKind;
  readonly binding: Binding;
  /** The root name, `items` in `items.list.push(x)`. */
  readonly reference: Reference;
  /** Steps from the root to what changes: `['list']` for `items.list.push(x)`. */
  readonly path: readonly PathKey[];
  /** For `call`: the method, `push`. Null when computed (`x[name]()`). */
  readonly method?: PathKey;
  /** The assignment, update, `delete`, or call expression. */
  readonly node: Node;
  /**
   * Lexical placement only. `body` shares the declaring runner; `later` has a
   * different runner, such as a nested callback or instance field initializer.
   * A callback can still execute immediately. This flag must not classify a
   * binding as a snapshot; invocation context decides whether a write takes over.
   */
  readonly timing: 'body' | 'later';
  /** The function (or instance field) whose run performs the write; null at module top level. */
  readonly runner: Node | null;
}

/** Every write site in the module, grouped by binding. */
export function findWrites(module: Module): Map<Binding, WriteSite[]> {
  const writes = new Map<Binding, WriteSite[]>();

  for (const reference of module.references) {
    const binding = reference.binding;
    if (binding === null || reference.inTypePosition) continue;

    const site = writeAt(module, reference, binding);
    if (site === undefined) continue;

    const list = writes.get(binding) ?? [];
    list.push(site);
    writes.set(binding, list);
  }
  return writes;
}

function writeAt(module: Module, reference: Reference, binding: Binding): WriteSite | undefined {
  const declaredIn = declaringRunner(module, binding);
  const timing = (node: Node) => {
    const runner = runnerOf(module, node);
    return { runner, timing: runner === declaredIn ? 'body' as const : 'later' as const };
  };

  if (reference.isWrite) {
    const parent = assignmentOperation(module, reference.node);
    const kind = is.UpdateExpression(parent) ? 'update' : 'assign';
    const node = parent ?? reference.node;
    return { kind, binding, reference, path: [], node, ...timing(node) };
  }

  // Climb `x.a.b` to its outermost member expression.
  const path: PathKey[] = [];
  let chain: Node = reference.node;
  let parent = outerParent(module, chain);
  while (is.MemberExpression(parent) && unwrapped(parent.object) === chain) {
    path.push(memberKey(parent));
    chain = parent;
    parent = outerParent(module, chain);
  }

  if (path.length > 0) {
    if (is.AssignmentExpression(parent) && unwrapped(parent.left) === chain) {
      return { kind: 'member', binding, reference, path, node: parent, ...timing(parent) };
    }
    if (is.UpdateExpression(parent)) {
      return { kind: 'member', binding, reference, path, node: parent, ...timing(parent) };
    }
    if (is.UnaryExpression(parent) && parent.operator === 'delete') {
      return { kind: 'delete', binding, reference, path, node: parent, ...timing(parent) };
    }
    const operation = assignmentOperation(module, chain);
    if (is.AssignmentExpression(operation) || is.ForOfStatement(operation) || is.ForInStatement(operation)) {
      return { kind: 'member', binding, reference, path, node: operation, ...timing(operation) };
    }
    if (is.CallExpression(parent) && unwrapped(parent.callee) === chain) {
      const receiver = path.slice(0, -1);
      const method = path.at(-1)!;
      return { kind: 'call', binding, reference, path: receiver, method, node: parent, ...timing(parent) };
    }
  }

  // `f([x.a])`, `[x.a, x.b].forEach((c) => c.n++)`: a literal holding the value hands it on as
  // the value itself would be, so the call it is given to may change it.
  const holder = literalHolder(module, chain);
  if (holder !== null) {
    chain = holder.literal;
    parent = holder.parent;
    const receiverCall = receiverCallOf(module, chain);
    if (receiverCall !== null) {
      // `[a, b].includes(x)` only reads, as `items.includes(x)` does.
      if (callOnlyReads(module, receiverCall)) return undefined;
      return { kind: 'argument', binding, reference, path, node: receiverCall, ...timing(receiverCall) };
    }
  }

  const isArgument = (is.CallExpression(parent) || is.NewExpression(parent))
    && parent.arguments.some((argument) => unwrapped(argument) === chain);
  // `$snapshot(x)` takes `x`'s value and changes nothing (`features/state/snapshot.ts`).
  if (isArgument && is.CallExpression(parent) && snapshotCalls(module).includes(parent)) {
    return undefined;
  }
  if (isArgument) {
    return { kind: 'argument', binding, reference, path, node: parent!, ...timing(parent!) };
  }

  const chosen = editOfChosen(module, chain, holder !== null);
  return chosen === null ? undefined : { kind: 'argument', binding, reference, path, node: chosen, ...timing(chosen) };
}

/**
 * The edit of a value `node` is only one possibility for: `(first ? a : b).n++`, `(a ?? b).n = 1`,
 * `[a, b][index].list.push(x)`, `Object.assign(first ? a : b, patch)`. Which name holds the object
 * is known only as it runs, so each may be edited, as by a call given both: the edit is observed
 * (`WriteKind`, `argument`). Null when nothing chooses, or when the chosen value is only read.
 *
 * `held`: `node` is a literal that already holds the name's value (`literalHolder`).
 */
function editOfChosen(module: Module, node: Node, held: boolean): Node | null {
  let value = node;
  let chosen = held;
  // Whether `value` is now a member of what was chosen, which a store or a `delete` changes.
  let member = false;
  let parent = outerParent(module, value);

  for (;;) {
    if (chosen && is.MemberExpression(parent) && unwrapped(parent.object) === value) {
      value = parent;
      member = true;
    } else if (givesOperand(parent, value)) {
      value = parent!;
      chosen = true;
      member = false;
    } else {
      const holder = literalHolder(module, value);
      if (holder === null) break;
      value = holder.literal;
      chosen = true;
      member = false;
    }
    parent = outerParent(module, value);
  }
  if (!chosen || parent === null) return null;

  if (is.CallExpression(parent) && unwrapped(parent.callee) === value) {
    return !member || callOnlyReads(module, parent) ? null : parent;
  }
  // Other calls need nothing here: the program's own function reports what it edits through its
  // parameters, and foreign code is watched by the values it is handed (`foreign-crossings.ts`).
  if (is.CallExpression(parent)) {
    return editsFirstArgument(module, parent) && unwrapped(parent.arguments[0]!) === value ? parent : null;
  }
  if (!member) return null;
  if (is.UpdateExpression(parent) || (is.UnaryExpression(parent) && parent.operator === 'delete')) return parent;
  const operation = assignmentOperation(module, value);
  return is.AssignmentExpression(operation) ? operation : null;
}

/** The language's functions that edit the object they are given first. */
const EDITING_FUNCTIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  Object: new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf']),
  Reflect: new Set(['set', 'defineProperty', 'deleteProperty', 'setPrototypeOf']),
};

function editsFirstArgument(module: Module, call: Extract<Node, { type: 'CallExpression' }>): boolean {
  const callee = unwrapped(call.callee);
  if (!is.MemberExpression(callee) || !is.Identifier(callee.object) || call.arguments.length === 0) return false;
  const key = memberKey(callee);
  return key !== null && module.referenceOf(callee.object)?.binding === null
    && Object.hasOwn(EDITING_FUNCTIONS, callee.object.name) && EDITING_FUNCTIONS[callee.object.name]!.has(key);
}

/** Whether `parent` gives the value of its operand `value`, or of another: a branch, `a ?? b`, `(0, a)`, `(t = a)`. */
function givesOperand(parent: Node | null, value: Node): boolean {
  if (is.ConditionalExpression(parent)) return unwrapped(parent.test) !== value;
  if (is.LogicalExpression(parent)) return true;
  if (is.SequenceExpression(parent)) return unwrapped(parent.expressions.at(-1)!) === value;
  if (is.AssignmentExpression(parent)) return ['=', '??=', '||=', '&&='].includes(parent.operator) && unwrapped(parent.right) === value;
  return false;
}

/**
 * The outermost array or object literal that holds `node` as an element, a property's value or
 * a spread, with that literal's parent. Null when `node` is not inside one.
 */
function literalHolder(module: Module, node: Node): { literal: Node; parent: Node | null } | null {
  let child = node;
  let parent = outerParent(module, node);
  let literal: Node | null = null;
  for (;;) {
    if (is.SpreadElement(parent) && unwrapped(parent.argument) === child) {
      child = parent;
      parent = outerParent(module, parent);
      continue;
    }
    if (is.ArrayExpression(parent) && parent.elements.includes(child as never)) {
      literal = parent;
    } else if (is.ObjectExpression(parent) && parent.properties.includes(child as never)) {
      literal = parent;
    } else if (is.Property(parent) && unwrapped(parent.value) === child) {
      // A property's value: its object literal is the next step.
      child = parent;
      parent = outerParent(module, parent);
      continue;
    } else {
      break;
    }
    child = literal;
    parent = outerParent(module, literal);
  }
  return literal === null ? null : { literal, parent };
}

/** `[a, b].forEach(cb)`: the call whose receiver is `literal`, or null. */
function receiverCallOf(module: Module, literal: Node): Extract<Node, { type: 'CallExpression' }> | null {
  const member = outerParent(module, literal);
  if (!is.MemberExpression(member) || unwrapped(member.object) !== literal) return null;
  const call = outerParent(module, member);
  return is.CallExpression(call) && unwrapped(call.callee) === member ? call : null;
}

// ---------------------------------------------------------------------------
// Helpers

/** A destructured target belongs to the whole assignment, not its inner pattern. */
function assignmentOperation(module: Module, node: Node): Node | null {
  let child = node;
  let parent = outerParent(module, node);
  while (parent !== null) {
    if (is.AssignmentExpression(parent) || is.ForOfStatement(parent) || is.ForInStatement(parent)) {
      return unwrapped(parent.left) === child ? parent : null;
    }
    if (is.UpdateExpression(parent)) return unwrapped(parent.argument) === child ? parent : null;
    if (is.Property(parent) && unwrapped(parent.value) !== child) return null;
    if (is.AssignmentPattern(parent) && unwrapped(parent.left) !== child) return null;
    if (!is.ArrayPattern(parent) && !is.ObjectPattern(parent) && !is.Property(parent)
      && !is.AssignmentPattern(parent) && !is.RestElement(parent)) return parent;
    child = parent;
    parent = outerParent(module, parent);
  }
  return null;
}

/** Wrappers that do not change which value an expression is. */
function isTransparent(node: Node): boolean {
  return is.ParenthesizedExpression(node)
    || is.TSNonNullExpression(node)
    || is.TSAsExpression(node)
    || is.TSSatisfiesExpression(node)
    || is.TSTypeAssertion(node)
    || is.ChainExpression(node);
}

/** The parent of `node`, past `(x)`, `x!`, `x as T` and `x?.` wrappers. */
function outerParent(module: Module, node: Node): Node | null {
  let parent = module.parentOf(node);
  while (parent !== null && isTransparent(parent)) parent = module.parentOf(parent);
  return parent;
}

/** `node` without its wrappers. */
function unwrapped(node: Node): Node {
  let current = node;
  while (isTransparent(current) && 'expression' in current) {
    current = (current as { expression: Node }).expression;
  }
  return current;
}

/**
 * The code that declares a binding. A parameter belongs to its function; the
 * name of a function or class declaration belongs to the code around it.
 */
export function declaringRunner(module: Module, binding: Binding): Node | null {
  const name = binding.declarations[0]!;
  const parent = module.parentOf(name);
  const namesItsParent = parent !== null
    && (is.Function(parent) || is.Class(parent))
    && (parent as { id?: Node | null }).id === name;
  return runnerOf(module, namesItsParent ? parent : name);
}

/**
 * The code whose run executes `node`: its nearest enclosing function, or an
 * instance field initializer (it runs at construction). Static fields and static
 * blocks run with the class, so they belong to the code around the class. Null at
 * module top level.
 */
export function runnerOf(module: Module, node: Node): Node | null {
  let child = node;
  let current = module.parentOf(node);
  while (current !== null) {
    if (is.Function(current)) return current;
    if (is.PropertyDefinition(current) && !current.static && current.value === child) return current;
    child = current;
    current = module.parentOf(current);
  }
  return null;
}
