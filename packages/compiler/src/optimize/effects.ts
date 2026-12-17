/** Whether evaluating authored code can do more than read and create values. */
import type { Binding } from 'yuku';
import { walk, type Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../core/syntax';
import { importedDefinition } from '../core/resolve';
import { frameworkPackage, importedName } from '../core/resolve/exports';
import { methodFact, redefinedNames } from './method-facts';

/** Host functions that only compute from their arguments. */
const PURE_GLOBALS = new Set([
  'String', 'Number', 'Boolean', 'BigInt', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI',
]);
const PURE_NAMESPACES = new Set(['Math', 'JSON', 'Number', 'String', 'Intl']);
const PURE_MEMBERS = new Map([
  ['Object', new Set(['keys', 'values', 'entries', 'is', 'hasOwn', 'fromEntries'])],
  ['Array', new Set(['isArray', 'from', 'of'])],
  ['Date', new Set(['now', 'parse', 'UTC'])],
]);
const PURE_CONSTRUCTORS = new Set(['Date', 'Map', 'Set', 'WeakMap', 'WeakSet', 'RegExp', 'Array', 'Object']);

/**
 * Host globals whose values depend on nothing outside the program, except `Math.random`. "Changes
 * nothing" is not "gives the same result": `Date`, `window` and `Intl` edit nothing, yet give
 * another answer later or on another machine. The build-time run allows only these
 * (`features/delivery/run.ts`), and a cached row may read only these (`row-reuse.ts`).
 */
export const STABLE_GLOBALS: ReadonlySet<string> = new Set([
  'Array', 'BigInt', 'Boolean', 'Error', 'EvalError', 'JSON', 'Map', 'Math', 'Number', 'Object', 'RangeError',
  'ReferenceError', 'RegExp', 'Set', 'String', 'Symbol', 'SyntaxError', 'TypeError', 'URIError', 'WeakMap', 'WeakSet',
  'Infinity', 'NaN', 'undefined',
  'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'isFinite', 'isNaN', 'parseFloat', 'parseInt',
]);

export interface EffectOptions {
  /**
   * Also accept calls of the program's own functions whose bodies are effect-free.
   * Row reuse cannot: it skips the callback, and such a function's reads of
   * component state are not visible in the callback.
   */
  readonly ownFunctions?: boolean;
  /**
   * Also accept writes to plain names (`n++`, `total += row.price`). Such a write
   * stores a value and edits no object, and it reports itself. This answers "can this
   * edit an object?", not "does this change nothing?".
   */
  readonly nameWrites?: boolean;
  /** Also accept calls of host functions that edit nothing they are given (`callEditsNoArgument`). */
  readonly hostCalls?: boolean;
  /** Optional predicate identifying module-level immutable static data bindings (only read-only methods). */
  readonly isStaticData?: (binding: Binding) => boolean;
}

/** Whether `id` names a host global: nothing in the program declares it. */
function isGlobal(module: Module, id: Node): boolean {
  return is.Identifier(id) && module.referenceOf(id)?.binding === null;
}

/** Host functions that run other code but never edit an argument they are given. */
const NON_EDITING_GLOBALS = new Set([
  'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask',
  'requestAnimationFrame', 'cancelAnimationFrame', 'structuredClone', 'alert',
]);

/** The compiler's own intrinsics that read a value without editing it. */
const READING_INTRINSICS = new Set(['$track']);

/** `$track(source)`, as a global or imported from the framework under any local name. */
export function isReadingIntrinsic(module: Module, callee: Extract<Node, { type: 'Identifier' }>): boolean {
  const binding = module.referenceOf(callee)?.binding ?? null;
  if (binding === null) return READING_INTRINSICS.has(callee.name);
  return frameworkPackage(binding) !== null && READING_INTRINSICS.has(importedName(binding) ?? '');
}

/**
 * A callback passed to a timer runs later, on its own, and reports its own writes.
 * Only `structuredClone` and the like could call one during the call, and none do.
 */
export function runsDuringCall(call: Extract<Node, { type: 'CallExpression' }>): boolean {
  return !(is.Identifier(call.callee) && /^(setTimeout|setInterval|queueMicrotask|requestAnimationFrame)$/.test(call.callee.name));
}

/**
 * `clearInterval(timer)`, `console.log(row)`, `JSON.stringify(rows)`: the callee is a
 * host or framework function, so the value it receives cannot change through this call.
 */
export function callEditsNoArgument(module: Module, call: Extract<Node, { type: 'CallExpression' }>): boolean {
  const callee = call.callee;

  if (is.Identifier(callee)) {
    if (isReadingIntrinsic(module, callee)) return true;
    if (!isGlobal(module, callee)) return false;
    return PURE_GLOBALS.has(callee.name) || NON_EDITING_GLOBALS.has(callee.name);
  }

  if (!is.MemberExpression(callee) || callee.computed || !is.Identifier(callee.property)
    || !is.Identifier(callee.object) || !isGlobal(module, callee.object)) return false;

  const owner = callee.object.name;
  return owner === 'console' || PURE_NAMESPACES.has(owner) || PURE_MEMBERS.get(owner)?.has(callee.property.name) === true;
}

/** Host calls whose result holds the argument's own values (`Object.values(counters)[0]` is `counters.a`). */
const ARGUMENT_VALUE_MEMBERS = new Map([
  ['Object', new Set(['values', 'entries', 'fromEntries'])],
  ['Array', new Set(['from', 'of'])],
]);

/**
 * Whether `call` returns values its arguments hold, so that editing the result edits them: it
 * edits no argument itself (`callEditsNoArgument`), but what it returns is not a fresh value.
 */
export function returnsArgumentValues(module: Module, call: Extract<Node, { type: 'CallExpression' }>): boolean {
  const callee = call.callee;
  if (!is.MemberExpression(callee) || callee.computed || !is.Identifier(callee.property)
    || !is.Identifier(callee.object) || !isGlobal(module, callee.object)) return false;
  return ARGUMENT_VALUE_MEMBERS.get(callee.object.name)?.has(callee.property.name) === true;
}

/** The method's callback, read before the callback itself is judged. */
function methodCallIsPure(module: Module, call: Extract<Node, { type: 'CallExpression' }>, options: EffectOptions): boolean {
  const callee = call.callee;
  if (!is.MemberExpression(callee) || callee.computed || !is.Identifier(callee.property)) return false;

  const name = callee.property.name;
  if (is.Identifier(callee.object) && isGlobal(module, callee.object)) {
    const owner = callee.object.name;
    if (PURE_NAMESPACES.has(owner) || PURE_MEMBERS.get(owner)?.has(name) === true) return true;
  }

  if (options.isStaticData !== undefined && is.Identifier(callee.object)) {
    const binding = module.referenceOf(callee.object)?.binding;
    const def = binding == null ? null : importedDefinition(binding) ?? binding;
    if (def !== null && options.isStaticData(def)) {
      return call.arguments.every((argument) => !is.Function(argument) || effectFree(module, argument, options));
    }
  }

  const fact = methodFact(name);
  if (fact === undefined || fact.kind === 'edit' || redefinedNames(module).has(name)) return false;

  // A callback runs as part of the call, so it counts. Creating one elsewhere does not.
  return call.arguments.every((argument, index) => {
    if (is.Function(argument)) return effectFree(module, argument, options);
    return index !== fact.callback;
  });
}

/**
 * `items.includes(x)`, `items.reduce((a, b) => a + b, 0)`: a method the compiler
 * knows reads, with an inline callback that only computes. Such a call changes
 * nothing, so it never builds the value it reads, and that value does not wait for
 * it (`wiki/decisions.md`, 2026-11-05). The reference renderer follows this too.
 */
export function callOnlyReads(module: Module, call: Node): boolean {
  return is.CallExpression(call) && is.MemberExpression(call.callee) && methodCallIsPure(module, call, {});
}

/** Verdicts on the program's own functions, one table for each question asked. */
const ownFunctions = new WeakMap<Node, boolean>();
const ownFunctionsWritingNames = new WeakMap<Node, boolean>();

/** The function a plain call names, if the program declares it and never reassigns it. */
export function ownFunctionOf(module: Module, call: Extract<Node, { type: 'CallExpression' }>): { module: Module; fn: Node } | null {
  if (!is.Identifier(call.callee)) return null;

  const binding = module.referenceOf(call.callee)?.binding ?? null;
  if (binding === null) return null;

  const definition = importedDefinition(binding) ?? binding;
  if (definition.references.some((reference) => reference.isWrite)) return null;

  const name = definition.declarations[0];
  if (name === undefined) return null;

  const parent = definition.file.parentOf(name);
  if (parent !== null && is.FunctionDeclaration(parent) && parent.id === name) {
    return { module: definition.file, fn: parent };
  }
  if (parent !== null && is.VariableDeclarator(parent) && parent.id === name && parent.init !== null && is.Function(parent.init)) {
    return { module: definition.file, fn: parent.init };
  }
  return null;
}

const ownFunctionsStatic = new WeakMap<Function, WeakMap<Node, boolean>>();

/** A call of a function declared in the program whose own body is effect-free. */
function ownFunctionIsPure(module: Module, call: Extract<Node, { type: 'CallExpression' }>, options: EffectOptions): boolean {
  const own = ownFunctionOf(module, call);
  if (own === null) return false;

  let verdicts: WeakMap<Node, boolean>;
  if (options.isStaticData !== undefined) {
    let table = ownFunctionsStatic.get(options.isStaticData);
    if (table === undefined) {
      table = new WeakMap();
      ownFunctionsStatic.set(options.isStaticData, table);
    }
    verdicts = table;
  } else {
    verdicts = options.nameWrites === true ? ownFunctionsWritingNames : ownFunctions;
  }
  const known = verdicts.get(own.fn);
  if (known !== undefined) return known;

  // A recursive call is judged by the rest of the body.
  verdicts.set(own.fn, true);
  const pure = effectFree(own.module, own.fn, options);
  verdicts.set(own.fn, pure);
  return pure;
}

/** `selected = id` or `selected = null`: no conversion, member read or call that could run authored code. */
function storesToName(node: Node): boolean {
  return is.AssignmentExpression(node) && node.operator === '=' && is.Identifier(node.left)
    && (is.Identifier(node.right) || is.Literal(node.right));
}

/**
 * `select(row.id)`, with `const select = (id) => { selected = id; }`: the program's own
 * function, whose whole body stores what it was given in plain names. It edits no object,
 * whatever it receives, and those stores report themselves. A body that does more can run
 * authored code on what it receives (`rows.slice(start)` converts `start`), so it does not
 * count, even if it looks effect-free.
 */
export function callOnlyStoresNames(module: Module, call: Extract<Node, { type: 'CallExpression' }>): boolean {
  if (call.optional || !call.arguments.every((argument) => !is.SpreadElement(argument) && effectFree(module, argument))) return false;

  const fn = ownFunctionOf(module, call)?.fn;
  if (fn === undefined || !is.Function(fn) || fn.async || fn.generator || fn.body === null) return false;
  if (!fn.params.every((param) => is.Identifier(param))) return false;

  if (!is.BlockStatement(fn.body)) return storesToName(fn.body);
  return fn.body.body.every((statement) => is.ExpressionStatement(statement) && storesToName(statement.expression));
}

function callIsPure(module: Module, call: Extract<Node, { type: 'CallExpression' }>, options: EffectOptions): boolean {
  if (is.Identifier(call.callee) && isGlobal(module, call.callee) && PURE_GLOBALS.has(call.callee.name)) return true;
  if (methodCallIsPure(module, call, options)) return true;
  if (options.hostCalls === true && callEditsNoArgument(module, call)) {
    return call.arguments.every((argument) => !is.Function(argument) || !runsDuringCall(call) || effectFree(module, argument, options));
  }
  return options.ownFunctions === true && ownFunctionIsPure(module, call, options);
}

/** `new Map(entries)`, `new Array(count)`, `new Intl.NumberFormat(locale)`: a host constructor that edits nothing it is given. */
export function constructsPure(module: Module, node: Extract<Node, { type: 'NewExpression' }>): boolean {
  const callee = node.callee;
  if (is.Identifier(callee)) return isGlobal(module, callee) && PURE_CONSTRUCTORS.has(callee.name);
  return is.MemberExpression(callee) && is.Identifier(callee.object) && isGlobal(module, callee.object)
    && callee.object.name === 'Intl';
}

/**
 * Evaluating `root` (an expression, or running a function's body) stores nothing
 * outside its own locals, deletes nothing, and does not suspend. It may call what
 * the compiler knows only reads: the methods in `method-facts.ts`, pure host
 * functions, and, with `ownFunctions`, the program's own effect-free functions.
 * With `nameWrites` it may also store to plain names outside its locals.
 */
export function effectFree(module: Module, root: Node, options: EffectOptions = {}): boolean {
  if (is.Function(root) && (root.async || root.generator)) return false;

  const local = (target: Node): boolean => {
    if (!is.Identifier(target)) return false;
    if (options.nameWrites === true) return true;
    const declaration = module.referenceOf(target)?.binding?.declarations[0];
    return declaration !== undefined && declaration.start >= root.start && declaration.end <= root.end;
  };

  let free = true;
  walk(root, {
    enter: (node, ctx) => {
      if (node !== root && is.Function(node)) {
        ctx.skip();
        return;
      }

      const effect = (is.CallExpression(node) && !callIsPure(module, node, options))
        || (is.NewExpression(node) && !constructsPure(module, node))
        || is.TaggedTemplateExpression(node) || is.ImportExpression(node) || is.AwaitExpression(node)
        || is.YieldExpression(node) || is.Class(node)
        || (is.UnaryExpression(node) && node.operator === 'delete')
        || (is.AssignmentExpression(node) && !local(node.left))
        || (is.UpdateExpression(node) && !local(node.argument));

      if (effect) {
        free = false;
        ctx.stop();
      }
    },
  });
  return free;
}
