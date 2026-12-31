/**
 * Functions that keep their values to themselves (`wiki/compiler/state-and-derived.md`, "What a function keeps to itself").
 *
 *     function openScene(canvas) {
 *       const places = new Float32Array(1200);
 *       let count = 0;
 *       renderer.setAnimationLoop(() => { places[0] += 1; … });
 *       return { set(wanted) { count = wanted.count; }, close() { renderer.dispose(); } };
 *     }
 *
 * What such a function returns can be called, but it gives nothing back. So nothing on a page can show `places` or `count`,
 * and nobody has to be told of them: the function stays the JavaScript that was written. Physics, a game, an editor and a
 * chart are written so, and change thousands of values in each frame.
 *
 * It is one that keeps all of them inside or none. `keepsInside` holds when:
 *
 * - all it returns is nothing, a function that gives nothing back, or an object of such functions;
 * - no value of its own is given to code outside it: stored there, thrown, or handed to a function of the program, which may
 *   keep it. Numbers and texts are only copies. A package or the browser may have it, since what a page shows of a package's
 *   object is looked at anew whenever a callback ends (`leaveCallback`);
 * - each function it returns does something to it, or has no use for what changes in it. A function that only reads, and
 *   tells the world (`apply() { document.title = title; }`), is one that an effect calls to have it told again.
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import { methodFact } from '../../optimize/method-facts';
import type { BindingNode, SemanticGraph } from '../graph';
import { variableDeclaration } from '../graph/inputs';
import { dataApi, internalSourceCall } from '../graph/data-calls';
import { importedDefinition, isParameter, runnerOf } from '../resolve';
import { lifecycleKind } from '../resolve/ambient';
import type { FunctionNode } from '../resolve/functions';
import { findAll, type Module } from '../syntax';
import { callsHostCode, certainlyForeign, hostSteps, programFunctionOf } from './foreign-reads';
import { unwrap } from './jsx';
import { alwaysPrimitive } from './template';

type Call = Extract<Node, { type: 'CallExpression' | 'NewExpression' }>;

const FUNCTIONS = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'] as const;
/** Of the browser: these give nothing back, and end what was begun with a number. */
const ENDINGS = new Set(['cancelAnimationFrame', 'clearTimeout', 'clearInterval', 'cancelIdleCallback']);
/** Of the browser: these call what they are given, and have no use for what it returns. */
const LISTENING = new Set(['addEventListener', 'removeEventListener']);
const TIMERS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask', 'requestIdleCallback']);
/** Of the browser: these store what they are given into their first argument. */
const STORING = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf', 'set']);
/** Of the browser: these hold values, and nothing else. */
const CONTAINERS = /^(?:Map|Set|WeakMap|WeakSet|Array|(?:Uint|Int|Float|BigInt|BigUint)\d+(?:Clamped)?Array)$/;
const NUMBERS = /^\w+\d+(?:Clamped)?Array$/;

/** Of a list: these give a new list. */
const LISTING = new Set(['map', 'filter', 'slice', 'flatMap', 'toSorted', 'toReversed']);

/** One program's functions, and what was found out about each. */
interface Program {
  readonly graph: SemanticGraph;
  readonly components: ReadonlySet<Node>;
  readonly verdicts: Map<Node, Keeping | null>;
}

/** The program that a module was last planned in. A dev server plans a file again beside others that have changed. */
const programs = new WeakMap<Module, Program>();

/** Called once as a program's planning begins, before anything is asked of its functions. */
export function beginKeeping(graph: SemanticGraph, components: ReadonlySet<Node>): void {
  const program: Program = { graph, components, verdicts: new Map() };
  for (const entry of graph.resolved.modules) programs.set(entry.module, program);
}

function keepingOf(module: Module, fn: Node): Keeping | null {
  const program = programs.get(module);
  if (program === undefined) return null;
  let verdict = program.verdicts.get(fn);
  if (verdict === undefined) {
    const keeping = is.Function(fn) ? new Keeping(module, fn as FunctionNode, program.components, program.graph) : null;
    verdict = keeping?.holds() === true ? keeping : null;
    program.verdicts.set(fn, verdict);
  }
  return verdict;
}

/** Whether nothing outside `fn` can ever have or show a value that `fn` declares. */
export function keepsInside(module: Module, fn: Node): boolean {
  return keepingOf(module, fn) !== null;
}

/**
 * Whether a change of `binding` or of the container it holds is nobody's business: it is a name of a function that keeps its
 * values inside. An object in the container may still be somebody else's.
 */
export function isKeptInside(binding: Binding): boolean {
  return keepersOf(binding).some((keeping) => keeping.isOwn(binding));
}

/** The same, where every object that can be reached through `binding` is a package's too. */
export function keepsPackagesInside(binding: Binding): boolean {
  return keepersOf(binding).some((keeping) => keeping.isOfPackages(binding));
}

function keepersOf(binding: Binding): Keeping[] {
  const module = binding.file;
  const name = binding.declarations[0];
  if (name === undefined || isParameter(binding)) return [];
  return [...module.ancestors(name)].flatMap((node) => is.Function(node) ? keepingOf(module, node) ?? [] : []);
}

/** The function that declares `owner`'s names: itself, or the one around a block. */
export function functionAround(module: Module, owner: Node): Node | null {
  return is.Function(owner) ? owner : [...module.ancestors(owner)].find((ancestor) => is.Function(ancestor)) ?? null;
}

/** `new Float32Array(9)`, `new Map()`, `[]`, `{}`, `shapes.map(…)`: made here, and with no code of its own in it. */
export function isOwnContainer(module: Module, value: Node): boolean {
  const made = unwrap(value);
  if (is.ArrayExpression(made)) return true;
  if (is.ObjectExpression(made)) return made.properties.every((property) => is.Property(property) && property.kind === 'init');
  if (is.NewExpression(made)) {
    return is.Identifier(made.callee) && CONTAINERS.test(made.callee.name) && module.referenceOf(made.callee)?.binding === null;
  }
  if (!is.CallExpression(made)) return false;
  const callee = unwrap(made.callee);
  if (!is.MemberExpression(callee) || callee.computed || !is.Identifier(callee.property)) return false;
  return hostSteps(module, callee)?.join('.') === 'Array.from' || LISTING.has(callee.property.name);
}

/** `const box = new THREE.Mesh(…)`: a package's object, and never anything else. */
function isPackages(binding: Binding): boolean {
  const reference = binding.references[0];
  return reference !== undefined && certainlyForeign(reference.file, reference.node);
}

/** `new Float32Array(9)`, and never anything else: whatever is put into it, only numbers are in it. */
export function holdsNumbers(binding: Binding): boolean {
  const made = variableDeclaration(binding)?.init;
  return is.NewExpression(made) && is.Identifier(made.callee) && NUMBERS.test(made.callee.name)
    && binding.file.referenceOf(made.callee)?.binding === null && !binding.references.some((reference) => reference.isWrite);
}

/** `let index = 0`, only ever counted up or given another number: whoever is handed it has a copy, and cannot edit it. */
export function isOnlyPrimitive(binding: Binding): boolean {
  const module = binding.file;
  const declarator = variableDeclaration(binding);
  if (declarator === null || !is.Identifier(declarator.id) || declarator.init === null || !alwaysPrimitive(declarator.init)) return false;
  return binding.declarations.length === 1 && binding.references.every((reference) => {
    if (!reference.isWrite) return true;
    const write = module.parentOf(reference.node);
    if (is.UpdateExpression(write)) return true;
    if (!is.AssignmentExpression(write) || write.left !== reference.node) return false;
    // `??=`, `||=` and `&&=` give the value itself, as `=` does. The others calculate.
    return !['=', '??=', '||=', '&&='].includes(write.operator) || alwaysPrimitive(write.right);
  });
}

/** Whether every value that `binding` is given is a container made for it (`isOwnContainer`). */
export function holdsOwnContainer(binding: Binding): boolean {
  const module = binding.file;
  const declarator = module.parentOf(binding.declarations[0]!);
  if (!is.VariableDeclarator(declarator) || !is.Identifier(declarator.id) || declarator.init === null) return false;
  return isOwnContainer(module, declarator.init) && binding.references.every((reference) => {
    if (!reference.isWrite) return true;
    const write = module.parentOf(reference.node);
    return is.AssignmentExpression(write) && write.operator === '=' && write.left === reference.node && isOwnContainer(module, write.right);
  });
}

class Keeping {
  /** Whether a package's object was given one of the function's own, so that it may give it back. */
  private lent = false;
  private readonly deciding = new Set<Node | Binding>();

  constructor(
    private readonly module: Module,
    private readonly fn: FunctionNode,
    private readonly components: ReadonlySet<Node>,
    private readonly graph: SemanticGraph,
  ) {}

  holds(): boolean {
    const { fn, module } = this;
    if (fn.async || fn.generator || this.components.has(fn) || !is.BlockStatement(fn.body) || this.isStrange()) return false;
    const returned = this.returnsOf(fn);
    if (!returned.every((value) => value === null || this.givesNothing(value))) return false;

    const given = this.givenFunctions(returned);
    // A package keeps what it is lent, so what it gives is looked at once all that it is lent is known.
    const calls = findAll(fn.body, ['CallExpression', 'NewExpression']);
    this.lent = calls.some((call) => {
      return certainlyForeign(module, call.callee) && call.arguments.some((argument) => !this.functionsIn(argument).length && this.holdsOwn(argument));
    });
    return calls.every((call) => this.handsNothingOn(call))
      && findAll(fn.body, 'AssignmentExpression').every((assignment) => this.storesInside(assignment))
      && findAll(fn.body, 'ThrowStatement').every((thrown) => !this.holdsOwn(thrown.argument))
      && given.every((one) => this.actsOnIt(one));
  }

  /** Whether `binding` is a name of the function's for a container that it made, or for a package's object. */
  isOwn(binding: Binding): boolean {
    return holdsOwnContainer(binding) || isPackages(binding);
  }

  /** Whether every object that can be reached through `binding` is a package's: `box`, `meshes`. */
  isOfPackages(binding: Binding): boolean {
    return holdsOwnContainer(binding) ? this.fillsWithOwn(binding, true) : isPackages(binding);
  }

  /** What this does not follow: markup, requests, effects, classes, generators, and code that finds names as it runs. */
  private isStrange(): boolean {
    const { fn, module } = this;
    const body = fn.body!;
    if (findAll(body, ['JSXElement', 'JSXFragment', 'ClassDeclaration', 'ClassExpression', 'YieldExpression', 'WithStatement', 'TaggedTemplateExpression']).length > 0) return true;
    if (findAll(body, FUNCTIONS).some((inner) => this.components.has(inner) || inner.generator)) return true;
    if (findAll(body, 'Identifier').some((name) => (name.name === 'arguments' || name.name === 'eval') && module.referenceOf(name)?.binding === null)) return true;
    if (findAll(body, ['ForOfStatement', 'ForInStatement']).some((loop) => !is.VariableDeclaration(loop.left))) return true;
    return findAll(body, 'CallExpression').some((call) => {
      return lifecycleKind(module, call) !== null || dataApi(module, call.callee) !== null || internalSourceCall(module, call.callee)
        // Another run of it would be given what this one holds.
        || this.localFunction(call.callee) === fn;
    });
  }

  private isInside(binding: Binding): boolean {
    return binding.file === this.module && binding.declarations.every((name) => name.start >= this.fn.start && name.end <= this.fn.end);
  }

  private returnsOf(fn: FunctionNode): (Node | null)[] {
    if (fn.body === null) return [];
    if (!is.BlockStatement(fn.body)) return [fn.body];
    return findAll(fn.body, 'ReturnStatement').filter((statement) => runnerOf(this.module, statement) === fn).map((statement) => statement.argument);
  }

  /** The function that `node` is, or names: one declared here, and never given another value. */
  private localFunction(node: Node): FunctionNode | null {
    const value = unwrap(node);
    if (is.Function(value)) return value as FunctionNode;
    if (!is.Identifier(value)) return null;
    const binding = this.module.referenceOf(value)?.binding;
    if (binding == null || binding.file !== this.module || binding.declarations.length !== 1) return null;
    if (binding.references.some((reference) => reference.isWrite)) return null;
    const parent = this.module.parentOf(binding.declarations[0]!);
    if (is.FunctionDeclaration(parent) && parent.id === binding.declarations[0]) return parent;
    if (!is.VariableDeclarator(parent) || parent.id !== binding.declarations[0] || parent.init === null) return null;
    const init = unwrap(parent.init);
    return is.Function(init) ? init as FunctionNode : null;
  }

  /** Whether who has `value` can get nothing out of it: nothing at all, a function that returns nothing, an object of these. */
  private givesNothing(value: Node): boolean {
    const given = unwrap(value);
    if (is.Literal(given) || (is.UnaryExpression(given) && given.operator === 'void')) return true;
    if (is.Identifier(given) && given.name === 'undefined') return true;
    const fn = this.localFunction(given);
    if (fn !== null) return this.returnsNothing(fn);
    if (!is.ObjectExpression(given)) return false;
    return given.properties.every((property) => is.Property(property) && property.kind !== 'get' && this.givesNothing(property.value));
  }

  private returnsNothing(fn: FunctionNode): boolean {
    if (fn.generator) return false;
    if (this.deciding.has(fn)) return true;
    this.deciding.add(fn);
    const verdict = this.returnsOf(fn).every((value) => value === null || this.isNothing(value));
    this.deciding.delete(fn);
    return verdict;
  }

  /** `return;`, `return undefined;`, `return stop();`: what comes back is the same whatever the function holds. */
  private isNothing(value: Node): boolean {
    const given = unwrap(value);
    if (is.Literal(given) || (is.UnaryExpression(given) && given.operator === 'void')) return true;
    if (is.Identifier(given)) return given.name === 'undefined';
    if (is.AwaitExpression(given)) return this.isNothing(given.argument);
    if (!is.CallExpression(given)) return false;
    const steps = hostSteps(this.module, given.callee);
    if (steps?.length === 1 && ENDINGS.has(steps[0]!)) return true;
    const called = this.localFunction(given.callee);
    return called !== null && this.returnsNothing(called);
  }

  private givenFunctions(returned: readonly (Node | null)[]): FunctionNode[] {
    return returned.flatMap((value) => value === null ? [] : this.functionsIn(value));
  }

  private functionsIn(value: Node): FunctionNode[] {
    const given = unwrap(value);
    const fn = this.localFunction(given);
    if (fn !== null) return [fn];
    if (is.SpreadElement(given)) return this.functionsIn(given.argument);
    if (!is.ObjectExpression(given)) return [];
    return given.properties.flatMap((property) => is.Property(property) ? this.functionsIn(property.value) : []);
  }

  /** Whether `call` gives nobody outside a value of the function's, or a way to one. */
  private handsNothingOn(call: Call): boolean {
    const { module } = this;
    const inner = this.localFunction(call.callee);
    if (inner !== null && this.isWithin(inner)) return true;
    const callee = unwrap(call.callee);
    const method = is.MemberExpression(callee) && !callee.computed && is.Identifier(callee.property) ? callee.property.name : null;
    const steps = hostSteps(module, callee);

    // A list and the browser call what they are given, and what that returns stays with the call's own result.
    const isListCall = method !== null && methodFact(method)?.array === true && methodFact(method)!.callback >= 0;
    const listens = (method !== null && LISTENING.has(method)) || (steps?.length === 1 && TIMERS.has(steps[0]!));
    const isPackage = certainlyForeign(module, callee);
    const isHost = steps !== null && callsHostCode(module, call);
    const intoOwn = is.MemberExpression(callee) && this.isOwnPlace(callee.object);

    const stores = isHost && method !== null && STORING.has(method) && call.arguments.length > 0 && !this.isOwnPlace(call.arguments[0]!);

    return call.arguments.every((argument, index) => {
      const functions = this.functionsIn(argument);
      if (functions.length > 0 && !stores && (isListCall || listens || isHost)) return true;
      if (functions.length > 0) return functions.every((one) => this.returnsNothing(one)) && this.holdsOnlyFunctions(argument);
      if (!this.holdsOwn(argument) || this.takesCopy(callee, index)) return true;
      if (isPackage || intoOwn) return true;
      return isHost && !stores;
    });
  }

  /** `drawn(calls: number)`: TypeScript lets nothing but a number or a text be given there, so whoever takes it has a copy. */
  private takesCopy(callee: Node, place: number): boolean {
    const called = this.programFunction(callee) ?? this.functionType(callee);
    if (called === null || called.params.slice(0, place + 1).some((param) => is.RestElement(param))) return false;
    const param = called.params[place];
    const type = param === undefined ? null : (param as { typeAnnotation?: Node | null }).typeAnnotation;
    return type != null && is.TSTypeAnnotation(type) && isPrimitiveType(type.typeAnnotation);
  }

  /** `(count: number) => void`, written for the parameter that `callee` names. */
  private functionType(callee: Node): Extract<Node, { type: 'TSFunctionType' }> | null {
    const binding = is.Identifier(callee) ? this.module.referenceOf(callee)?.binding : null;
    if (binding == null || !isParameter(binding)) return null;
    const annotation = (binding.declarations[0] as { typeAnnotation?: Node | null }).typeAnnotation;
    return is.TSTypeAnnotation(annotation) && is.TSFunctionType(annotation.typeAnnotation) ? annotation.typeAnnotation : null;
  }

  /** The program's own function behind `inWords` or `meter.drawn`, where `meter` is only ever one `new Meter()`. */
  private programFunction(callee: Node): FunctionNode | null {
    if (is.Identifier(callee)) return programFunctionOf(this.module, callee)?.fn as FunctionNode ?? null;
    if (!is.MemberExpression(callee) || callee.computed || !is.Identifier(callee.property)) return null;
    const object = unwrap(callee.object);
    const holder = is.Identifier(object) ? this.module.referenceOf(object)?.binding : null;
    if (holder == null || holder.references.some((reference) => reference.isWrite)) return null;
    const declarator = holder.file.parentOf(holder.declarations[0]!);
    const made = is.VariableDeclarator(declarator) && declarator.id === holder.declarations[0] && declarator.init !== null ? unwrap(declarator.init) : null;
    if (!is.NewExpression(made) || !is.Identifier(made.callee)) return null;
    const named = holder.file.referenceOf(made.callee)?.binding;
    const kind = named == null ? null : importedDefinition(named) ?? named;
    const declared = kind === null ? null : kind.file.parentOf(kind.declarations[0]!);
    if (!is.Class(declared) || declared.superClass !== null) return null;
    const { name } = callee.property;
    const method = declared.body.body.find((member) => is.MethodDefinition(member) && member.kind === 'method' && !member.computed && is.Identifier(member.key) && member.key.name === name);
    return is.MethodDefinition(method) ? method.value as FunctionNode : null;
  }

  /** `{ drag, tap, limit: 5 }`: its functions were looked at, and nothing else in it is the function's own. */
  private holdsOnlyFunctions(value: Node): boolean {
    const given = unwrap(value);
    if (this.localFunction(given) !== null) return true;
    if (!is.ObjectExpression(given)) return false;
    return given.properties.every((property) => {
      return is.Property(property) && (this.functionsIn(property.value).length > 0 ? this.holdsOnlyFunctions(property.value) : !this.holdsOwn(property.value));
    });
  }

  private storesInside(assignment: Extract<Node, { type: 'AssignmentExpression' }>): boolean {
    const target = unwrap(assignment.left);
    if (is.Identifier(target)) {
      const binding = this.module.referenceOf(target)?.binding;
      // A name outside is told of what the function holds: that is what giving it out is.
      return binding != null && this.isInside(binding) || !this.readsOwn(assignment.right);
    }
    if (!is.MemberExpression(target)) return !this.holdsOwn(assignment.right);
    if (this.isProgramName(target)) return !this.readsOwn(assignment.right);
    return !this.holdsOwn(assignment.right) || this.isOwnPlace(target.object);
  }

  /** `store.total` where `store` is the program's, outside this function, and not one of its parameters. */
  private isProgramName(target: Node): boolean {
    const root = rootOf(target);
    if (root === null) return false;
    const binding = this.module.referenceOf(root)?.binding;
    return binding != null && !this.isInside(binding);
  }

  /**
   * Whether storing into `value` stores into something of the function's own: a container it made, an object of a package
   * that it holds, or such an object in one of its containers (`meshes[2]`).
   */
  private isOwnPlace(value: Node): boolean {
    const place = unwrap(value);
    if (is.ObjectExpression(place) || is.ArrayExpression(place)) return true;
    const root = rootOf(place);
    if (root === null) return false;
    const binding = this.module.referenceOf(root)?.binding;
    if (binding == null || !this.isInside(binding)) return false;
    if (isParameter(binding)) return place === root && this.isPassedOwn(root);
    if (certainlyForeign(this.module, root) || certainlyForeign(this.module, place)) return true;
    if (!holdsOwnContainer(binding)) return false;
    // `rows[2]`, and no deeper: what is in a row was not followed. All that is in a package's object is the package's.
    const isElement = is.MemberExpression(place) && unwrap(place.object) === root;
    return place === root || this.fillsWithOwn(binding, !isElement);
  }

  /** `(mesh) => { mesh.count = … }` given to a list of the function's own: `meshes.forEach(…)`. */
  private isPassedOwn(name: Node): boolean {
    const binding = this.module.referenceOf(name)?.binding;
    const owner = binding == null ? null : runnerOf(this.module, binding.declarations[0]!);
    if (owner === null || !is.Function(owner) || unwrap(owner.params[0] ?? owner) !== binding!.declarations[0]) return false;
    const call = this.module.parentOf(owner);
    if (!is.CallExpression(call) || call.arguments[0] !== owner || !is.MemberExpression(call.callee)) return false;
    const list = unwrap(call.callee.object);
    if (!is.Identifier(list) || !is.Identifier(call.callee.property) || methodFact(call.callee.property.name)?.elementParam !== 0) return false;
    const held = this.module.referenceOf(list)?.binding;
    return held != null && this.isInside(held) && !isParameter(held) && holdsOwnContainer(held) && this.fillsWithOwn(held);
  }

  /**
   * Whether all that is ever put into the container `binding` is the function's own, a package's, or a copy. With
   * `packages`, the only objects in it are a package's.
   */
  private fillsWithOwn(binding: Binding, packages = false): boolean {
    if (this.deciding.has(binding) || holdsNumbers(binding)) return true;
    this.deciding.add(binding);
    const { module } = this;
    const verdict = this.isMadeInside(variableDeclaration(binding)!.init!, packages) && binding.references.every((reference) => {
      if (reference.inTypePosition) return true;
      const user = module.parentOf(reference.node);
      if (is.AssignmentExpression(user) && user.left === reference.node) return this.isMadeInside(user.right, packages);
      if (!is.MemberExpression(user) || user.object !== reference.node) return this.isOnlyRead(reference.node, user);
      const use = module.parentOf(user);
      if (is.AssignmentExpression(use) && use.left === user) return this.isMadeInside(use.right, packages);
      return !is.CallExpression(use) || use.callee !== user
        || use.arguments.every((argument) => this.functionsIn(argument).length > 0 || this.isMadeInside(argument, packages));
    });
    this.deciding.delete(binding);
    return verdict;
  }

  /** Whether a list that stands at `name` gets no second name there, by which something else could be put into it. */
  private isOnlyRead(name: Node, user: Node | null): boolean {
    if (is.ForOfStatement(user)) return user.right === name;
    if (is.CallExpression(user) || is.NewExpression(user)) return this.localFunction(user.callee) === null;
    return is.SpreadElement(user) || is.BinaryExpression(user) || is.UnaryExpression(user);
  }

  /** Whether `node` gives something made in the function, or a copy: never an object that code outside has. */
  private isMadeInside(node: Node, packages: boolean): boolean {
    const value = unwrap(node);
    if (is.Literal(value) || is.TemplateLiteral(value) || is.BinaryExpression(value) || is.UnaryExpression(value) || is.UpdateExpression(value)) return true;
    if (is.SpreadElement(value)) return this.isMadeInside(value.argument, packages);
    if (is.AssignmentExpression(value)) return this.isMadeInside(value.right, packages);
    if (is.ArrayExpression(value)) return value.elements.every((element) => element === null || this.isMadeInside(element, packages));
    if (is.ObjectExpression(value)) return !packages && value.properties.every((property) => is.Property(property) && this.isMadeInside(property.value, packages));
    if (is.ConditionalExpression(value)) return this.isMadeInside(value.consequent, packages) && this.isMadeInside(value.alternate, packages);
    if (certainlyForeign(this.module, value)) return true;
    if (is.Function(value)) return !packages;
    if (is.CallExpression(value) || is.NewExpression(value)) {
      if (!isOwnContainer(this.module, value)) return false;
      const callee = unwrap(value.callee);
      const method = is.MemberExpression(callee) && is.Identifier(callee.property) ? callee.property.name : null;
      const maker = value.arguments.find((argument) => is.Function(unwrap(argument)));
      // `shapes.map((shape) => new Mesh(shape))`, `Array.from({ length: 9 }, () => new Mesh())`: what its function gives.
      if (maker !== undefined && (method === 'map' || method === 'from')) {
        return this.returnsOf(unwrap(maker) as FunctionNode).every((given) => given !== null && this.isMadeInside(given, packages));
      }
      // `meshes.filter(…)`: what the list has.
      if (method !== null && LISTING.has(method)) return is.MemberExpression(callee) && this.isMadeInside(callee.object, packages);
      return value.arguments.every((argument) => this.isMadeInside(argument, packages));
    }
    if (!is.Identifier(value)) return false;
    const binding = this.module.referenceOf(value)?.binding;
    if (binding == null || !this.isInside(binding) || isParameter(binding)) return false;
    return holdsOwnContainer(binding) && this.fillsWithOwn(binding, packages);
  }

  private isWithin(node: Node): boolean {
    return node !== this.fn && node.start >= this.fn.start && node.end <= this.fn.end;
  }

  /** Whether `value` reads anything that the function declares, be it only a number. */
  private readsOwn(value: Node): boolean {
    return findAll(value, 'Identifier').some((name) => {
      const binding = this.module.referenceOf(name)?.binding;
      return binding != null && this.isInside(binding) && !this.isFromOutside(binding);
    });
  }

  /** A parameter that only code outside gives a value: of the function itself, or of one that it returns or lends. */
  private isFromOutside(binding: Binding): boolean {
    return isParameter(binding) && !this.bindingHoldsOwn(binding);
  }

  /** Whether what `node` gives may be, or hold, an object or a function of this function's own. A number or a text is a copy. */
  private holdsOwn(node: Node): boolean {
    const value = unwrap(node);
    if (is.ChainExpression(value)) return this.holdsOwn(value.expression);
    if (is.SpreadElement(value) || is.AwaitExpression(value)) return this.holdsOwn(value.argument);
    if (is.Literal(value) || is.TemplateLiteral(value) || is.UnaryExpression(value) || is.UpdateExpression(value) || is.BinaryExpression(value)) return false;
    if (is.LogicalExpression(value)) return this.holdsOwn(value.left) || this.holdsOwn(value.right);
    if (is.ConditionalExpression(value)) return this.holdsOwn(value.consequent) || this.holdsOwn(value.alternate);
    if (is.SequenceExpression(value)) return this.holdsOwn(value.expressions.at(-1)!);
    if (is.AssignmentExpression(value)) return this.holdsOwn(value.right);
    if (is.Function(value)) return !this.returnsNothing(value as FunctionNode);
    if (is.ArrayExpression(value)) return value.elements.some((element) => element !== null && this.holdsOwn(element));
    if (is.ObjectExpression(value)) {
      return value.properties.some((property) => is.Property(property) ? property.kind === 'get' || this.holdsOwn(property.value) : this.holdsOwn(property.argument));
    }
    if (is.MemberExpression(value)) {
      if (this.isNumberOf(value)) return false;
      return certainlyForeign(this.module, value) ? this.lent : this.holdsOwn(value.object);
    }
    if (is.CallExpression(value) || is.NewExpression(value)) return this.callHoldsOwn(value);
    if (!is.Identifier(value)) return true;
    const binding = this.module.referenceOf(value)?.binding;
    return binding != null && this.isInside(binding) && this.bindingHoldsOwn(binding);
  }

  /** `places[0]`, `places[at + 1]`: one number of an array of numbers. By a name it may be `places['buffer']`. */
  private isNumberOf(member: Extract<Node, { type: 'MemberExpression' }>): boolean {
    const object = unwrap(member.object);
    const holder = is.Identifier(object) ? this.module.referenceOf(object)?.binding : null;
    if (holder == null || !member.computed || !holdsNumbers(holder)) return false;
    const at = unwrap(member.property);
    return (is.Literal(at) && typeof at.value === 'number') || is.UpdateExpression(at) || (is.BinaryExpression(at) && !is.Literal(at.left));
  }

  private callHoldsOwn(call: Call): boolean {
    if (certainlyForeign(this.module, call)) return this.lent;
    const called = this.localFunction(call.callee);
    if (called !== null && this.isWithin(called)) {
      if (this.deciding.has(called)) return false;
      this.deciding.add(called);
      const verdict = this.returnsOf(called).some((value) => value !== null && this.valueHoldsOwn(value));
      this.deciding.delete(called);
      return verdict;
    }
    const callee = unwrap(call.callee);
    // `Math.max(…)`, `performance.now()`, `String(…)`.
    const steps = hostSteps(this.module, callee);
    if (steps !== null && (/^(?:Math|Number|performance|Date|JSON)$/.test(steps[0]!) || /^(?:String|Number|Boolean|parseInt|parseFloat)$/.test(steps.join('.')))) return false;
    return (is.MemberExpression(callee) && this.holdsOwn(callee.object)) || call.arguments.some((argument) => this.holdsOwn(argument));
  }

  /** The same of a value that a name keeps: a literal is an object of the function's own then. */
  private valueHoldsOwn(node: Node): boolean {
    const value = unwrap(node);
    if (is.ObjectExpression(value) || is.ArrayExpression(value)) return true;
    if (is.NewExpression(value) && !certainlyForeign(this.module, value)) return true;
    return this.holdsOwn(value);
  }

  private bindingHoldsOwn(binding: Binding): boolean {
    if (this.deciding.has(binding)) return false;
    this.deciding.add(binding);
    const verdict = this.valuesOf(binding);
    this.deciding.delete(binding);
    return verdict;
  }

  private valuesOf(binding: Binding): boolean {
    const { module } = this;
    const name = binding.declarations[0]!;
    if (binding.declarations.length !== 1) return true;
    for (const reference of binding.references) {
      if (!reference.isWrite) continue;
      const write = module.parentOf(reference.node);
      if (is.UpdateExpression(write)) continue;
      if (!is.AssignmentExpression(write) || write.left !== reference.node || this.valueHoldsOwn(write.right)) return true;
    }
    const parent = module.parentOf(name);
    if (is.FunctionDeclaration(parent) && parent.id === name) return !this.returnsNothing(parent);
    if (isParameter(binding)) return this.parameterHoldsOwn(name);

    const steps = [name, ...module.ancestors(name)];
    const declarator = steps.find((step) => is.VariableDeclarator(step));
    if (declarator === undefined || !is.VariableDeclarator(declarator)) return true;
    const loop = module.parentOf(module.parentOf(declarator)!);
    if (is.ForInStatement(loop)) return false;
    if (is.ForOfStatement(loop) && loop.left === module.parentOf(declarator)) return this.holdsOwn(loop.right);
    if (declarator.init === null) return false;
    if (declarator.id === name) return this.valueHoldsOwn(declarator.init);
    // `const [x, y] = [a - b, c - d]`: each name has its own value.
    const init = unwrap(declarator.init);
    if (is.ArrayPattern(declarator.id) && is.ArrayExpression(init) && !init.elements.some((element) => is.SpreadElement(element))) {
      const place = declarator.id.elements.indexOf(name as never);
      const element = place < 0 ? undefined : init.elements[place];
      if (element != null) return this.valueHoldsOwn(element);
    }
    return this.holdsOwn(declarator.init);
  }

  private parameterHoldsOwn(name: Node): boolean {
    const { module } = this;
    const owner = [...module.ancestors(name)].find((ancestor) => is.Function(ancestor)) as FunctionNode;
    if (owner === this.fn) return false;
    const place = owner.params.findIndex((param) => param.start <= name.start && param.end >= name.end);
    const isRest = is.RestElement(owner.params[place]);
    const uses = this.usesOf(owner);
    if (uses === null) return true;
    return uses.some((use) => {
      let node = use;
      let parent = module.parentOf(node);
      while (is.ParenthesizedExpression(parent)) { node = parent; parent = module.parentOf(node); }
      if (is.CallExpression(parent) && parent.callee === node) {
        const upTo = isRest ? parent.arguments : parent.arguments.slice(0, place + 1);
        if (upTo.some((argument) => is.SpreadElement(argument))) return upTo.some((argument) => this.holdsOwn(argument));
        return isRest ? parent.arguments.slice(place).some((argument) => this.holdsOwn(argument)) : place < parent.arguments.length && this.holdsOwn(parent.arguments[place]!);
      }
      // Called by whom it was given to: a list gives its own values, a package what it was lent, the browser an event.
      if ((is.CallExpression(parent) || is.NewExpression(parent)) && (parent.arguments as Node[]).includes(node)) {
        if (certainlyForeign(module, parent.callee)) return this.lent;
        const callee = unwrap(parent.callee);
        return is.MemberExpression(callee) && this.holdsOwn(callee.object)
          || (parent.arguments as Node[]).some((argument) => argument !== node && this.functionsIn(argument).length === 0 && this.holdsOwn(argument));
      }
      return false;
    });
  }

  /** Where `fn` stands or is named, or null where that is not known. */
  private usesOf(fn: FunctionNode): Node[] | null {
    const { module } = this;
    if (is.FunctionDeclaration(fn)) {
      const binding = fn.id === null ? null : module.bindingOf(fn.id);
      return binding == null ? null : binding.references.map((reference) => reference.node);
    }
    let node: Node = fn;
    let parent = module.parentOf(node);
    while (is.ParenthesizedExpression(parent)) { node = parent; parent = module.parentOf(node); }
    if (!is.VariableDeclarator(parent) || !is.Identifier(parent.id)) return [node];
    const binding = module.bindingOf(parent.id);
    return binding == null ? null : binding.references.map((reference) => reference.node);
  }

  /**
   * Whether `given`, which the function returns, changes something of the function's, or uses nothing of it that a later call
   * changes. What it calls counts with it.
   */
  private actsOnIt(given: FunctionNode): boolean {
    const reached = new Set<FunctionNode>([given]);
    for (const fn of reached) {
      for (const call of findAll(fn, ['CallExpression', 'NewExpression'])) {
        const called = this.localFunction(call.callee);
        if (called !== null && this.isWithin(called)) reached.add(called);
      }
    }
    const inReached = (node: Node) => [...reached].some((fn) => node.start >= fn.start && node.end <= fn.end);
    let uses = false;
    for (const node of this.graph.bindings.values()) {
      if (!this.isOwnState(node, given)) continue;
      const later = node.writes.filter(({ site }) => site.runner !== this.fn);
      if (later.some(({ site }) => inReached(site.node) && !(site.kind === 'argument' && this.onlyLooks(site.node, node.binding)))) return true;
      if (later.length > 0 && node.binding.references.some((reference) => !reference.inTypePosition && inReached(reference.node) && !this.isEnding(reference.node))) uses = true;
    }
    return !uses;
  }

  /** `String(count)`, `box.move(count)`, `JSON.stringify(rows)`: `call` is handed what `binding` holds, and cannot change it. */
  private onlyLooks(call: Node, binding: Binding): boolean {
    if (isOnlyPrimitive(binding)) return true;
    if (!is.CallExpression(call) && !is.NewExpression(call)) return false;
    const steps = hostSteps(this.module, call.callee);
    return steps !== null && callsHostCode(this.module, call) && !STORING.has(steps.at(-1)!);
  }

  private isOwnState(node: BindingNode, given: FunctionNode): boolean {
    const { binding } = node;
    return this.isInside(binding) && runnerOf(this.module, binding.declarations[0]!) === this.fn && !isParameter(binding)
      && !binding.declarations.some((name) => name.start >= given.start && name.end <= given.end);
  }

  /** `cancelAnimationFrame(frame)`: the number of what is being ended. */
  private isEnding(name: Node): boolean {
    const parent = this.module.parentOf(name);
    if (!is.CallExpression(parent) || parent.callee === name) return false;
    const steps = hostSteps(this.module, parent.callee);
    return steps?.length === 1 && ENDINGS.has(steps[0]!);
  }
}

const PRIMITIVE_TYPES = new Set(['TSNumberKeyword', 'TSStringKeyword', 'TSBooleanKeyword', 'TSBigIntKeyword', 'TSNullKeyword', 'TSUndefinedKeyword', 'TSLiteralType']);

function isPrimitiveType(type: Node): boolean {
  return is.TSUnionType(type) ? type.types.every(isPrimitiveType) : PRIMITIVE_TYPES.has(type.type);
}

/** The name that a chain of members starts with, `scene` in `scene.fog.color`, or null. */
function rootOf(value: Node): Extract<Node, { type: 'Identifier' }> | null {
  let current = unwrap(value);
  while (is.MemberExpression(current) || is.ChainExpression(current)) {
    current = unwrap(is.MemberExpression(current) ? current.object : current.expression);
  }
  return is.Identifier(current) ? current : null;
}
