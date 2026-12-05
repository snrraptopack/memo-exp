/**
 * Where values cross between the program and foreign code, so the runtime registers the values
 * themselves (`runtime/src/mutation.ts`, `touchedByForeign`), not the names that led to them: a
 * call's argument can be any expression (`remember(current())`), and only its value says what
 * foreign code now holds. Each wrapper gives back its argument unchanged, and stands only where a
 * value is passed or received: never around a name, an assignment target, a callee, the operand
 * of `typeof`, `delete` or `++`, or a link inside an optional chain. So a wrapper changes no value,
 * no `this`, no short-circuit and no evaluation order.
 *
 * Going out, to foreign code:
 * - the arguments of a call, `new` or tagged template whose callee may be foreign code
 *   (`handsToForeign`), spread arguments included, and the receiver it is called on (`this`);
 * - the arguments of a host function given a value foreign code made (`Object.assign(lib, {…})`
 *   runs that value's setters);
 * - what is assigned to a member of a value foreign code made (its setter may keep it), to a
 *   global through the global object (`window.app = state`), or to an undeclared global.
 * Coming in, from foreign code:
 * - the value of such a call, and of any call given a value foreign code made that is not the
 *   program's own function (whose own crossings register what it returns);
 * - a member read of a value foreign code made (a getter's result), and a read of a global no host
 *   defines, by name or through the global object;
 * - an `await`ed value foreign code made;
 * - what `for … of` takes from such an iterable, what a destructuring of such a value binds, and
 *   what a `catch` receives from a `try` in which foreign code may run.
 * A function foreign code may call registers what it is passed and returns (`callbacks.ts`).
 * None of this applies to a program with no foreign code (`inForeignProgram`).
 */
import { b, walk, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { expression, statement } from '../../core/emit/quote';
import { patternNames } from '../../core/emit/patterns';
import { containsJsx } from '../../core/plan/template';
import type { Names } from '../../core/emit/names';
import type { Module } from '../../core/syntax';
import {
  foreignGlobal, foreignGlobalMember, handsToForeign, hostPath, hostSteps, inForeignProgram, mayBeForeign,
  mayRunForeignCode, outerParent, programFunctionOf, unwrapExpression,
} from './foreign-values';

type Call = Extract<Node, { type: 'CallExpression' | 'NewExpression' }>;
type Member = Extract<Node, { type: 'MemberExpression' }>;

/** Where a crossing's wrappers go (`planForeignCrossings`). */
export interface CrossingOutput {
  readonly runtime: string;
  readonly names: Names;
  readonly replacements: Map<Node, Node>;
  /** The module's last statements: registrations after an exported declaration. */
  readonly trailing: Statement[];
}

/**
 * The module's crossings, each adding its wrapper when applied. `observed` are calls an
 * observation takes over, which registers their value itself (`mutations.ts`, `2`). Planned
 * before emitting, so the emitter knows the module needs the runtime.
 */
export function planForeignCrossings(module: Module, observed: ReadonlySet<Node>): ((output: CrossingOutput) => void)[] {
  if (!inForeignProgram(module)) return [];
  let runtime = '';
  let names!: Names;
  let replacements!: Map<Node, Node>;
  let trailing!: Statement[];
  const touched = (value: Node): Node => expression('$$runtime.touchedByForeign($$value)', { runtime, value });
  const spreadTouched = (value: Node): Node => expression('$$runtime.touchedSpread($$value)', { runtime, value });
  const set = (node: Node, value: Node) => {
    if (!replacements.has(node)) replacements.set(node, value);
  };
  // Arguments the call itself wraps: a member read among them needs no wrapper of its own.
  const wrappedArguments = new Set<Node>();
  const crossings: (() => void)[] = [];

  walk(module.program, {
    enter: (node) => {
      if (is.CallExpression(node) || is.NewExpression(node)) {
        // A proxy the program makes: its target is remembered, so registering the proxy never
        // runs its traps (`runtime`, `constructedProxy`). The runtime makes it with what the
        // program's own code found, in the order it finds it: the callee (`Proxy`, or the method
        // `revocable`, read from what it is read from) before the arguments, each argument as
        // written, spreads included. It remembers the target only when what was found is the
        // language's own.
        const made = proxyConstruction(module, node);
        if (made !== null) {
          crossings.push(() => {
            const callee = unwrapExpression(node.callee);
            const first = made === 'construct'
              ? node.callee
              : expression('$$runtime.methodOf($$object, "revocable")', {
                runtime, object: (callee as Extract<Node, { type: 'MemberExpression' }>).object,
              });
            set(node, b.CallExpression({
              callee: expression(`$$runtime.${made === 'construct' ? 'constructedProxy' : 'calledRevocable'}`, { runtime }) as never,
              arguments: [first as never, ...node.arguments],
              optional: false,
            }) as Node);
          });
          return;
        }
        // An observation copies its call itself, and wraps it there (`observedCrossing`).
        if (observed.has(node)) return;
        const out = handsToForeign(module, node) || hostGivenForeign(module, node);
        // Not a callee's value: a function, called at once, which holds no program data.
        const callee = (() => {
          const parent = outerParent(module, node);
          return (is.CallExpression(parent) || is.NewExpression(parent)) && unwrapExpression(parent.callee) === node;
        })();
        // A call rendering markup (`Array.from(rows, (row) => <li>…</li>)`) gives nodes, not data,
        // and the markup's emitter owns it.
        const back = !callee && valueUsed(module, node) && !containsJsx(node)
          && (handsToForeign(module, node) || givesForeign(module, node));
        if (!out && !back) return;
        if (out) for (const argument of node.arguments) wrappedArguments.add(unwrapExpression(argument));
        crossings.push(() => {
          // Each handed value is wrapped where it stands, never the call: another emitter may
          // replace the call (a list's, a source's), and must still find its own nodes.
          // A spread hands what its iterable yields, which `touchedSpread` registers as it takes it.
          if (out) {
            for (const { node: value, spread } of handedValues(module, node, handsToForeign(module, node))) {
              set(value, spread ? spreadTouched(value) : touched(value));
            }
          }
          if (!back) return;
          const chain = chainOf(module, node);
          // `lib?.make()`: the chain is the value, which may stop before the call.
          if (chain === undefined) set(node, touched(node));
          else if (chain !== null) set(chain, touched(chain));
        });
        return;
      }
      if (is.TaggedTemplateExpression(node) && handsToForeign(module, node)) {
        crossings.push(() => {
          for (const part of node.quasi.expressions) if (crossingValue(module, part)) set(part, touched(part));
          if (valueUsed(module, node)) set(node, touched(node));
        });
        return;
      }
      if (is.MemberExpression(node)) {
        if (!readsForeign(module, node) || !valuePosition(module, node)) return;
        crossings.push(() => {
          if (wrappedArguments.has(node)) return;
          const chain = chainOf(module, node);
          if (chain === null) return;
          set(chain ?? node, touched(chain ?? node));
        });
        return;
      }
      if (is.Identifier(node)) {
        if (!foreignGlobalRead(module, node) || !valuePosition(module, node)) return;
        crossings.push(() => {
          if (!wrappedArguments.has(node)) set(node, touched(node));
        });
        return;
      }
      if (is.AssignmentExpression(node)) {
        if (node.operator === '=' && setsForeign(module, node.left) && crossingValue(module, node.right)) {
          crossings.push(() => set(node.right, touched(node.right)));
        } else if (node.operator === '=' && (is.ObjectPattern(node.left) || is.ArrayPattern(node.left))
          && mayBeForeign(module, node.right)) {
          // `({ a } = lib.state)`: `a` may be a getter's result.
          const bound = patternNames(node.left);
          if (bound.length > 0) {
            crossings.push(() => set(node, expression(`$$runtime.touchedAfter($$value, ${bound.join(', ')})`, { runtime, value: node })));
          }
        }
        return;
      }
      if (is.AwaitExpression(node) && mayBeForeign(module, node.argument) && valueUsed(module, node)) {
        crossings.push(() => set(node, touched(node)));
        return;
      }
      if ((is.ForOfStatement(node)) && mayBeForeign(module, node.right)) {
        const bound = is.VariableDeclaration(node.left)
          ? node.left.declarations.flatMap((declarator) => patternNames(declarator.id))
          : patternNames(node.left);
        if (bound.length > 0) crossings.push(() => set(node.body, prepend(node.body, register(runtime, bound))));
        return;
      }
      if (is.VariableDeclaration(node)) {
        const parent = module.parentOf(node);
        if ((is.ForOfStatement(parent) || is.ForInStatement(parent)) && parent.left === node) return;
        const destructured = node.declarations
          .filter((declarator) => !is.Identifier(declarator.id) && declarator.init !== null && mayBeForeign(module, declarator.init));
        const bound = destructured.flatMap((declarator) => patternNames(declarator.id));
        if (bound.length === 0) return;
        // The value destructured is taken whole, wherever the declaration stands; what it reaches
        // through data properties is then touchable. What a getter gave a name is registered after
        // the binding, where that cannot disturb another emitter: at the module's end for the
        // module's own declarations (shared state rewrites those), not at all in a component's
        // body (its emitter owns each declaration, and its views of the name read it again),
        // and by one more declarator elsewhere.
        crossings.push(() => {
          for (const declarator of destructured) set(declarator.init!, touched(declarator.init!));
        });
        const fn = enclosingFunction(module, node);
        if (fn === null) {
          crossings.push(() => trailing.push(register(runtime, bound)));
          return;
        }
        if (containsJsx(fn)) return;
        crossings.push(() => {
          const declarator = b.VariableDeclarator({
            id: b.Identifier({ name: names.fresh('_touched') }),
            init: expression(`$$runtime.touchedAfter(void 0, ${bound.join(', ')})`, { runtime }),
          });
          set(node, { ...node, declarations: [...node.declarations, declarator] } as Node);
        });
        return;
      }
      if (is.CatchClause(node) && node.param !== null) {
        const parent = module.parentOf(node);
        if (!is.TryStatement(parent) || !mayRunForeignCode(module, parent.block)) return;
        const bound = patternNames(node.param);
        if (bound.length > 0) crossings.push(() => set(node.body, prepend(node.body, register(runtime, bound))));
      }
    },
  });
  return crossings.map((crossing) => (output) => {
    ({ runtime, names, replacements, trailing } = output);
    crossing();
  });
}

/**
 * An observed call's crossings (`mutations.ts`), which the observation copies itself: `copied` is
 * its copy of `call`, given back with what it hands wrapped, and `back` says whether its value
 * comes from foreign code where the observation does not register it (`foreign` is not `2`).
 */
export function observedCrossing(
  module: Module, call: Node, copied: Node, runtime: string,
): { readonly call: Node; readonly back: boolean } {
  if (!inForeignProgram(module) || (!is.CallExpression(call) && !is.NewExpression(call))) return { call: copied, back: false };
  if (!is.CallExpression(copied) && !is.NewExpression(copied)) return { call: copied, back: false };
  const touched = (value: Node): Node => expression('$$runtime.touchedByForeign($$value)', { runtime, value });
  const hands = handsToForeign(module, call);
  const out = hands || hostGivenForeign(module, call);
  const spreadTouched = (value: Node): Node => expression('$$runtime.touchedSpread($$value)', { runtime, value });
  const handed = out ? withHandedArguments(module, call, hands, touched, copied, spreadTouched) : copied;
  return { call: handed, back: !hands && valueUsed(module, call) && givesForeign(module, call) };
}

/**
 * `new Proxy(…)` or `Proxy.revocable(…)`, with `Proxy` named as the host's (bare, or through the
 * global object), not optional. Only a filter: the runtime checks that what the code found is the
 * language's own `Proxy` before it remembers a target.
 */
function proxyConstruction(module: Module, call: Call): 'construct' | 'revocable' | null {
  const callee = unwrapExpression(call.callee);
  const proxy = (node: Node) => {
    const steps = hostSteps(module, node);
    return steps !== null && steps.length === 1 && steps[0] === 'Proxy';
  };
  if (is.NewExpression(call)) return proxy(callee) ? 'construct' : null;
  if (call.optional || chainOf(module, call) !== undefined) return null;
  if (is.MemberExpression(callee) && !callee.computed && !callee.optional && is.Identifier(callee.property)
    && callee.property.name === 'revocable' && proxy(callee.object)) return 'revocable';
  return null;
}

/** The function a node is in, or null at a module's top level. */
function enclosingFunction(module: Module, node: Node): Node | null {
  for (let parent = module.parentOf(node); parent !== null; parent = module.parentOf(parent)) {
    if (is.Function(parent)) return parent;
  }
  return null;
}

/** `touchedAfter(void 0, a, b);` */
function register(runtime: string, bound: readonly string[]): Statement {
  return statement(`$$runtime.touchedAfter(void 0, ${bound.join(', ')});`, { runtime });
}

/** `body` with `first` before what it runs, as a block. */
function prepend(body: Node, first: Statement): Node {
  if (is.BlockStatement(body)) return { ...body, body: [first, ...body.body] } as Node;
  return b.BlockStatement({ body: [first, body as Statement] });
}

/**
 * The call with its handed values wrapped: each argument (a spread's iterable), and the receiver
 * when `receiver` (a method of what foreign code made). Not a receiver inside an optional chain,
 * whose short-circuit a wrapper would end, nor `super`.
 */
function withHandedArguments(
  module: Module, call: Call, receiver: boolean, touched: (value: Node) => Node, into: Node = call,
  spreadTouched: (value: Node) => Node = touched,
): Node {
  // Decided on the authored call; built on `into`, a copy of it where an observation made one.
  const copied = into as Call;
  const args = copied.arguments.map((argument, index) => {
    const authored = call.arguments[index]!;
    if (is.SpreadElement(argument) && is.SpreadElement(authored)) {
      return crossingValue(module, authored.argument) ? { ...argument, argument: spreadTouched(argument.argument) } : argument;
    }
    return crossingValue(module, authored) ? touched(argument) : argument;
  });
  let callee = copied.callee;
  const target = unwrapExpression(call.callee);
  // A receiver foreign code made is its own already, registered where it came in.
  if (receiver && is.MemberExpression(target) && !is.Super(target.object) && chainOf(module, call) === undefined
    && !target.optional && crossingValue(module, target.object) && !mayBeForeign(module, target.object)
    && target === call.callee && is.MemberExpression(callee)) {
    callee = { ...callee, object: touched(callee.object) } as typeof callee;
  }
  return { ...copied, arguments: args, callee } as Node;
}

/**
 * The values a call hands over, each to be wrapped where it stands: every argument (a spread's
 * iterable), and with `receiver` the object a method is called on, as `withHandedArguments`
 * decides them.
 */
function handedValues(module: Module, call: Call, receiver: boolean): { node: Node; spread: boolean }[] {
  const values: { node: Node; spread: boolean }[] = [];
  for (const argument of call.arguments) {
    if (is.SpreadElement(argument)) {
      if (crossingValue(module, argument.argument)) values.push({ node: argument.argument, spread: true });
    } else if (crossingValue(module, argument)) {
      values.push({ node: argument, spread: false });
    }
  }
  const target = unwrapExpression(call.callee);
  if (receiver && is.MemberExpression(target) && !is.Super(target.object) && chainOf(module, call) === undefined
    && !target.optional && crossingValue(module, target.object) && !mayBeForeign(module, target.object)) {
    values.push({ node: target.object, spread: false });
  }
  return values;
}

/** A value worth registering: not a literal, a function or a class, which hold no program data. */
function crossingValue(module: Module, node: Node): boolean {
  const value = unwrapExpression(node);
  if (is.Literal(value) || is.Function(value) || is.Class(value) || (is.TemplateLiteral(value) && value.expressions.length === 0)) {
    return false;
  }
  // The host's own objects (`window`, `document.body`, `console`) are not program data: the
  // receiver of `window['sdk'](item)` is the global object, whose graph is the whole page.
  return !hostPath(module, value) && !globalObject(module, value);
}

/** `globalThis`, `window` or `self`, naming the global object. */
function globalObject(module: Module, node: Node): boolean {
  return is.Identifier(node) && ['globalThis', 'window', 'self'].includes(node.name) && module.referenceOf(node)?.binding === null;
}

/**
 * A host function's call given a value foreign code made: the host may run that value's code
 * (a setter, `toJSON`, an iterator) with the others. A known method decides by its name.
 */
function hostGivenForeign(module: Module, call: Call): boolean {
  if (handsToForeign(module, call) || !hostPath(module, call.callee)) return false;
  return call.arguments.some((argument) => mayBeForeign(module, argument));
}

/**
 * Whether a call's value may hold what foreign code made, where no registration inside the
 * program does: not the program's own function, whose own crossings register what it returns.
 */
function givesForeign(module: Module, call: Call): boolean {
  const callee = unwrapExpression(call.callee);
  if (is.Identifier(callee) && programFunctionOf(module, callee) !== null) return false;
  return mayBeForeign(module, call);
}

/** A member read of what foreign code made: an object foreign code made, or a global through the global object. */
function readsForeign(module: Module, member: Member): boolean {
  return mayBeForeign(module, member.object) || foreignGlobalMember(module, member);
}

/** A read, by its own name, of a global no host defines. */
function foreignGlobalRead(module: Module, identifier: Extract<Node, { type: 'Identifier' }>): boolean {
  const reference = module.referenceOf(identifier);
  if (reference === null || reference.binding !== null || reference.isWrite || reference.inTypePosition) return false;
  return foreignGlobal(module, identifier.name);
}

/** An assignment target whose setter is foreign code's, or a global foreign code reads. */
function setsForeign(module: Module, target: Node): boolean {
  if (is.MemberExpression(target)) {
    if (mayBeForeign(module, target.object)) return true;
    // `document.app = state`: a browser object, which other code can read.
    const path = hostSteps(module, target);
    if (path !== null && path.length >= 2) return true;
    // `window.app = state`, `globalThis.app = state`: a global, unless a host defines it.
    const object = unwrapExpression(target.object);
    return is.Identifier(object) && ['globalThis', 'window', 'self'].includes(object.name)
      && module.referenceOf(object)?.binding === null && !hostPath(module, target);
  }
  // `app = state` with no declaration: a global.
  if (is.Identifier(target)) {
    const reference = module.referenceOf(target);
    return reference !== null && reference.binding === null && !hostPath(module, target);
  }
  return false;
}

/**
 * The chain a node is the whole value of, `undefined` when it is in no chain, and `null` when it
 * is a link inside one: a wrapper there would end the chain's short-circuit.
 */
function chainOf(module: Module, node: Node): Node | null | undefined {
  let current: Node = node;
  for (let parent = module.parentOf(node); parent !== null; current = parent, parent = module.parentOf(parent)) {
    if (is.ChainExpression(parent)) return unwrapExpression(parent.expression) === node ? parent : null;
    const spine = is.ParenthesizedExpression(parent) || is.TSNonNullExpression(parent)
      || (is.MemberExpression(parent) && parent.object === current)
      || (is.CallExpression(parent) && parent.callee === current);
    if (!spine) return undefined;
  }
  return undefined;
}

/** Whether the program uses a value: not one an expression statement drops. */
function valueUsed(module: Module, node: Node): boolean {
  return !is.ExpressionStatement(outerParent(module, node));
}

/**
 * Whether a node stands where its value is used as it is, so a wrapper giving it back changes
 * nothing: not an assignment, update, `delete` or loop target, not a callee or a tag (whose `this`
 * a wrapper would lose), not the object of a further member (the outermost read is wrapped), not
 * the operand of `typeof` (an absent global throws once wrapped), not a key, not a dropped value.
 */
function valuePosition(module: Module, node: Node): boolean {
  let current: Node = node;
  let parent = module.parentOf(node);
  while (parent !== null && (is.ParenthesizedExpression(parent) || is.TSNonNullExpression(parent)
    || is.TSAsExpression(parent) || is.TSSatisfiesExpression(parent))) {
    current = parent;
    parent = module.parentOf(parent);
  }
  if (parent === null || is.ExpressionStatement(parent)) return false;
  if (is.AssignmentExpression(parent) && parent.left === current) return false;
  if (is.UpdateExpression(parent)) return false;
  if (is.UnaryExpression(parent) && (parent.operator === 'delete' || parent.operator === 'typeof')) return false;
  if ((is.ForInStatement(parent) || is.ForOfStatement(parent)) && parent.left === current) return false;
  if ((is.CallExpression(parent) || is.NewExpression(parent)) && parent.callee === current) return false;
  if (is.TaggedTemplateExpression(parent) && parent.tag === current) return false;
  if (is.MemberExpression(parent) && parent.object === current) return false;
  if ((is.Property(parent) || is.MethodDefinition(parent) || is.PropertyDefinition(parent)) && parent.key === current && !parent.computed) return false;
  if (is.ExportSpecifier(parent) || is.ImportSpecifier(parent) || is.LabeledStatement(parent)) return false;
  if (is.ObjectPattern(parent) || is.ArrayPattern(parent) || is.AssignmentPattern(parent) || is.RestElement(parent)) return false;
  return true;
}
