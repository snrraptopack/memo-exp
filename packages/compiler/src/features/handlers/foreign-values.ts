/**
 * Where a program may run foreign code without a call the compiler can see.
 *
 * Foreign code is any the compiler does not compile: an installed package (`../decisions.md`,
 * 2026-11-05), code run from text (`new Function(…)`, `eval`), or a global that a browser or an
 * engine does not define (`host-globals.ts`), which a third-party script put there. A value it
 * made can run it again with no call: a getter, a setter, `valueOf` or `toString`, an iterator.
 * That code may change state in its closures, or program data it was handed earlier.
 *
 * The compiler answers one question here, conservatively: may this code run foreign code, or
 * may this name hold a value foreign code made? The runtime does the rest. Data handed to a
 * foreign call is remembered, and wherever foreign code may run, that data counts as changed
 * (`runtime/src/mutation.ts`, `observeMutation`'s `foreign`), whatever name the program reaches
 * it by. So a call that may run foreign code is observed and says so (`mutations.ts`), is never
 * lowered to a plain read (`optimize/methods.ts`), never a proven helper (`optimize/helpers.ts`)
 * and never self-reporting (`compiled-calls.ts`). A read of a foreign value that is no call
 * (`box.value`, `'a' + box`, `for (… of steps)`) is observed where it is (`foreign-uses.ts`).
 *
 * "Conservatively": a value counts as foreign when its expression names foreign code anywhere,
 * not only at its root (`{ items: [make(counter)] }`), and so does a name given one by any
 * assignment, store, loop, catch or callback parameter foreign code calls.
 */
import type { Binding, Node } from 'yuku';
import { walk } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../../core/syntax';
import { importedDefinition } from '../../core/resolve';
import { importOf } from '../../core/resolve/exports';
import { variableDeclaration } from '../../core/graph/inputs';
import { isHostGlobal } from './host-globals';

const verdicts = new WeakMap<Binding, boolean>();

/** Host globals that run code from text: what they make is foreign code. */
const CODE_FROM_TEXT = new Set(['Function', 'eval']);
/** Names for the global object itself: `window.makeBox` is the global `makeBox`. */
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self']);

/**
 * Whether `binding` may hold a value foreign code made, or data one was stored into:
 *
 * - a name imported from an uncompiled package (`import { store } from 'lib'`); a framework
 *   package is compiled code's partner, not one of these;
 * - a name given a foreign value anywhere: its initializer, an assignment, a `for … of` over
 *   one, a `catch` around foreign code, a parameter of a callback foreign code calls
 *   (`lib.on('change', (item) => …)`);
 * - a name whose data a foreign value is stored into (`state.box = make(state)`,
 *   `state.items.push(lib.item())`).
 */
export function holdsForeignValue(binding: Binding): boolean {
  const known = verdicts.get(binding);
  if (known !== undefined) return known;
  // A cycle (`let a = b; let b = a`) holds nothing foreign.
  verdicts.set(binding, false);
  const verdict = decide(binding);
  verdicts.set(binding, verdict);
  return verdict;
}

function decide(binding: Binding): boolean {
  const imported = importOf(binding);
  if (imported !== undefined) {
    if (imported.typeOnly) return false;
    if (imported.resolvedFile === null) return !imported.specifier.startsWith('@auwla/');
    const definition = importedDefinition(binding);
    return definition !== null && holdsForeignValue(definition);
  }
  const module = binding.file;
  return valuesOf(binding).some((value) => mayBeForeign(module, value))
    || storesInto(binding).some((value) => mayBeForeign(module, value))
    || givenByForeignCode(binding);
}

/**
 * Whether evaluating `expression` may give a value foreign code made. Any part may: an element of
 * an array literal, a property of an object literal, a branch of `?:`, the result of a call of a
 * foreign function, of a program function using foreign code, or of any call given a foreign
 * value (`Array.from(steps)`, `wrap(box)`).
 */
export function mayBeForeign(module: Module, expression: Node): boolean {
  if (is.Identifier(expression)) return foreignName(module, expression);
  if (is.MemberExpression(expression)) {
    return mayBeForeign(module, expression.object) || foreignGlobalMember(module, expression);
  }
  if (is.CallExpression(expression) || is.NewExpression(expression)) {
    if (expression.arguments.some((argument) => mayBeForeign(module, argument))) return true;
    const callee = expression.callee;
    if (is.Identifier(callee)) {
      const named = programFunctionOf(module, callee);
      if (named !== null) return usesForeignCode(named.module, named.fn);
    }
    return mayBeForeign(module, callee);
  }
  if (is.ObjectExpression(expression)) {
    return expression.properties.some((property) => is.SpreadElement(property)
      ? mayBeForeign(module, property.argument)
      : !is.Function(property.value) && mayBeForeign(module, property.value as Node));
  }
  if (is.ArrayExpression(expression)) {
    return expression.elements.some((element) => element !== null && mayBeForeign(module, element));
  }
  if (is.SpreadElement(expression) || is.AwaitExpression(expression)) return mayBeForeign(module, expression.argument);
  if (is.ConditionalExpression(expression)) {
    return mayBeForeign(module, expression.consequent) || mayBeForeign(module, expression.alternate);
  }
  if (is.LogicalExpression(expression)) return mayBeForeign(module, expression.left) || mayBeForeign(module, expression.right);
  if (is.SequenceExpression(expression)) return mayBeForeign(module, expression.expressions.at(-1)!);
  if (is.AssignmentExpression(expression)) return mayBeForeign(module, expression.right);
  if (is.TaggedTemplateExpression(expression)) {
    return mayBeForeign(module, expression.tag) || expression.quasi.expressions.some((part) => mayBeForeign(module, part));
  }
  if (is.ParenthesizedExpression(expression) || is.TSNonNullExpression(expression) || is.TSAsExpression(expression)
    || is.TSSatisfiesExpression(expression) || is.ChainExpression(expression)) {
    return mayBeForeign(module, expression.expression);
  }
  // Literals, templates, operators, functions and classes give primitives or the program's own values.
  return false;
}

/**
 * Whether code may run foreign code where no call of it shows: it names a value foreign code
 * made, a global other code defined, code run from text, or a program function that does,
 * transitively. Such code cannot report every edit itself, so its caller observes it.
 */
export function usesForeignCode(module: Module, code: Node): boolean {
  const cached = usesVerdicts.get(code);
  if (cached !== undefined) return cached;
  // A function calling itself uses what the rest of it uses.
  usesVerdicts.set(code, false);
  let found = false;
  visitForeign(module, code, true, () => {
    found = true;
    return false;
  });
  usesVerdicts.set(code, found);
  return found;
}

const usesVerdicts = new WeakMap<Node, boolean>();

/**
 * The program names in `code` itself that may hold a foreign value (`box` in
 * `items.map((item) => item + box.value)`). They are where the code stands, so an observation
 * placed there reads the same bindings (`mutations.ts`).
 */
export function foreignNamesIn(module: Module, code: Node): Binding[] {
  const names: Binding[] = [];
  visitForeign(module, code, false, (binding) => {
    // A name declared inside the code (a callback's parameter) does not exist where it stands.
    const declared = binding?.declarations[0];
    const inside = declared !== undefined && code.start <= declared.start && declared.end <= code.end;
    if (binding !== null && !inside && !names.includes(binding)) names.push(binding);
    return true;
  });
  return names;
}

/** A call of a foreign function, not a program one: it hands foreign code what it is given. */
export function callsForeignFunction(module: Module, operation: Node): boolean {
  if (!is.CallExpression(operation) && !is.NewExpression(operation)) return false;
  const callee = operation.callee;
  if (is.Identifier(callee) && programFunctionOf(module, callee) !== null) return false;
  return mayBeForeign(module, callee);
}

/** Whether every use of `binding` in `code` is the callee of a call: a function only called there. */
export function onlyCalled(module: Module, code: Node, binding: Binding): boolean {
  let only = true;
  walk(code, {
    enter: (node, ctx) => {
      if (!is.Identifier(node) || module.referenceOf(node)?.binding !== binding) return;
      const parent = module.parentOf(node);
      if (parent === null || !(is.CallExpression(parent) || is.NewExpression(parent)) || parent.callee !== node) {
        only = false;
        ctx.stop();
      }
    },
  });
  return only;
}

/**
 * The program names a call hands over: in its arguments, inside literals too (`init({ state })`),
 * not inside a callback, whose own code is the program's.
 */
export function handedNames(module: Module, call: Node): Binding[] {
  if (!is.CallExpression(call) && !is.NewExpression(call)) return [];
  const names: Binding[] = [];
  for (const argument of call.arguments) {
    walk(argument, {
      enter: (node, ctx) => {
        if (is.Function(node) || is.ClassExpression(node)) {
          ctx.skip();
          return;
        }
        if (!is.Identifier(node)) return;
        const reference = module.referenceOf(node);
        const binding = reference?.binding;
        if (reference === undefined || reference === null || reference.inTypePosition || binding === null || binding === undefined) return;
        if (!names.includes(binding)) names.push(binding);
      },
    });
  }
  return names;
}

/**
 * Whether the identifier names something foreign: a name holding a foreign value, or a global no
 * host defines, or code from text.
 */
function foreignName(module: Module, identifier: Extract<Node, { type: 'Identifier' }>): boolean {
  const reference = module.referenceOf(identifier);
  if (reference === undefined || reference === null || reference.inTypePosition) return false;
  if (reference.binding !== null) return holdsForeignValue(reference.binding);
  return foreignGlobal(module, identifier.name);
}

/** `window.makeBox`, `globalThis.$`: a global no host defines, through the global object. */
function foreignGlobalMember(module: Module, member: Extract<Node, { type: 'MemberExpression' }>): boolean {
  if (!is.Identifier(member.object) || !GLOBAL_OBJECTS.has(member.object.name)) return false;
  if (module.referenceOf(member.object)?.binding !== null) return false;
  if (member.computed) return !is.Literal(member.property) || typeof member.property.value !== 'string'
    || foreignGlobal(module, member.property.value);
  return is.Identifier(member.property) && foreignGlobal(module, member.property.name);
}

/**
 * A global no host defines (`host-globals.ts`), or one that runs code from text. A global the
 * module itself writes holds what it writes: foreign only if that is.
 */
function foreignGlobal(module: Module, name: string): boolean {
  if (CODE_FROM_TEXT.has(name)) return true;
  if (isHostGlobal(name)) return false;
  let known = globalVerdicts.get(module);
  if (known === undefined) {
    known = new Map();
    globalVerdicts.set(module, known);
  }
  const cached = known.get(name);
  if (cached !== undefined) return cached;
  // A write naming the global itself (`count = count + 1`) holds what it held.
  known.set(name, false);
  const written = globalWrites(module, name);
  const verdict = written === null || written.some((value) => mayBeForeign(module, value));
  known.set(name, verdict);
  return verdict;
}

const globalVerdicts = new WeakMap<Module, Map<string, boolean>>();

/** The values a module stores into a global (`count = 1`, `window.count = 1`), or null if none. */
function globalWrites(module: Module, name: string): Node[] | null {
  const values: Node[] = [];
  walk(module.program, {
    enter: (node) => {
      if (!is.AssignmentExpression(node)) return;
      const left = node.left;
      const writes = (is.Identifier(left) && left.name === name && module.referenceOf(left)?.binding === null)
        || (is.MemberExpression(left) && !left.computed && is.Identifier(left.object) && GLOBAL_OBJECTS.has(left.object.name)
          && module.referenceOf(left.object)?.binding === null && is.Identifier(left.property) && left.property.name === name);
      if (writes) values.push(node.right);
    },
  });
  return values.length === 0 ? null : values;
}

/**
 * Calls `found` for each foreign name in `code` (null: a foreign global or code from text), and,
 * when `transitive`, in the program functions `code` names. Stops when `found` returns false.
 */
function visitForeign(
  module: Module,
  code: Node,
  transitive: boolean,
  found: (binding: Binding | null) => boolean,
  seen = new Set<Node>([code]),
): boolean {
  let going = true;
  walk(code, {
    enter: (node, ctx) => {
      if (!going) {
        ctx.stop();
        return;
      }
      if (is.MemberExpression(node) && foreignGlobalMember(module, node)) {
        if (!found(null)) going = false;
        return;
      }
      if (!is.Identifier(node)) return;
      const reference = module.referenceOf(node);
      if (reference === undefined || reference === null || reference.inTypePosition) return;
      const binding = reference.binding;
      const foreign = binding === null ? foreignGlobal(module, node.name) : !reference.isWrite && holdsForeignValue(binding);
      if (foreign && !found(binding)) {
        going = false;
        ctx.stop();
        return;
      }
      if (!transitive || binding === null) return;
      const named = programFunction(binding);
      if (named === null || seen.has(named.fn)) return;
      seen.add(named.fn);
      if (!visitForeign(named.module, named.fn, true, found, seen)) {
        going = false;
        ctx.stop();
      }
    },
  });
  return going;
}

function programFunctionOf(module: Module, identifier: Node): { readonly module: Module; readonly fn: Node } | null {
  const binding = module.referenceOf(identifier)?.binding;
  return binding === undefined || binding === null ? null : programFunction(binding);
}

/** The program function a name declares: `function f() {}` or `const f = () => …`, imported or not. */
function programFunction(binding: Binding): { readonly module: Module; readonly fn: Node } | null {
  const definition = importOf(binding) === undefined ? binding : importedDefinition(binding);
  if (definition === null) return null;
  const name = definition.declarations[0];
  if (name === undefined) return null;
  const parent = definition.file.parentOf(name);
  if (parent !== null && is.FunctionDeclaration(parent) && parent.id === name) return { module: definition.file, fn: parent };
  const declarator = variableDeclaration(definition);
  if (declarator !== null && declarator.id === name && declarator.init !== null && is.Function(declarator.init)) {
    return { module: definition.file, fn: declarator.init };
  }
  return null;
}

/**
 * What the name is given: its initializer, each assignment's right side, and the list a
 * `for … of` declaring it iterates.
 */
function valuesOf(binding: Binding): Node[] {
  const values: Node[] = [];
  const module = binding.file;
  const declarator = variableDeclaration(binding);
  if (declarator !== null) {
    if (declarator.init !== null) values.push(declarator.init);
    const declaration = module.parentOf(declarator);
    const loop = declaration === null ? null : module.parentOf(declaration);
    if (loop !== null && is.ForOfStatement(loop) && loop.left === declaration) values.push(loop.right);
  }
  for (const reference of binding.references) {
    if (!reference.isWrite) continue;
    const parent = module.parentOf(reference.node);
    if (parent !== null && is.AssignmentExpression(parent) && parent.left === reference.node) values.push(parent.right);
    if (parent !== null && is.ForOfStatement(parent) && parent.left === reference.node) values.push(parent.right);
  }
  return values;
}

/**
 * Values stored into the name's data: the right side of `name.a.b = value`, and the arguments of
 * a method called on it (`name.items.push(value)`, `name.map.set(key, value)`), which may keep them.
 */
function storesInto(binding: Binding): Node[] {
  const stored: Node[] = [];
  for (const reference of binding.references) {
    if (reference.inTypePosition || reference.isWrite) continue;
    let node: Node = reference.node;
    let parent = binding.file.parentOf(node);
    while (parent !== null && is.MemberExpression(parent) && parent.object === node) {
      node = parent;
      parent = binding.file.parentOf(node);
    }
    if (node === reference.node || parent === null) continue;
    if (is.AssignmentExpression(parent) && parent.left === node) stored.push(parent.right);
    if (is.CallExpression(parent) && parent.callee === node) stored.push(...parent.arguments);
  }
  return stored;
}

/**
 * A parameter of a function foreign code calls (an argument of a call whose callee may be
 * foreign: `lib.on('x', (item) => …)`, `promise.then((value) => …)` on a foreign promise), or
 * the binding of a `catch` whose `try` may run foreign code: foreign code supplies its value.
 */
function givenByForeignCode(binding: Binding): boolean {
  const module = binding.file;
  const name = binding.declarations[0];
  if (name === undefined) return false;
  for (const ancestor of module.ancestors(name)) {
    if (is.CatchClause(ancestor)) {
      const handler = ancestor;
      const statement = module.parentOf(handler);
      return statement !== null && is.TryStatement(statement) && usesForeignCode(module, statement.block);
    }
    if (is.Function(ancestor)) {
      if (!ancestor.params.some((param) => param.start <= name.start && name.end <= param.end)) return false;
      const call = module.parentOf(ancestor);
      if (call === null || !(is.CallExpression(call) || is.NewExpression(call)) || !call.arguments.includes(ancestor as never)) return false;
      const callee = call.callee;
      if (is.Identifier(callee) && programFunctionOf(module, callee) !== null) return false;
      return mayBeForeign(module, callee);
    }
  }
  return false;
}
