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
 *
 * A crossing also tells the runtime that foreign code ran, where the program names it: the wrapper
 * coming in is `fromForeign`, and a call the runtime makes says that its callee is foreign
 * (`namesForeignCallee`). Only then does the next boundary compare everything foreign code can
 * touch. So a call of a package that hands and gives nothing (`tick()`) is wrapped too, and one
 * handed only a callback (`store.subscribe(() => …)`) is made by the runtime, which then knows
 * that foreign code may call into the program. Where the callee cannot be traced the wrapper is
 * `touchedByForeign`, which says nothing, and the runtime finds out itself.
 * None of this applies to a program with no foreign code (`inForeignProgram`).
 */
import { b, walk, type Binding, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { expression, statement } from '../../core/emit/quote';
import { patternNames } from '../../core/emit/patterns';
import { alwaysPrimitive, containsJsx } from '../../core/plan/template';
import { DETERMINISTIC_GLOBALS, hasDynamicScope } from '../../optimize/closed-lists';
import { methodFact } from '../../optimize/method-facts';
import type { Names } from '../../core/emit/names';
import { enclosingFunction, findAll, type Module } from '../../core/syntax';
import { returnsOnly } from './plan';
import {
  certainlyForeign, foreignGlobal, foreignGlobalMember, handsToForeign, hostPath, hostSteps, inForeignProgram, mayBeForeign,
  mayRunForeignCode, namesForeignCallee, outerParent, programFunctionOf, unwrapExpression,
} from './foreign-values';

type Call = Extract<Node, { type: 'CallExpression' | 'NewExpression' }>;
type Member = Extract<Node, { type: 'MemberExpression' }>;

/** What a crossing puts around a value, which gives it back unchanged. */
type Wrapper = (value: Node) => Node;

/** Where a crossing's wrappers go (`planForeignCrossings`). */
export interface CrossingOutput {
  readonly runtime: string;
  readonly names: Names;
  readonly replacements: Map<Node, Node>;
  /** The module's last statements: registrations after an exported declaration. */
  readonly trailing: Statement[];
  /** Optional chains rewritten to keep their short-circuit (`core/emit/chains.ts`): a wrapper goes around that. */
  readonly chains: ReadonlySet<Node>;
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
  let chains!: ReadonlySet<Node>;
  const touched: Wrapper = (value) => expression('$$runtime.touchedByForeign($$value)', { runtime, value });
  // Coming in from code the program names as foreign: that code ran, or may have.
  const received: Wrapper = (value) => expression('$$runtime.fromForeign($$value)', { runtime, value });
  // Foreign code ran, or is about to, and what stands here is no value of its making.
  const ran: Wrapper = (value) => expression('$$runtime.touchedAfter($$value)', { runtime, value });
  const set = (node: Node, value: Node) => {
    if (!replacements.has(node)) replacements.set(node, value);
  };
  const crossedChains = new Set<Node>();
  /** Wraps the value of `node`, which may be a chain rewritten to keep its short-circuit. */
  const cross = (node: Node, wrapped: Wrapper) => {
    if (!chains.has(node)) set(node, wrapped(node));
    else if (!crossedChains.has(node)) replacements.set(node, wrapped(replacements.get(node)!));
    crossedChains.add(node);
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
        const hands = handsToForeign(module, node);
        const known = runsNamedForeign(module, node, hands);
        // A call rendering markup (`Array.from(rows, (row) => <li>…</li>)`) gives nodes, not data,
        // and the markup's emitter owns it.
        const back = !containsJsx(node) && !onlyLeadsToForeignCall(module, node)
          && (known || valueUsed(module, node) && (hands || givesForeign(module, node)));
        const actuallyHands = out && (callHandsAnyValue(module, node, hands) || known && handsCallback(node));
        const came = known || givesForeign(module, node) ? received : touched;
        if (!actuallyHands && !back) return;
        if (actuallyHands) {
          const spread = node.arguments.some((argument) => is.SpreadElement(argument));
          for (const argument of node.arguments) {
            if (spread || crossingValue(module, argument)) wrappedArguments.add(unwrapExpression(argument));
          }
        }
        // What the call hands is registered after everything the call evaluates, right before
        // it, by the runtime making the call from what the program's code found (`callHanded`).
        // (Planned now, built when the crossings are applied, which names the runtime.)
        const handed = actuallyHands ? handedCall(module, node, node, () => runtime, hands) : null;
        if (handed !== null) {
          // The runtime registers what a call it knows to be foreign gives back.
          crossings.push(() => set(node, back && !known ? came(handed([])) : handed([])));
          return;
        }
        crossings.push(() => {
          // Where the runtime cannot make the call (an optional chain, which may skip it, `super`,
          // a direct `eval`), the call stays the program's own and its arguments are handed through
          // `handedArguments`, which registers them once all are evaluated. A call containing
          // markup, which its emitter owns, keeps its node: each handed value is wrapped instead.
          const chain = chainOf(module, node);
          const markup = containsJsx(node);
          if (actuallyHands && markup) {
            for (const { node: value, spread } of handedValues(module, node, hands)) {
              if (!spread) set(value, touched(value));
            }
          }
          const call = actuallyHands && !markup ? withHandedArguments(module, node, hands, touched, node, runtime) : node;
          // `lib?.make()`: the chain is the value, which may stop before the call.
          if (back && chain === undefined) set(node, came(call));
          else if (call !== node) set(node, call);
          if (back && chain !== undefined && chain !== null) cross(chain, came);
        });
        return;
      }
      if (is.TaggedTemplateExpression(node) && handsToForeign(module, node)) {
        // The parts are registered after the last is evaluated, right before the tag runs.
        const callable = foundCallee(module, node.tag, node.tag, '') !== null;
        crossings.push(() => {
          const found = callable ? foundCallee(module, node.tag, node.tag, runtime) : null;
          if (found === null) {
            for (const part of node.quasi.expressions) if (crossingValue(module, part)) set(part, touched(part));
            if (valueUsed(module, node)) set(node, received(node));
            return;
          }
          const template = { ...node, tag: expression('$$runtime.templateOf', { runtime }) } as Node;
          // The runtime registers what the tag gives back.
          set(node, expression(`$$runtime.tagHanded($$found, $$template, ${handsReceiver(module, node.tag)})`, {
            runtime, found: found.node, template,
          }));
        });
        return;
      }
      if (is.MemberExpression(node)) {
        if (!readsForeign(module, node)) return;
        // `lib.value;` drops what the getter gives, and the getter ran.
        const dropped = !valueUsed(module, node);
        if (!dropped && !valuePosition(module, node)) return;
        crossings.push(() => {
          if (wrappedArguments.has(node)) return;
          const chain = chainOf(module, node);
          if (chain === null) return;
          cross(chain ?? node, dropped ? ran : received);
        });
        return;
      }
      if (is.Identifier(node)) {
        if (runsUnseen(module, node) && inPlainFunction(module, node)) {
          crossings.push(() => set(node, ran(node)));
          return;
        }
        if (!foreignGlobalRead(module, node) || !valuePosition(module, node)) return;
        crossings.push(() => {
          if (!wrappedArguments.has(node)) set(node, received(node));
        });
        return;
      }
      if (convertsForeign(module, node)) {
        // `${box}`, `box + 1`, `value instanceof Kind`: a `toString`, `valueOf` or `Symbol.hasInstance`
        // foreign code wrote runs.
        const wrapped = valueUsed(module, node) ? received : ran;
        if (inPlainFunction(module, node)) crossings.push(() => set(node, wrapped(node)));
        return;
      }
      if (is.AssignmentExpression(node)) {
        if (convertsAssigned(module, node) && inPlainFunction(module, node)) {
          // `text += box`: noted on the right, since the store is another emitter's.
          crossings.push(() => set(node.right, ran(node.right)));
          return;
        }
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
      if (is.AwaitExpression(node) && mayBeForeign(module, node.argument)) {
        // Foreign code ran until it settled, whether or not the program uses what it gives.
        crossings.push(() => set(node, received(node)));
        return;
      }
      if ((is.ForOfStatement(node)) && mayBeForeign(module, node.right)) {
        const bound = is.VariableDeclaration(node.left)
          ? node.left.declarations.flatMap((declarator) => patternNames(declarator.id))
          : patternNames(node.left);
        crossings.push(() => set(node.body, prepend(node.body, register(runtime, bound))));
        return;
      }
      if (is.VariableDeclaration(node)) {
        const parent = module.parentOf(node);
        if ((is.ForOfStatement(parent) || is.ForInStatement(parent)) && parent.left === node) return;
        for (const declarator of node.declarations) {
          if (is.Identifier(declarator.id) && declarator.init !== null
            && isFreshHostConstruction(module, declarator.init)
            && !isFreshPrimitiveContainer(module, declarator.init, new Set())
            && isNonEscapingFreshLocal(module, declarator.id, new Set())) {
            const init = unwrapExpression(declarator.init) as Extract<Node, { type: 'NewExpression' }>;
            for (const arg of init.arguments) {
              if (is.SpreadElement(arg) || !crossingValue(module, arg)) continue;
              const helper = isTemporaryDataContainer(arg) ? 'touchedValues' : 'touchedByForeign';
              crossings.push(() => set(arg, expression(`$$runtime.${helper}($$value)`, { runtime, value: arg })));
            }
          }
        }
        const destructured = node.declarations
          .filter((declarator) => !is.Identifier(declarator.id) && declarator.init !== null && mayBeForeign(module, declarator.init));
        if (destructured.length === 0) return;
        const bound = destructured.flatMap((declarator) => patternNames(declarator.id));
        // The value destructured is taken whole, wherever the declaration stands; what it reaches
        // through data properties is then touchable. What a getter gave a name is registered after
        // the binding, where that cannot disturb another emitter: at the module's end for the
        // module's own declarations (shared state rewrites those), not at all in a component's
        // body (its emitter owns each declaration, and its views of the name read it again),
        // and by one more declarator elsewhere.
        crossings.push(() => {
          for (const declarator of destructured) set(declarator.init!, received(declarator.init!));
        });
        // `const { value: {} } = lib` binds nothing, and still ran the getter.
        if (bound.length === 0) return;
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
      if (is.CatchClause(node)) {
        const parent = module.parentOf(node);
        if (!is.TryStatement(parent) || !mayRunForeignCode(module, parent.block)) return;
        // Foreign code that threw had run, and what notes that stands after it: here it is noted.
        const bound = node.param === null ? [] : patternNames(node.param);
        crossings.push(() => set(node.body, prepend(node.body, register(runtime, bound))));
      }
    },
  });
  return crossings.map((crossing) => (output) => {
    ({ runtime, names, replacements, trailing, chains } = output);
    crossing();
  });
}

/**
 * An observed call's crossings (`mutations.ts`), which the observation copies itself: `copied` is
 * its copy of `call`, given back with what it hands wrapped, and `back` says whether to wrap its
 * value in `fromForeign`: it comes from code the program names as foreign, and the runtime does not
 * make the call or start its observations, so nothing else says that code ran. `hold` names an
 * optional call's observations, and declares the name where asked (`optionalCall`).
 */
export function observedCrossing(
  module: Module, call: Node, copied: Node, runtime: string, hold: (declared: boolean) => string,
): { readonly call: Node; readonly back: boolean; readonly made: ((observing: readonly Node[]) => Node) | null } {
  const none = { call: copied, back: false, made: null };
  if (!inForeignProgram(module) || (!is.CallExpression(call) && !is.NewExpression(call))) return none;
  if (!is.CallExpression(copied) && !is.NewExpression(copied)) return none;
  const touched = (value: Node): Node => expression('$$runtime.touchedByForeign($$value)', { runtime, value });
  const hands = handsToForeign(module, call);
  const out = hands || hostGivenForeign(module, call);
  const made = out
    ? handedCall(module, call, copied, runtime, hands) ?? optionalCall(module, call, copied, runtime, hands, hold)
    : null;
  if (made !== null) return { call: copied, back: false, made };
  const back = !containsJsx(call)
    && (runsNamedForeign(module, call, hands) || !hands && valueUsed(module, call) && givesForeign(module, call));
  return { call: out ? withHandedArguments(module, call, hands, touched, copied, runtime) : copied, back, made: null };
}

/**
 * The call made by the runtime once it has registered what the call hands (`callHanded`,
 * `constructHanded`): the callee as the program's code finds it (a method read from its receiver
 * before the arguments, `methodOf`), every argument evaluated into an array in order (a spread
 * iterated there, as the call would), then the observations of the call started, the handed
 * values registered, the call made with the language's own `Reflect`, and the observations
 * finished. Built on `copied`, decided on the authored `call`. Null where the runtime cannot make
 * the call as written: an optional chain, which may skip it; `super`; a direct `eval`; and a call
 * containing markup, which its emitter owns.
 */
function handedCall(
  module: Module, call: Call, copied: Node, runtimeName: string | (() => string), hands: boolean,
): ((observing: readonly Node[]) => Node) | null {
  const runtimeOf = () => typeof runtimeName === 'string' ? runtimeName : runtimeName();
  const known = runsNamedForeign(module, call, hands);
  if (!is.CallExpression(copied) && !is.NewExpression(copied)) return null;
  if (containsJsx(call) || chainOf(module, call) !== undefined || (is.CallExpression(call) && call.optional)) return null;
  const spread = call.arguments.some((argument) => is.SpreadElement(argument));
  const handedIndices: number[] = [];
  if (!spread) {
    call.arguments.forEach((argument, index) => {
      if (!crossingValue(module, argument) || isFreshHostConstruction(module, argument)) return;
      handedIndices.push(isTemporaryDataContainer(argument) ? -1 - index : index);
    });
  }
  const handed = spread ? 'true' : `[${handedIndices.join(', ')}]`;
  const buildArgs = (runtime: string) => b.ArrayExpression({
    elements: copied.arguments.map((copiedArg, index) => {
      const authoredArg = call.arguments[index]!;
      if (!spread && isFreshHostConstruction(module, authoredArg)) {
        return wrapFreshHostArgs(module, unwrapExpression(authoredArg) as Extract<Node, { type: 'NewExpression' }>, copiedArg, runtime);
      }
      return copiedArg;
    }) as never,
  });
  const tail = (observing: readonly Node[]) => observing.length === 0 ? '' : `, ${observing.map((_, index) => `$$observe${index}`).join(', ')}`;
  const named = (observing: readonly Node[]) => Object.fromEntries(observing.map((observe, index) => [`observe${index}`, observe]));
  if (is.NewExpression(call)) {
    if (is.Super(unwrapExpression(call.callee))) return null;
    return (observing) => {
      const runtime = runtimeOf();
      return expression(`$$runtime.constructHanded($$callee, $$args, ${handed}${tail(observing)})`, {
        runtime, callee: copied.callee, args: buildArgs(runtime), ...named(observing),
      });
    };
  }
  if (foundCallee(module, call.callee, copied.callee, '') === null) return null;
  const authoredCallee = unwrapExpression(call.callee);
  const handsRecv = hands && handsReceiver(module, call.callee);
  const freshHostRecv = handsRecv && is.MemberExpression(authoredCallee)
    && isFreshHostConstruction(module, authoredCallee.object);
  const receiverFlag: string = !handsRecv || freshHostRecv
    ? 'false'
    : is.MemberExpression(authoredCallee) && isTemporaryDataContainer(authoredCallee.object)
      ? '2'
      : 'true';
  return (observing) => {
    const runtime = runtimeOf();
    let copiedCallee = copied.callee;
    if (freshHostRecv && is.MemberExpression(authoredCallee) && is.MemberExpression(unwrapExpression(copiedCallee))) {
      const builtCallee = unwrapExpression(copiedCallee) as Extract<Node, { type: 'MemberExpression' }>;
      copiedCallee = {
        ...builtCallee,
        object: wrapFreshHostArgs(
          module,
          unwrapExpression(authoredCallee.object) as Extract<Node, { type: 'NewExpression' }>,
          builtCallee.object,
          runtime,
        ),
      } as never;
    }
    return expression(`$$runtime.callHanded($$found, $$args, ${handed}, ${receiverFlag}${tail(observing)})`, {
      runtime, found: foundCallee(module, call.callee, copiedCallee, runtime, known)!.node, args: buildArgs(runtime), ...named(observing),
    });
  };
}

/** The operators that run no code of their operands'. */
const COMPARES_AS_IS = new Set(['===', '!==']);
/** The assignments that store the value as it is, converting neither side. */
const STORES_AS_IS = new Set(['=', '??=', '||=', '&&=']);

/** Whether an operand is a value foreign code made, by its name alone: a member read or a call is a crossing of its own. */
function namesForeign(module: Module, operand: Node): boolean {
  const value = unwrapExpression(operand);
  return is.Identifier(value) && mayBeForeign(module, value);
}

/**
 * Whether an expression runs code of a value foreign code made: turning it into text or a number
 * (`toString`, `valueOf`), or asking it `instanceof` or `in` (`Symbol.hasInstance`, a proxy's traps).
 */
function convertsForeign(module: Module, node: Node): boolean {
  const named = (operand: Node) => namesForeign(module, operand);
  // A tag gets the parts as they are.
  if (is.TemplateLiteral(node)) return !is.TaggedTemplateExpression(module.parentOf(node)) && node.expressions.some(named);
  if (is.BinaryExpression(node)) return !COMPARES_AS_IS.has(node.operator) && (named(node.left) || named(node.right));
  if (is.UpdateExpression(node)) return named(node.argument);
  return is.UnaryExpression(node) && ['+', '-', '~'].includes(node.operator) && named(node.argument);
}

/** `text += box`, `box -= 1`: an assignment that converts both sides. */
function convertsAssigned(module: Module, node: Extract<Node, { type: 'AssignmentExpression' }>): boolean {
  return !STORES_AS_IS.has(node.operator) && (namesForeign(module, node.left) || namesForeign(module, node.right));
}

/**
 * Whether a foreign value's name stands where the language runs its code with no call or read in
 * sight: as a property key (`map[box]`, `{ [box]: 1 }`, converted to text), spread (its iterator,
 * its getters), or looped over (`for … in` asks a proxy, `for … of` starts its iterator).
 */
function runsUnseen(module: Module, identifier: Extract<Node, { type: 'Identifier' }>): boolean {
  const node = outermostWrapping(module, identifier);
  const parent = module.parentOf(node);
  const stands = is.SpreadElement(parent)
    || is.MemberExpression(parent) && parent.computed && parent.property === node
    || (is.Property(parent) || is.MethodDefinition(parent) || is.PropertyDefinition(parent)) && parent.computed && parent.key === node
    || (is.ForInStatement(parent) || is.ForOfStatement(parent)) && parent.right === node
    || is.YieldExpression(parent) && parent.delegate;
  return stands && mayBeForeign(module, identifier);
}

/** The parentheses and type notes around a node, up to the outermost. */
function outermostWrapping(module: Module, node: Node): Node {
  let current = node;
  let parent = module.parentOf(node);
  while (is.ParenthesizedExpression(parent) || is.TSNonNullExpression(parent) || is.TSAsExpression(parent) || is.TSSatisfiesExpression(parent)) {
    current = parent;
    parent = module.parentOf(parent);
  }
  return current;
}

/**
 * Whether a node runs in a function that makes no markup. Where a page is rendered its emitter
 * owns the expression, and nothing is compared until the next boundary.
 */
function inPlainFunction(module: Module, node: Node): boolean {
  const fn = enclosingFunction(module, node);
  return fn !== null && !containsJsx(fn);
}

/** Whether the program names the foreign code a call runs: its callee, or a value a host function is given. */
function runsNamedForeign(module: Module, call: Call, hands: boolean): boolean {
  return hands ? namesForeignCallee(module, call) : hostGivenForeign(module, call);
}

/** Whether a call is handed a function written there, on its own or in an options object. */
function handsCallback(call: Call): boolean {
  return call.arguments.some((argument) => {
    const value = unwrapExpression(argument);
    return is.Function(value) || is.ObjectExpression(value)
      && value.properties.some((property) => is.Property(property) && is.Function(unwrapExpression(property.value as Node)));
  });
}

/**
 * Whether a call's value goes no further than the next foreign call: it is what is called, or what
 * a method is called on (`z.string()` in `z.string().trim()`). The program never holds it, so
 * nothing of the program's can read it, and what the next call gives back is registered itself.
 * One schema of a validation library registered every step of every chain (2026-12-24).
 */
function onlyLeadsToForeignCall(module: Module, node: Node): boolean {
  const parent = outerParent(module, node);
  if ((is.CallExpression(parent) || is.NewExpression(parent)) && unwrapExpression(parent.callee) === node) return true;
  if (!is.MemberExpression(parent) || unwrapExpression(parent.object) !== node) return false;
  const call = outerParent(module, parent);
  return is.CallExpression(call) && unwrapExpression(call.callee) === parent && namesForeignCallee(module, call);
}

/**
 * A call an optional chain may skip, still the program's own, whose observations start once its
 * arguments are evaluated (`runtime`, `observeOptional`, told whether the callee is named foreign):
 * `o.finish(sdk?.log(...o.args([rows[5].id], [0])))`. Started around the whole call instead, as
 * the calls below are, they cannot know what it hands, so they register all that its arguments
 * name (`rows`).
 *
 * Null where that is the only registration something gets, or where the call cannot be rebuilt:
 * - the receiver is the program's own (`box.tick?.()`): a wrapper around it would end the chain;
 * - the call is `super`'s, a direct `eval`'s, or contains markup;
 * - finding the callee suspends: the held observations could then be another run's.
 * A link inside a longer chain (`sdk?.log(x).id`) may be wrapped: the chain was tested before it
 * (`core/emit/chains.ts`).
 */
function optionalCall(
  module: Module, call: Call, copied: Node, runtime: string, hands: boolean, hold: (declared: boolean) => string,
): ((observing: readonly Node[]) => Node) | null {
  if (!is.CallExpression(call) || !is.CallExpression(copied) || containsJsx(call)) return null;
  if (!call.optional && !mayShortCircuit(call.callee)) return null;
  const callee = unwrapExpression(call.callee);
  if (is.Super(callee) || (is.MemberExpression(callee) && is.Super(callee.object))) return null;
  if (is.Identifier(callee) && callee.name === 'eval' && module.referenceOf(callee)?.binding === null) return null;
  if (hands && is.MemberExpression(callee) && crossingValue(module, callee.object) && !certainlyForeign(module, callee.object)) {
    return null;
  }
  if (suspends(call.callee)) return null;

  const known = runsNamedForeign(module, call, hands);
  const handed = handedPositions(module, call);
  // An `await` in the arguments cannot move into a function, so there a variable holds them. Its
  // two reads stand before the arguments are evaluated, so a later run cannot replace it between.
  const variable = suspends(call);
  const held = hold(variable);
  const args = expression(`$$held.args($$args, ${handed})`, {
    held, args: b.ArrayExpression({ elements: copied.arguments as never }),
  });
  const made = { ...copied, arguments: [b.SpreadElement({ argument: args } as never)] } as Node;

  return (observing) => {
    const observations = expression(`$$runtime.observeOptional(${[known, ...observing.map((_, index) => `$$observe${index}`)].join(', ')})`, {
      runtime, ...Object.fromEntries(observing.map((observe, index) => [`observe${index}`, observe])),
    });
    return variable
      ? expression('($$held = $$observations, $$held.finish($$made))', { held, made, observations })
      : expression('(($$held) => $$held.finish($$made))($$observations)', { held, made, observations });
  };
}

/** Whether evaluating `node` may suspend: an `await` or a `yield` of its own function. */
function suspends(node: Node): boolean {
  return findAll(node, 'AwaitExpression').length > 0 || findAll(node, 'YieldExpression').length > 0;
}

/**
 * What a call calls, found as its code finds it: `methodOf(receiver, key)` for a method, the
 * receiver and then the key evaluated and the method read before any argument; `calleeOf(f)`
 * otherwise, called on `undefined`. `known`: the program names the callee as foreign code
 * (`runsNamedForeign`). Null for `super`, a private method and a direct `eval`.
 */
function foundCallee(module: Module, authored: Node, copied: Node, runtime: string, known = false): { node: Node } | null {
  const foreign = known ? ', true' : '';
  const callee = unwrapExpression(authored);
  const built = unwrapExpression(copied);
  if (is.Super(callee) || mayShortCircuit(authored)) return null;
  if (is.Identifier(callee) && callee.name === 'eval' && module.referenceOf(callee)?.binding === null) return null;
  if (is.MemberExpression(callee)) {
    if (is.Super(callee.object) || is.PrivateIdentifier(callee.property) || callee.optional || !is.MemberExpression(built)) return null;
    const key = built.computed ? built.property : b.Literal({ value: (built.property as { name: string }).name, raw: JSON.stringify((built.property as { name: string }).name) } as never);
    return { node: expression(`$$runtime.methodOf($$object, $$key${foreign})`, { runtime, object: built.object, key }) };
  }
  return { node: expression(`$$runtime.calleeOf($$callee${foreign})`, { runtime, callee: copied }) };
}

/**
 * Whether evaluating a callee may stop at an optional link and give `undefined`
 * (`(sdk?.methods.send)(…)`, parenthesized so the call is not in the chain). The call still
 * evaluates its arguments and then fails, and when the chain does not stop the method keeps its
 * receiver: neither can be done by reading the method early (an eighth review, 2026-12-05), so
 * such a call stays the program's own (`handedArguments`).
 */
function mayShortCircuit(node: Node): boolean {
  for (let current: Node = node; ;) {
    if (is.ChainExpression(current)) return true;
    if (is.ParenthesizedExpression(current) || is.TSNonNullExpression(current) || is.TSAsExpression(current)
      || is.TSSatisfiesExpression(current)) {
      current = current.expression;
    } else if (is.MemberExpression(current)) {
      if (current.optional) return true;
      current = current.object;
    } else if (is.CallExpression(current)) {
      if (current.optional) return true;
      current = current.callee;
    } else {
      return false;
    }
  }
}

/**
 * Whether a method's receiver is handed with the call: anything but what foreign code certainly
 * made, which is registered already. One that only may be foreign (`(ready ? box : sdk).attach()`)
 * may be program data, which nothing else registers.
 */
function handsReceiver(module: Module, authored: Node): boolean {
  const callee = unwrapExpression(authored);
  return is.MemberExpression(callee) && !is.Super(callee.object) && !callee.optional
    && crossingValue(module, callee.object) && !certainlyForeign(module, callee.object);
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
 * The call, still the program's own, with what it hands registered: its arguments evaluated into
 * an array, in order (a spread iterated there), registered once all are, then spread into the
 * call (`handedArguments`); and the receiver, when `receiver` (program data a method foreign code
 * made is called on), where it stands. Not a receiver inside an optional chain, whose
 * short-circuit a wrapper would end, nor `super`. A call containing markup keeps its arguments:
 * each crossing one is wrapped where it stands.
 */
function withHandedArguments(
  module: Module, call: Call, receiver: boolean, touched: (value: Node) => Node, into: Node = call, runtime = '',
): Node {
  // Decided on the authored call; built on `into`, a copy of it where an observation made one.
  const copied = into as Call;
  const markup = containsJsx(call);
  const foreign = runsNamedForeign(module, call, receiver) ? ', true' : '';
  const handed = handedPositions(module, call);
  const args = markup
    ? copied.arguments.map((argument, index) => {
      const authored = call.arguments[index]!;
      return is.SpreadElement(authored) || !crossingValue(module, authored) ? argument : touched(argument);
    })
    : copied.arguments.length === 0
    ? []
    : [b.SpreadElement({
      argument: expression(`$$runtime.handedArguments($$args, ${handed}${foreign})`, {
        runtime, args: b.ArrayExpression({ elements: copied.arguments as never }),
      }),
    } as never)];
  let callee = copied.callee;
  const target = unwrapExpression(call.callee);
  // A receiver foreign code made is its own already, registered where it came in.
  if (receiver && is.MemberExpression(target) && !is.Super(target.object) && chainOf(module, call) === undefined
    && !target.optional && crossingValue(module, target.object) && !certainlyForeign(module, target.object)
    && target === call.callee && is.MemberExpression(callee)) {
    callee = { ...callee, object: touched(callee.object) } as typeof callee;
  }
  return { ...copied, arguments: args, callee } as Node;
}

/**
 * Which arguments of a call the runtime registers, by position, as `registerArguments` takes them:
 * `true` for all where a spread makes positions unknown, and `-1 - i` for one that is a literal
 * only holding the values handed (`isTemporaryDataContainer`).
 */
function handedPositions(module: Module, call: Call): string {
  if (call.arguments.some((argument) => is.SpreadElement(argument))) return 'true';
  const positions = call.arguments.flatMap((argument, index) => {
    if (!crossingValue(module, argument)) return [];
    return [isTemporaryDataContainer(argument) ? -1 - index : index];
  });
  return `[${positions.join(', ')}]`;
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
    && !target.optional && crossingValue(module, target.object) && !certainlyForeign(module, target.object)) {
    values.push({ node: target.object, spread: false });
  }
  return values;
}

/** Whether `call` actually has a receiver or at least one argument worth registering with foreign code. */
function callHandsAnyValue(module: Module, call: Call, hands: boolean): boolean {
  if (call.arguments.some((argument) => is.SpreadElement(argument) || crossingValue(module, argument))) {
    return true;
  }
  return is.CallExpression(call) && hands && handsReceiver(module, call.callee);
}

/** Whether `node` always evaluates to a JS primitive (`undefined`, literals, operators, primitive coercions). */
function isPrimitiveExpression(module: Module, node: Node): boolean {
  const value = unwrapExpression(node);
  if (alwaysPrimitive(value as import('yuku').Expression, (id) => (
    (id.name === 'undefined' || id.name === 'NaN' || id.name === 'Infinity')
    && module.referenceOf(id)?.binding === null
  ))) {
    return true;
  }
  if (is.CallExpression(value)) {
    const callee = unwrapExpression(value.callee);
    if (is.Identifier(callee) && DETERMINISTIC_GLOBALS.has(callee.name) && module.referenceOf(callee)?.binding === null) {
      return true;
    }
    if (is.MemberExpression(callee) && !callee.computed && is.Identifier(callee.property)
      && methodFact(callee.property.name)?.primitive === true && !mayBeForeign(module, callee.object)) {
      return true;
    }
  }
  return false;
}

/**
 * A value worth registering: not a primitive, a function, a class, a host object, a fresh
 * primitive-only object/array literal (`{ month: 'long' }`), a fresh host constructor with
 * primitive arguments (`new Date(2026, m, d)`), or a non-escaping local holding such a fresh
 * value inside a synchronous plain function. None of those can leave any reference in program
 * state after the call returns unless the call returns it (which `touchedByForeign` catches).
 */
function crossingValue(module: Module, node: Node, visiting = new Set<Node>()): boolean {
  const value = unwrapExpression(node);
  if (is.Literal(value) || is.Function(value) || is.Class(value) || isPrimitiveExpression(module, value)) {
    return false;
  }
  // The host's own objects (`window`, `document.body`, `console`) are not program data: the
  // receiver of `window['sdk'](item)` is the global object, whose graph is the whole page.
  if (hostPath(module, value) || globalObject(module, value)) {
    return false;
  }
  if (isFreshPrimitiveContainer(module, value, visiting)) {
    return false;
  }
  if (is.Identifier(value) && isNonEscapingFreshLocal(module, value, visiting)) {
    return false;
  }
  return true;
}

/** Whether `node` allocates a brand-new container/host object that carries no crossing program references. */
function isFreshPrimitiveContainer(module: Module, node: Node, visiting: Set<Node>): boolean {
  const value = unwrapExpression(node);
  if (is.ObjectExpression(value)) {
    return value.properties.every((property) => {
      if (!is.Property(property) || property.kind !== 'init') return false;
      return !crossingValue(module, property.value as Node, visiting);
    });
  }
  if (is.ArrayExpression(value)) {
    return value.elements.every((element) => element === null
      || (!is.SpreadElement(element) && !crossingValue(module, element, visiting)));
  }
  if (is.NewExpression(value)) {
    return hostPath(module, value.callee)
      && value.arguments.every((argument) => !is.SpreadElement(argument) && !crossingValue(module, argument, visiting));
  }
  return false;
}

/**
 * A plain inline object/array literal (`{ timeZone: tz, hour: 'numeric' }`, `[a, b]`) that no
 * variable in the program holds. Only its own property/element values can be held by program
 * roots; registering only those values keeps discarded options/tuple objects off `touchable`.
 */
function isTemporaryDataContainer(node: Node): boolean {
  const value = unwrapExpression(node);
  if (is.ObjectExpression(value)) {
    return value.properties.every((property) => {
      if (is.SpreadElement(property)) return true;
      if (!is.Property(property) || property.kind !== 'init' || property.method) return false;
      const proto = (!property.computed && is.Identifier(property.key) && property.key.name === '__proto__')
        || (is.Literal(property.key) && property.key.value === '__proto__');
      return !proto;
    });
  }
  return is.ArrayExpression(value);
}

/**
 * A brand-new host construction (`new Date(time)`, `new Intl.DateTimeFormat(loc, opts)`) with no
 * spread or foreign arguments. No reactive root can hold the newly constructed instance itself;
 * registering only its crossing constructor arguments preserves soundness without watching the
 * discarded wrapper.
 */
function isFreshHostConstruction(module: Module, node: Node): node is Extract<Node, { type: 'NewExpression' }> {
  const value = unwrapExpression(node);
  if (!is.NewExpression(value) || proxyConstruction(module, value) !== null) return false;
  if (!hostPath(module, value.callee)) return false;
  const callee = unwrapExpression(value.callee);
  if (is.Identifier(callee) && callee.name === 'Function') return false;
  return value.arguments.every((argument) => !is.SpreadElement(argument) && !mayBeForeign(module, argument));
}

/** Wrap only the crossing arguments of a fresh `new HostCtor(...)` expression without mutating `copied`. */
function wrapFreshHostArgs(
  module: Module,
  authored: Extract<Node, { type: 'NewExpression' }>,
  copied: Node,
  runtime: string,
): Node {
  const built = unwrapExpression(copied);
  if (!is.NewExpression(built) || built.arguments.length !== authored.arguments.length) return copied;
  let changed = false;
  const args = built.arguments.map((copiedArg, index) => {
    const authoredArg = authored.arguments[index]!;
    if (is.SpreadElement(authoredArg) || !crossingValue(module, authoredArg)) return copiedArg;
    changed = true;
    const helper = isTemporaryDataContainer(authoredArg) ? 'touchedValues' : 'touchedByForeign';
    return expression(`$$runtime.${helper}($$value)`, { runtime, value: copiedArg }) as never;
  });
  return changed ? { ...built, arguments: args } as Node : copied;
}

/** Whether `node` produces a fresh object not retained outside its caller (direct allocation or pure factory call). */
function producesFreshObject(module: Module, node: Node, visiting: Set<Node>): boolean {
  const value = unwrapExpression(node);
  if (visiting.has(value)) return false;
  if (isFreshPrimitiveContainer(module, value, visiting) || isFreshHostConstruction(module, value)) return true;
  return is.CallExpression(value) && returnsOnly(module, value, producesFreshObject, visiting);
}

/**
 * A `const` local inside a synchronous non-component function, initialized to a fresh object
 * and only ever used as `local.prop` / `local.method(...)` in that same function frame (never
 * stored, returned, passed as an argument, or captured by a closure).
 */
function isNonEscapingFreshLocal(
  module: Module,
  identifier: Extract<Node, { type: 'Identifier' }>,
  visiting: Set<Node>,
): boolean {
  if (hasDynamicScope(module)) return false;
  const binding: Binding | null | undefined = module.referenceOf(identifier)?.binding;
  if (binding === undefined || binding === null || binding.declarations.length !== 1) return false;
  if (binding.references.some((ref) => !ref.inTypePosition && ref.isWrite)) return false;
  const name = binding.declarations[0]!;
  const fn = enclosingFunction(module, name);
  if (fn === null || !is.Function(fn) || fn.async || fn.generator || containsJsx(fn)) return false;
  const declarator = module.parentOf(name);
  if (!is.VariableDeclarator(declarator) || declarator.id !== name || declarator.init === null) return false;
  const declaration = module.parentOf(declarator);
  if (!is.VariableDeclaration(declaration) || declaration.kind !== 'const') return false;
  if (!producesFreshObject(module, declarator.init, visiting)) return false;

  return binding.references.every((ref) => {
    if (ref.inTypePosition) return true;
    if (enclosingFunction(module, ref.node) !== fn) return false;
    const parent = outerParent(module, ref.node);
    if (!is.MemberExpression(parent) || parent.object !== ref.node) return false;
    const outer = outerParent(module, parent);
    if (outer !== null && (
      (is.AssignmentExpression(outer) && outer.left === parent)
      || (is.UpdateExpression(outer) && outer.argument === parent)
      || (is.ForOfStatement(outer) && outer.left === parent)
      || (is.ForInStatement(outer) && outer.left === parent)
      || (is.UnaryExpression(outer) && outer.operator === 'delete' && outer.argument === parent)
    )) {
      return false;
    }
    return true;
  });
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
  // Through parentheses and the chain a link ends: `(sdk?.methods.send)(…)` is a callee, whose
  // receiver a wrapper would lose.
  while (parent !== null && (is.ParenthesizedExpression(parent) || is.TSNonNullExpression(parent)
    || is.TSAsExpression(parent) || is.TSSatisfiesExpression(parent) || is.ChainExpression(parent))) {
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
