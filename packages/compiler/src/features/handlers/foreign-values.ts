/**
 * Values made by code the compiler does not compile, and the names handed to that code.
 *
 * Foreign code is an installed package (`../decisions.md`, 2026-11-05), or code run from text
 * (`new Function(…)`, `eval`). A value it made can run it again without a call the compiler
 * sees: a getter, a setter, `valueOf` or `toString`, an iterator. That code may change state
 * where no snapshot sees it: in its closures or private fields (`createStore` from
 * `zustand/vanilla` keeps `count` in a closure), or in program data it was handed earlier
 * (`make(state)` returning an object whose getter changes `state.count`).
 *
 * So a call given such a value (`holdsForeignValue`) is never proven plain, never left to report
 * its own edits (`compiled-calls.ts`), and notifies its readers whatever its snapshot says
 * (`runtime/src/mutation.ts`, `observeMutation`; `wiki/compiler/handlers.md`, "State foreign
 * code keeps"). It also notifies the readers of each name that was handed to the code that made
 * the value (`foreignPartners`): that code may have kept it.
 *
 * Both answers follow names. A value that reaches compiled code another way, such as a field of
 * an object from an uncompiled module that the program never names, is found at the call that
 * made the object, which is observed like any foreign call.
 */
import type { Binding, Node } from 'yuku';
import { walk } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../../core/syntax';
import { importedDefinition } from '../../core/resolve';
import { importOf } from '../../core/resolve/exports';
import { variableDeclaration } from '../../core/graph/inputs';

const verdicts = new WeakMap<Binding, boolean>();
const partnerSets = new WeakMap<Binding, ReadonlySet<Binding>>();

/** Host globals that run code from text: what they make is foreign code. */
const CODE_FROM_TEXT = new Set(['Function', 'eval']);
/** Names for the global object itself: `window.Function` is `Function`. */
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self']);

/**
 * Whether `binding` holds a value foreign code made, or holds data a foreign value was stored
 * into:
 *
 * - a name imported from an uncompiled package (`import { store } from 'lib'`); a framework
 *   package is compiled code's partner, not one of these;
 * - a name given a value built from foreign code or from another such name, where it is
 *   declared or assigned (`createStore(…)`, `lib.store`, `new Function(…)(state)`, `make(state)`);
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
  return valuesOf(binding).some((value) => foreignExpression(binding, value))
    || storesInto(binding).some((value) => foreignExpression(binding, value));
}

/**
 * The names handed to the foreign code connected with `binding`: the arguments of the foreign
 * calls that made its value, of the calls made through it (`box.register(handler)`), and the
 * same for the names its value came from. Empty for a name that holds nothing foreign.
 */
export function foreignPartners(binding: Binding): ReadonlySet<Binding> {
  const known = partnerSets.get(binding);
  if (known !== undefined) return known;
  const partners = new Set<Binding>();
  partnerSets.set(binding, partners);
  if (!holdsForeignValue(binding)) return partners;

  const definition = importOf(binding) === undefined ? binding : importedDefinition(binding) ?? binding;
  const add = (from: Binding) => {
    if (from !== binding) partners.add(from);
  };
  for (const value of [...valuesOf(definition), ...storesInto(definition)]) {
    if (!foreignExpression(definition, value)) continue;
    for (const handed of handedNames(definition, value)) add(handed);
    const root = rootBinding(definition, value);
    if (root !== null && root !== definition) {
      for (const partner of foreignPartners(root)) add(partner);
    }
  }
  // Calls through the name itself: `make(state)`, `box.register(handler)`.
  for (const reference of definition.references) {
    if (reference.inTypePosition || reference.isWrite) continue;
    const call = callThrough(definition, reference.node);
    if (call === null) continue;
    for (const argument of call.arguments) {
      const handed = rootBinding(definition, argument);
      if (handed !== null) add(handed);
    }
  }
  return partners;
}

/**
 * Whether notifying a foreign name can reach a reader: it is read as data somewhere (a reader of
 * the value, or a root holding it), or program data was handed to its code (`foreignPartners`).
 * A foreign function only ever called, and given only literals (`changeCount('orchard', 1)`, a
 * server function), has neither: what it changes is out of every reader's reach.
 */
export function notifiable(binding: Binding): boolean {
  if (foreignPartners(binding).size > 0) return true;
  const definition = importOf(binding) === undefined ? binding : importedDefinition(binding) ?? binding;
  return [binding, definition].some((name) => name.references.some((reference) => {
    if (reference.inTypePosition || reference.isWrite) return false;
    const parent = name.file.parentOf(reference.node);
    return parent === null || !is.CallExpression(parent) || parent.callee !== reference.node;
  }));
}

/**
 * Whether the function's own code can run foreign code where no call of it shows: it names a
 * value foreign code made (`make(state).value`, a getter of what `make` returned), or runs code
 * from text. Its edits then cannot all be reported, and only its caller's snapshot sees them.
 */
export function usesForeignCode(module: Module, fn: Node): boolean {
  let found = false;
  visitForeign(module, fn, () => {
    found = true;
    return false;
  });
  return found;
}

/**
 * The names holding a foreign value that code names anywhere, its inline callbacks included:
 * `box` in `items.map((item) => item + box.value)`. A call naming one is a foreign call.
 */
export function foreignNamesIn(module: Module, code: Node): Binding[] {
  const names: Binding[] = [];
  visitForeign(module, code, (binding) => {
    if (binding !== null && !names.includes(binding)) names.push(binding);
    return true;
  });
  return names;
}

/**
 * Calls `found` for each foreign name in `code` (null: code from text), and in the program
 * functions `code` names, transitively: a helper calling a helper that reads a foreign getter
 * runs foreign code too. Stops when `found` returns false.
 */
function visitForeign(
  module: Module,
  code: Node,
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
      if (!is.Identifier(node)) return;
      const reference = module.referenceOf(node);
      if (reference === undefined || reference === null || reference.inTypePosition) return;
      const binding = reference.binding;
      const foreign = binding === null
        ? CODE_FROM_TEXT.has(node.name) || (GLOBAL_OBJECTS.has(node.name) && codeFromTextMember(module, node))
        : holdsForeignValue(binding);
      if (foreign && !found(binding)) {
        going = false;
        ctx.stop();
        return;
      }
      if (binding === null) return;
      const named = programFunction(binding);
      if (named === null || seen.has(named.fn)) return;
      seen.add(named.fn);
      if (!visitForeign(named.module, named.fn, found, seen)) {
        going = false;
        ctx.stop();
      }
    },
  });
  return going;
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
 * Whether `binding` can be named at `site` in the same file: declared at the file's top level,
 * or in a block, function or loop that encloses `site`. A foreign value's partner is read there
 * only when it can be (`foreign-uses.ts`, `handlers/mutations.ts`).
 */
export function visibleAt(binding: Binding, site: Node, module: Module): boolean {
  if (binding.file !== module) return false;
  const name = binding.declarations[0];
  if (name === undefined) return false;
  for (const ancestor of module.ancestors(name)) {
    if (is.Program(ancestor)) return true;
    if (is.BlockStatement(ancestor) || is.Function(ancestor) || is.ForStatement(ancestor) || is.ForInStatement(ancestor)
      || is.ForOfStatement(ancestor) || is.SwitchStatement(ancestor) || is.CatchClause(ancestor) || is.ClassBody(ancestor)) {
      // A function's own name is seen around it, its parameters inside it.
      if (is.FunctionDeclaration(ancestor) && ancestor.id === name) continue;
      return ancestor.start <= site.start && site.end <= ancestor.end;
    }
  }
  return false;
}

function codeFromTextMember(module: Module, root: Node): boolean {
  const parent = module.parentOf(root);
  return parent !== null && is.MemberExpression(parent) && parent.object === root && !parent.computed
    && is.Identifier(parent.property) && CODE_FROM_TEXT.has(parent.property.name);
}

/** What the name is given: its initializer, and the right side of each plain assignment. */
function valuesOf(binding: Binding): Node[] {
  const values: Node[] = [];
  const declarator = variableDeclaration(binding);
  if (declarator !== null && declarator.init !== null) values.push(declarator.init);
  for (const reference of binding.references) {
    if (!reference.isWrite) continue;
    const parent = binding.file.parentOf(reference.node);
    if (parent !== null && is.AssignmentExpression(parent) && parent.left === reference.node && parent.operator === '=') {
      values.push(parent.right);
    }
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

/** Whether `value` is built from foreign code: a foreign name, or code run from text. */
function foreignExpression(binding: Binding, value: Node): boolean {
  const root = rootName(value);
  if (root === null) return false;
  const named = binding.file.referenceOf(root)?.binding;
  if (named === undefined) return false;
  if (named === null) return CODE_FROM_TEXT.has(root.name) || globalCodeFromText(binding, root);
  return named !== binding && holdsForeignValue(named);
}

/** `window.Function(…)`, `globalThis.eval(…)`. */
function globalCodeFromText(binding: Binding, root: Extract<Node, { type: 'Identifier' }>): boolean {
  return GLOBAL_OBJECTS.has(root.name) && codeFromTextMember(binding.file, root);
}

/** The names among the arguments of every call on the way to `value`'s root. */
function handedNames(binding: Binding, value: Node): Binding[] {
  const handed: Binding[] = [];
  let node: Node | null = value;
  while (node !== null) {
    if (is.CallExpression(node) || is.NewExpression(node)) {
      for (const argument of node.arguments) {
        const named = rootBinding(binding, argument);
        if (named !== null) handed.push(named);
      }
    }
    node = inner(node);
  }
  return handed;
}

/** The program name `node` is built from, through members only: `state` in `state.items`. */
function rootBinding(binding: Binding, node: Node): Binding | null {
  let current: Node = node;
  while (is.MemberExpression(current) || is.ParenthesizedExpression(current) || is.TSNonNullExpression(current)
    || is.TSAsExpression(current) || is.ChainExpression(current) || is.SpreadElement(current)) {
    current = is.MemberExpression(current) ? current.object : is.SpreadElement(current) ? current.argument : current.expression;
  }
  if (!is.Identifier(current)) return null;
  return binding.file.referenceOf(current)?.binding ?? null;
}

/** The call `reference` is the callee or the receiver of: `make(…)`, `box.register(…)`. */
function callThrough(binding: Binding, reference: Node): Extract<Node, { type: 'CallExpression' }> | null {
  let node: Node = reference;
  let parent = binding.file.parentOf(node);
  while (parent !== null && is.MemberExpression(parent) && parent.object === node) {
    node = parent;
    parent = binding.file.parentOf(node);
  }
  return parent !== null && is.CallExpression(parent) && parent.callee === node ? parent : null;
}

/** One step toward the name a value is built from. */
function inner(node: Node): Node | null {
  if (is.CallExpression(node) || is.NewExpression(node)) return node.callee;
  if (is.MemberExpression(node)) return node.object;
  if (is.AwaitExpression(node)) return node.argument;
  if (is.ChainExpression(node) || is.ParenthesizedExpression(node) || is.TSNonNullExpression(node)
    || is.TSAsExpression(node) || is.TSSatisfiesExpression(node)) return node.expression;
  return null;
}

/** The name a value is built from: `createStore` in `createStore(…)`, `lib` in `lib.a.b()`. */
function rootName(expression: Node): Extract<Node, { type: 'Identifier' }> | null {
  let node: Node | null = expression;
  while (node !== null) {
    if (is.Identifier(node)) return node;
    node = inner(node);
  }
  return null;
}
