/**
 * Optional chains a rewrite would cut in two (`wiki/compiler/core.md`, "Optional chains").
 *
 * In `sdk?.track(id).catch(f)`, with no `sdk`, JavaScript skips `.catch` too. A rewrite that wraps
 * a link in a call, `observe(…).finish(sdk?.track(id)).catch(f)`, ends the chain at the wrapper,
 * and `.catch` is read from undefined. Such a chain tests its optional link's object first and
 * runs the rest only past that test, where the links are plain and any of them may be wrapped.
 */
import type { Expression, Node, Statement } from 'yuku';
import { is } from 'yuku/utils';
import type { MutationPlan, ModulePlan } from '../plan/model';
import { deleteOf, findAll } from '../syntax';
import type { Names } from './names';
import { expression, identifier, statement } from './quote';

type Chain = Extract<Node, { type: 'ChainExpression' }>;
type Delete = Extract<Node, { type: 'UnaryExpression' }>;
type Link = Extract<Node, { type: 'MemberExpression' | 'CallExpression' }>;

/** The next link down a chain of member reads and calls, or null at its start. */
function chainLink(node: Node): Node | null {
  if (is.MemberExpression(node)) return node.object;
  if (is.CallExpression(node)) return node.callee;
  if (is.TSNonNullExpression(node)) return node.expression;
  return null;
}

/** Whether one of `ends` is a link of the chain, its last one included. */
export function hasLink(chain: Chain, ends: ReadonlySet<Node>): boolean {
  for (let node: Node | null = chain.expression; node !== null; node = chainLink(node)) {
    if (ends.has(node)) return true;
  }
  return false;
}

/** Every edit the module emits. */
function mutationsOf(plan: ModulePlan): readonly MutationPlan[] {
  const owners = [...plan.components.values(), ...plan.sharedOwners];
  return [...owners.flatMap((owner) => [...owner.mutations, ...owner.replayMutations]), ...plan.importedMutations ?? []];
}

/**
 * The links an edit's emission wraps or takes out of their chain (`features/handlers/mutations.ts`):
 * an observed call, which stands inside `finish(…)`, and the receiver of a call observed by its
 * receiver, which is passed in from outside. Not a known read (`items?.map(row)`), emitted as written.
 */
export function observedLinks(plan: ModulePlan): Set<Node> {
  const links = new Set<Node>();
  for (const { kind, operation, method, chained } of mutationsOf(plan)) {
    if (kind !== 'call' || method?.kind === 'read') continue;
    links.add(operation);
    if (chained === true && is.CallExpression(operation) && is.MemberExpression(operation.callee)) {
      links.add(operation.callee.object);
    }
  }
  return links;
}

/**
 * Gives each chain broken at a link of `ends` its tests, in module variables:
 *
 *     (_chainHead = sdk) == null ? void 0 : _chainHead.track(id).catch(f)
 *
 * A chain with several such links gets one test for each, innermost first, so any of them still
 * skips everything after it. A variable is read right after its test, before anything of the rest
 * runs, so a later run of the same code cannot replace it between. Every rewrite is a replacement
 * of an authored node, so later passes still reach inside.
 *
 * `own` are links of `ends` the caller has replaced itself, and how it wraps what this makes of one.
 * A link another pass already replaced stays as it was.
 *
 * Returns the chains it rewrote.
 */
export function keepShortCircuits(
  chains: readonly Chain[],
  ends: ReadonlySet<Node>,
  replacements: Map<Node, Node>,
  names: Names,
  declarations: Statement[],
  own?: { readonly links: ReadonlySet<Node>; readonly wrap: (rest: Node, link: Node) => Node },
  deletes: ReadonlyMap<Chain, Delete> = new Map(),
): Set<Node> {
  const temporary = (hint: string): string => {
    const name = names.fresh(hint);
    declarations.push(statement('let $$name;', { name }));
    return name;
  };

  /**
   * The outermost optional link from `start` down whose skip a wrapper would end. With
   * `anyLink`, every optional link counts: the caller reads on from it outside the chain.
   */
  const brokenLink = (start: Node | null, anyLink: boolean): Link | null => {
    let underWrap = anyLink;
    for (let node = start; node !== null; node = chainLink(node)) {
      underWrap ||= ends.has(node);
      if (underWrap && (is.MemberExpression(node) || is.CallExpression(node)) && node.optional) return node;
    }
    return null;
  };

  /** Rewrites the broken link from `start` down, adding the tests to pass before the chain goes on. */
  const lift = (start: Node | null, anyLink: boolean, tests: Expression[]): void => {
    const link = brokenLink(start, anyLink);
    if (link === null) return;
    const owned = own?.links.has(link) === true;
    if (replacements.has(link) && !owned) return;

    const head = temporary('_chainHead');
    let rest: Node;
    if (is.CallExpression(link) && is.MemberExpression(link.callee) && !is.Super(link.callee.object)
      && !replacements.has(link.callee)) {
      // `list.at?.(0)`: the method is called on the object it was read from. That object is read
      // outside its own chain here, so each of its optional links needs a test of its own.
      const method = link.callee;
      const receiver = temporary('_chainReceiver');
      lift(method.object, true, tests);
      const read = { ...method, object: identifier(receiver), optional: false } as Node;
      tests.push(method.optional
        ? expression('$$receiver = $$object', { receiver, object: method.object })
        : expression('($$receiver = $$object, $$head = $$read)', { receiver, object: method.object, head, read }));
      if (method.optional) tests.push(expression('$$head = $$read', { head, read }));
      // Bound, not `head.call(receiver, …)`: an emitter finds the arguments where the author put them.
      rest = { ...link, callee: expression('$$head.bind($$receiver)', { head, receiver }), optional: false } as Node;
    } else {
      // A short-circuit inside the object leaves it undefined, which this link's test catches.
      const object = is.MemberExpression(link) ? link.object : link.callee;
      lift(chainLink(object), false, tests);
      tests.push(expression('$$head = $$object', { head, object }));
      if (is.MemberExpression(link)) {
        rest = { ...link, object: identifier(head), optional: false } as Node;
      } else {
        // `super.save?.(x)` calls the method on this instance.
        const onThis = is.MemberExpression(link.callee) && is.Super(link.callee.object);
        rest = { ...link, callee: onThis ? expression('$$head.bind(this)', { head }) : identifier(head), optional: false } as Node;
      }
    }
    replacements.set(link, owned ? own!.wrap(rest, link) : rest);
  };

  const rewritten = new Set<Node>();
  for (const chain of chains) {
    const tests: Expression[] = [];
    const deletion = deletes.get(chain);
    if (deletion !== undefined && is.MemberExpression(chain.expression)) {
      // `delete own?.data.gone`: true with no `own`, and the key is not evaluated. The operand must
      // stay a property, so what holds it is tested, and the `delete` runs past the tests.
      let member = chain.expression;
      if (member.optional) {
        const head = temporary('_chainHead');
        lift(chainLink(member.object), false, tests);
        tests.push(expression('$$head = $$object', { head, object: member.object }));
        member = { ...member, object: identifier(head), optional: false };
      } else {
        lift(member.object, true, tests);
      }
      if (tests.length === 0) continue;
      const rest: Delete = { ...deletion, argument: member };
      // One planned as an edit is replaced again by its own emission, with the same tests.
      testedDeletes.set(deletion, { tests, rest });
      replacements.set(deletion, pastTests(tests, 'true', rest));
      rewritten.add(chain);
      continue;
    }
    lift(chainLink(chain.expression), false, tests);
    if (tests.length === 0) continue;
    const value = pastTests(tests, 'void 0', chain.expression);
    // A wrapper around the whole chain (a guard) keeps its key; the rewrite goes inside it.
    replacements.set(replacements.has(chain) ? chain.expression : chain, value);
    rewritten.add(chain);
  }
  return rewritten;
}

/** `rest` where every test finds a value, and `skipped` at the first that finds none. */
function pastTests(tests: readonly Expression[], skipped: 'void 0' | 'true', rest: Node): Node {
  return tests.reduceRight<Node>((then, test) => expression(`($$test) == null ? ${skipped} : $$rest`, { test, rest: then }), rest);
}

/** The tests a planned `delete` runs past, and that `delete`, reading what they found. */
const testedDeletes = new WeakMap<Node, { readonly tests: readonly Expression[]; readonly rest: Delete }>();

/** The edit `operation`, or for a `delete` with tests, what runs past them: `delete _chainHead.gone`. */
export function testedDelete(operation: Node): Node {
  return testedDeletes.get(operation)?.rest ?? operation;
}

/** `emitted`, which does the `delete` of `operation`, past the tests of its optional chain, if any. */
export function pastDeleteTests(operation: Node, emitted: Node): Node {
  const tested = testedDeletes.get(operation);
  return tested === undefined ? emitted : pastTests(tested.tests, 'true', emitted);
}

/**
 * Keeps the short-circuits of the chains the module's observed calls are links of, and of those a
 * planned `delete` takes apart (`delete own?.data.gone`), whose emission adds the tests itself
 * (`pastDeleteTests`). Not one `sources` also cuts, which the source flow rewrites with its own
 * reads (`features/sources/flow-dom.ts`).
 */
export function keepObservedChains(
  plan: ModulePlan,
  replacements: Map<Node, Node>,
  names: Names,
  declarations: Statement[],
): Set<Node> {
  const links = observedLinks(plan);
  const module = plan.module.module;
  // `delete this.data?.gone` in a class is no binding's edit (`features/handlers/receivers.ts`).
  const planned = new Set<Node | null>([
    ...mutationsOf(plan).flatMap((mutation) => mutation.kind === 'delete' ? [mutation.operation] : []),
    ...plan.receiverTargets.map((target) => deleteOf(module, target)),
  ]);
  if (links.size === 0 && planned.size === 0) return new Set();
  const sources = new Set(plan.sourceFlow?.memberObjects ?? []);
  const deletes = new Map<Chain, Delete>();
  const chains = findAll(module.program, 'ChainExpression').filter((chain) => {
    const deletion = deleteOf(module, chain);
    if (hasLink(chain, sources) || !(hasLink(chain, links) || (deletion !== null && planned.has(deletion)))) return false;
    if (deletion !== null) deletes.set(chain, deletion);
    return true;
  });
  return keepShortCircuits(chains, links, replacements, names, declarations, undefined, deletes);
}
