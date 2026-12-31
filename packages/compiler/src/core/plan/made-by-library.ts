/**
 * Which names hold an object with a life of its own that code outside the program made: `const world = new THREE.Scene()`
 * (`wiki/compiler/state-and-derived.md`, "What a library made").
 *
 * What such an object is made from holds the other object itself, so an edit inside that one is there already, and nothing
 * has to be made again for it.
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import { certainlyForeign, hostSteps, programFunctionOf } from '../../features/handlers/foreign-values';
import type { BindingNode } from '../graph';
import { variableDeclaration } from '../graph/inputs';
import { runnerOf } from '../resolve';
import { importOf } from '../resolve/exports';
import { findAll, isNamed, type Module } from '../syntax';
import { unwrap } from './jsx';

/** Methods of a list that change nothing of it, nor give the list itself. */
const LOOKING = new Set([
  'at', 'entries', 'every', 'filter', 'find', 'findIndex', 'findLast', 'flatMap', 'forEach', 'includes', 'indexOf', 'keys', 'map', 'reduce',
  'slice', 'some', 'values',
]);

/**
 * `const world = new THREE.Scene()`, never assigned again. Also one that a function of the program makes and gives,
 * `const clouds = cloudPaint()`.
 */
export function madeByLibrary({ binding }: BindingNode): boolean {
  return new Look(false).isObject(binding);
}

/**
 * Whether `step` counts what it reads of this name, or builds there, only by which object it is. Besides what `madeByLibrary`
 * tells:
 * - a list or an object of the program that has only such objects, and that the program itself never changes: `const lamps =
 *   [new Lamp(), new Lamp()]`;
 * - in a statement, also what a function of the library gave: `const pin = L.marker(place); layer.addLayer(pin);`. The statement
 *   puts one into the other. In a value (`const total = d3.sum(numbers)`) such a thing may be plain data, which it is worked out
 *   from.
 */
export function countsAsObject({ binding }: BindingNode, step: Node): boolean {
  const look = new Look(!is.VariableDeclarator(step));
  return look.isObject(binding) || look.isListOf(binding);
}

/** One question. Names and functions being decided are remembered, since a function may call itself. */
class Look {
  private readonly deciding = new Set<Node | Binding>();

  constructor(
    /** What a library's function gave counts too. */
    private readonly given: boolean,
  ) {}

  isObject(binding: Binding): boolean {
    const init = this.onlyValue(binding);
    return init !== null && this.once(binding, () => this.gives(binding.file, init));
  }

  /** `const lamps = [lamp, new Lamp()]`, which is only looked through. */
  isListOf(binding: Binding): boolean {
    const init = this.onlyValue(binding);
    if (init === null) return false;
    const declaration = binding.file.parentOf(binding.file.parentOf(variableDeclaration(binding)!)!);
    // Another file may change it.
    if (is.ExportNamedDeclaration(declaration)) return false;
    return this.givesList(binding.file, unwrapped(init))
      && binding.references.every((reference) => reference.inTypePosition || isLookedThrough(reference.file, reference.node));
  }

  /** What the name holds from its declaration on. */
  private onlyValue(binding: Binding): Node | null {
    const declarator = variableDeclaration(binding);
    if (declarator === null || !is.Identifier(declarator.id) || declarator.init === null) return null;
    return binding.references.some((reference) => reference.isWrite) ? null : declarator.init;
  }

  /** Whether `value` can only be a library's object. */
  private gives(module: Module, value: Node): boolean {
    const given = unwrapped(value);
    if (is.NewExpression(given)) return certainlyForeign(module, given);
    if (is.ConditionalExpression(given)) return this.gives(module, given.consequent) && this.gives(module, given.alternate);
    if (is.Identifier(given)) {
      const binding = module.referenceOf(given)?.binding;
      return binding != null && this.isObject(binding);
    }
    if (!is.CallExpression(given)) return false;
    const called = programFunctionOf(module, given.callee);
    if (called === null) return this.given && isLibrarys(module, given.callee);
    return this.returnsOnly(called.module, called.fn);
  }

  /** Whether all that the function returns is such an object. */
  private returnsOnly(module: Module, fn: Node): boolean {
    if (!is.Function(fn) || fn.async || fn.generator || fn.body === null) return false;
    const returned = is.BlockStatement(fn.body)
      ? findAll(fn.body, 'ReturnStatement').filter((statement) => runnerOf(module, statement) === fn).map((statement) => statement.argument)
      : [fn.body as Node];
    return returned.length > 0 && this.once(fn, () => returned.every((one) => one !== null && this.gives(module, one)));
  }

  private givesList(module: Module, value: Node): boolean {
    const each = (one: Node): boolean => {
      const inside = is.SpreadElement(one) ? null : unwrapped(one);
      return inside !== null && (this.gives(module, inside) || this.givesList(module, inside));
    };
    if (is.ArrayExpression(value)) return value.elements.length > 0 && value.elements.every((element) => element !== null && each(element));
    if (is.ObjectExpression(value)) {
      return value.properties.length > 0
        && value.properties.every((property) => is.Property(property) && property.kind === 'init' && !property.method && each(property.value));
    }
    if (!is.CallExpression(value)) return false;
    // `colors.map((color) => new Lamp(color))`, `Array.from({ length: 9 }, () => new Lamp())`.
    const callee = unwrapped(value.callee);
    const maker = value.arguments.map((argument) => unwrapped(argument)).find((argument) => is.Function(argument));
    return maker !== undefined && is.MemberExpression(callee) && !callee.computed
      && (isNamed(callee.property, 'map') || hostSteps(module, callee)?.join('.') === 'Array.from')
      && this.returnsOnly(module, maker);
  }

  /** `decide()`, or false where the answer would hang on itself. */
  private once(subject: Node | Binding, decide: () => boolean): boolean {
    if (this.deciding.has(subject)) return false;
    this.deciding.add(subject);
    const verdict = decide();
    this.deciding.delete(subject);
    return verdict;
  }
}

/** Whether a function is a library's own (`L.marker`, `make`), and not a method of an object it made (`table.shown`). */
function isLibrarys(module: Module, callee: Node): boolean {
  if (!certainlyForeign(module, callee)) return false;
  let root = unwrapped(callee);
  while (is.MemberExpression(root)) root = unwrapped(root.object);
  if (!is.Identifier(root)) return false;
  const binding = module.referenceOf(root)?.binding;
  if (binding == null || importOf(binding) !== undefined) return true;
  // Code made from text: `const lib = new Function(source)()`.
  const init = variableDeclaration(binding)?.init;
  return init != null && findAll(init, 'NewExpression').some((made) => isNamed(made.callee, 'Function'));
}

/** Whether the list, or the object, that stands at `name` is only looked through there, and gets no second name. */
function isLookedThrough(module: Module, name: Node): boolean {
  const user = module.parentOf(name);
  if (is.ForOfStatement(user)) return user.right === name;
  if (is.SpreadElement(user)) return true;
  // The library may keep the list, and puts nothing else in it.
  if (is.CallExpression(user) || is.NewExpression(user)) return user.callee !== name && certainlyForeign(module, user.callee);
  if (!is.MemberExpression(user) || user.object !== name) return false;

  let member: Node = user;
  let use = module.parentOf(member);
  while (is.TSNonNullExpression(use)) {
    member = use;
    use = module.parentOf(use);
  }
  if (is.CallExpression(use) && use.callee === member) {
    return !user.computed && is.Identifier(user.property) && LOOKING.has(user.property.name);
  }
  if (is.AssignmentExpression(use)) return use.left !== member;
  if (is.UnaryExpression(use)) return use.operator !== 'delete';
  if (is.Property(use)) return !is.ObjectPattern(module.parentOf(use));
  return !is.UpdateExpression(use) && !is.ArrayPattern(use) && !is.AssignmentPattern(use) && !is.RestElement(use)
    && !((is.ForOfStatement(use) || is.ForInStatement(use)) && use.left === member);
}

function unwrapped(node: Node): Node {
  return unwrap(node as never) as Node;
}
