/**
 * Which names of a program hold a library's code, and which hold an object that such code made
 * (`wiki/compiler/state-and-derived.md`, "What a library made"). In a case, a library is a package or code made from text.
 *
 * Worked out for all files before any is rewritten: a name may be another file's.
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import { type Module, findAll, isNamed } from '../../src/core/syntax';

export class LibraryNames {
  private readonly made = new Set<Binding>();
  private readonly code = new Set<Binding>();
  private readonly objects = new Set<Binding>();
  private readonly objectsInStatements = new Set<Binding>();
  private readonly handedOn = new Map<Node, readonly Binding[]>();
  private readonly deciding = new Set<Binding>();

  constructor(modules: readonly Module[]) {
    for (const module of modules) {
      for (const binding of module.bindings) {
        if (this.isMade(binding)) this.made.add(binding);
        if (this.isCode(binding)) this.code.add(binding);
        if (this.isObject(binding, false)) this.objects.add(binding);
        if (this.isObject(binding, true)) this.objectsInStatements.add(binding);
      }
      this.findHandedOn(module);
    }
  }

  /** `const world = new lib.World()`, here or in the file it is imported from. */
  isMadeBy(binding: Binding): boolean {
    return this.made.has(binding);
  }

  /** The library's objects, and lists of them, that an effect does nothing with, while it runs, but give them to calls. */
  handedOnBy(callback: Node): readonly Binding[] {
    return this.handedOn.get(callback) ?? [];
  }

  private findHandedOn(module: Module): void {
    for (const call of findAll(module.program, 'CallExpression')) {
      const callback = call.arguments[0];
      if (!isNamed(call.callee, '$effect') || !is.Function(callback)) continue;
      const runs = (node: Node) => [...module.ancestors(node)].find((around) => is.Function(around)) === callback;
      this.handedOn.set(callback, module.bindings.filter((binding) => {
        const uses = binding.references.filter((use) => !use.inTypePosition && runs(use.node));
        return uses.length > 0 && this.objectsInStatements.has(binding) && uses.every(({ node }) => {
          const user = module.parentOf(node);
          return (is.CallExpression(user) || is.NewExpression(user)) && user.callee !== node;
        });
      }));
    }
  }

  /** A package's function or class, one made from text, or a method of an object such a class made. */
  isCallee(module: Module, callee: Node): boolean {
    const root = rootOf(module, callee);
    return root !== null && (this.code.has(root) || this.made.has(root));
  }

  /**
   * Whether code goes by a name only for which object it holds. Besides one that a library made, a list of nothing else that
   * the program leaves as it is. In a statement, which puts one thing into another, also what a function of the library gave.
   */
  isObjectIn(binding: Binding, statement: Node | null): boolean {
    return (statement === null ? this.objects : this.objectsInStatements).has(binding);
  }

  private isObject(binding: Binding, functions: boolean): boolean {
    const definition = definitionOf(binding);
    const init = definition === null ? null : initializerOf(definition);
    if (definition === null || init === null || definition.references.some((use) => use.isWrite)) return false;
    if (this.givesObject(definition.file, init, functions)) return true;
    const entries = is.ArrayExpression(init) ? init.elements
      : is.ObjectExpression(init) ? init.properties.map((property) => is.Property(property) ? property.value : null) : [];
    return entries.length > 0 && entries.every((entry) => entry !== null && this.givesObject(definition.file, entry, functions))
      && definition.references.every((use) => this.leavesAsItIs(definition.file, use.node));
  }

  private isMade(binding: Binding): boolean {
    const definition = definitionOf(binding);
    // `const a = new a.Thing()` names itself, and throws.
    if (definition === null || this.deciding.has(definition)) return false;
    const init = initializerOf(definition);
    if (init === null || definition.references.some((use) => use.isWrite)) return false;

    this.deciding.add(definition);
    const made = this.givesObject(definition.file, init, false);
    this.deciding.delete(definition);
    return made;
  }

  /** `new lib.World()`, a name that holds one, or a call of a function of the program that returns nothing else. */
  private givesObject(module: Module, value: Node, functions: boolean): boolean {
    if (is.NewExpression(value)) {
      const root = rootOf(module, value.callee);
      return root !== null && (this.isCode(root) || this.isMade(root));
    }
    if (is.Identifier(value)) {
      const binding = module.referenceOf(value)?.binding;
      return binding != null && this.isMade(binding);
    }
    if (!is.CallExpression(value)) return false;
    const root = rootOf(module, value.callee);
    if (root === null) return false;
    if (this.isCode(root)) return functions;

    const definition = is.Identifier(value.callee) ? definitionOf(root) : null;
    const declared = definition === null ? null : definition.file.parentOf(definition.declarations[0]!);
    const fn = is.FunctionDeclaration(declared) ? declared : definition === null ? null : initializerOf(definition);
    if (definition === null || !is.Function(fn) || fn.async || fn.generator || fn.body === null || this.deciding.has(root)) return false;
    const returned = is.BlockStatement(fn.body)
      ? findAll(fn.body, 'ReturnStatement').filter((one) => [...definition.file.ancestors(one)].find((node) => is.Function(node)) === fn)
        .map((one) => one.argument)
      : [fn.body as Node];
    this.deciding.add(root);
    const gives = returned.length > 0 && returned.every((one) => one !== null && this.givesObject(definition.file, one, functions));
    this.deciding.delete(root);
    return gives;
  }

  /** `lamps` in `lamps[0].turn++`, `for (const lamp of lamps)`, `...lamps`, `world.add(lamps)`, `lamps.map(…)`. */
  private leavesAsItIs(module: Module, name: Node): boolean {
    const user = module.parentOf(name);
    if (is.SpreadElement(user) || is.ForOfStatement(user)) return true;
    if (is.CallExpression(user)) {
      const root = rootOf(module, user.callee);
      return root !== null && (this.isCode(root) || this.isMade(root));
    }
    if (!is.MemberExpression(user)) return false;
    const use = module.parentOf(user);
    if (is.CallExpression(use) && use.callee === user) return ['map', 'forEach', 'filter'].some((method) => isNamed(user.property, method));
    return !is.AssignmentExpression(use) && !is.UpdateExpression(use) && !is.UnaryExpression(use);
  }

  private isCode(binding: Binding): boolean {
    const specifier = importOf(binding)?.specifier;
    if (specifier !== undefined && !/^(\.|@auwla\/)/.test(specifier)) return true;

    const definition = definitionOf(binding);
    const init = definition === null ? null : initializerOf(definition);
    if (init === null) return false;
    return findAll(init, 'NewExpression').some((made) => isNamed(made.callee, 'Function'));
  }
}

function importOf(binding: Binding) {
  return binding.file.imports.find((entry) => entry.local === binding);
}

/** The variable an imported name stands for, or the binding itself. Null for a whole file or a package. */
function definitionOf(binding: Binding): Binding | null {
  const entry = importOf(binding);
  if (entry === undefined) return binding;
  return entry.resolvedFile == null || entry.name === null ? null : entry.resolvedFile.resolveExport(entry.name)?.binding ?? null;
}

function initializerOf(binding: Binding): Node | null {
  const name = binding.declarations[0];
  const declarator = name === undefined ? null : binding.file.parentOf(name);
  return is.VariableDeclarator(declarator) && declarator.id === name ? declarator.init : null;
}

/** `lib` in `lib.shapes.Box`. */
function rootOf(module: Module, callee: Node): Binding | null {
  let root = callee;
  while (is.MemberExpression(root)) root = root.object;
  return is.Identifier(root) ? module.referenceOf(root)?.binding ?? null : null;
}
