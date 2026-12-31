/** Lifecycle calls are recognized by binding; native control flow owns activation. */
import type { Expression, Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, isNamespaceImport } from '../../core/syntax';
import type { SemanticGraph } from '../../core/graph';
import type { InputQueries } from '../../core/graph/inputs';
import { certainlyForeign, inForeignProgram, mayBeForeign } from '../../core/plan/foreign-reads';
import type { LifecycleCallPlan, EffectGroupPlan } from '../../core/plan/model';
import { runnerOf, type Binding, type ResolvedModule } from '../../core/resolve';
import { importOf } from '../../core/resolve/exports';
import { functionValue, type FunctionNode } from '../../core/resolve/functions';
import { lifecycleKind } from '../../core/resolve/ambient';
import { isHandedOn, mayGiveCleanup } from './handed';

/**
 * What an effect goes by where it reads `binding` at `node`, and what tells it from the effect's other inputs. Of a whole
 * package (`import * as THREE from 'three'`) that is the one name it reads, `THREE.MathUtils`: with the package as the
 * input, every call of it compared all that it exports. Null for a package's class that is only made one of (`new
 * THREE.Mesh()`), since that reads nothing the page can change.
 */
function inputAt(
  module: ResolvedModule['module'], binding: Binding, node: Node,
): { readonly key: Binding | string; readonly node: Expression } | null {
  let input = node;
  let key: Binding | string = binding;
  const imported = importOf(binding);
  if (imported !== undefined && isNamespaceImport(imported) && certainlyForeign(module, node)) {
    const member = module.parentOf(node);
    if (is.MemberExpression(member) && member.object === node && !member.computed && is.Identifier(member.property)) {
      input = member;
      key = `${binding.name}.${member.property.name}`;
    }
  }
  const user = module.parentOf(input);
  if (is.NewExpression(user) && user.callee === input && imported !== undefined && certainlyForeign(module, input)) return null;
  return { key, node: input as Expression };
}

/** `view.scene`, as an input of its own. */
function memberInput(module: ResolvedModule['module'], node: Node): { readonly key: string; readonly node: Expression } {
  const member = module.parentOf(node) as Extract<Expression, { type: 'MemberExpression' }>;
  return { key: `${(node as Identifier).name}.${(member.property as Identifier).name}`, node: member };
}

type Identifier = Extract<Node, { type: 'Identifier' }>;
type Read = ReturnType<InputQueries['inputsOf']>['reads'][number];

/**
 * The names of which each member that the effect reads is an input, and not the whole object: `view` in
 * `openView(canvas, view.scene)`, where the effect only hands its members on. Of the component's object of props one such member
 * is enough, since each prop is compared by itself.
 */
function namesByMember(
  module: ResolvedModule['module'], owner: FunctionNode | undefined, callback: Node, reads: readonly Read[],
): ReadonlySet<Binding> {
  const names = new Map<Binding, { members: boolean; handed: number; reads: number }>();
  for (const { binding: named, reference } of reads) {
    const binding = named ?? reference.binding;
    if (binding === null) continue;
    const found = names.get(binding) ?? { members: true, handed: 0, reads: 0 };
    names.set(binding, found);
    const member = reference.file.parentOf(reference.node);
    found.members &&= reference.file === module && runnerOf(module, reference.node) === callback && is.Identifier(reference.node)
      && is.MemberExpression(member) && member.object === reference.node && !member.computed;
    found.reads++;
    if (found.members && isHandedOn(module, member!) && mayBeLibrarys(module, owner, member!)) found.handed++;
  }
  const props = owner?.params[0];
  return new Set([...names].filter(([binding, { members, handed, reads: all }]) => {
    return members && importOf(binding) === undefined && handed > 0 && (handed === all || is.Identifier(props) && binding.declarations.includes(props as never));
  }).map(([binding]) => binding));
}

/** Whether an input can be an object that a library made. Of a prop, only the parent knows. */
function mayBeLibrarys(module: ResolvedModule['module'], owner: FunctionNode | undefined, input: Node): boolean {
  if (!inForeignProgram(module)) return false;
  const name = is.MemberExpression(input) ? input.object : input;
  const binding = is.Identifier(name) ? module.referenceOf(name)?.binding : undefined;
  const parameter = owner?.params[0];
  const ofProps = parameter !== undefined && binding?.declarations.some((node) => node.start >= parameter.start && node.end <= parameter.end) === true;
  return ofProps || mayBeForeign(module, input);
}

export function planEffects(graph: SemanticGraph, queries: InputQueries, entry: ResolvedModule, components: ReadonlySet<Node>) {
  const module = entry.module;
  const calls: LifecycleCallPlan[] = [];
  for (const call of findAll(module.program, 'CallExpression')) {
    const kind = lifecycleKind(module, call);
    if (kind === null) continue;
    const owner = [...module.ancestors(call)].find((ancestor) => components.has(ancestor)) as FunctionNode | undefined;
    const callback = call.arguments[0];
    const inputs = new Map<Binding | string, Expression>();
    // Read in another way than to hand it on (`handed.ts`).
    const used = new Set<Binding | string>();
    let lasts = false;
    // Literal callbacks share the registration's lexical scope. Other callable
    // values report executed captures through the ordinary escaping-function path.
    if (kind === '$effect' && callback !== undefined && is.Function(callback) && callback.body !== null) {
      lasts = mayGiveCleanup(module, callback);
      const { reads } = queries.inputsOf(module, callback.body);
      const byMember = lasts ? namesByMember(module, owner, callback, reads) : null;
      for (const read of reads) {
        const binding = read.binding ?? read.reference.binding;
        if (binding === null || !graph.bindings.has(binding)) continue;
        // A read in another file (inside a function the effect calls) is not the callback's own,
        // and only its own file could say where it runs (`toolchain.md`, "asked of the file").
        if (read.reference.file !== module || runnerOf(module, read.reference.node) !== callback) {
          used.add(binding);
          continue;
        }
        if (binding.declarations.some((name) => name.start >= callback.start && name.end <= callback.end)) continue;
        const input = byMember?.has(binding) === true
          ? memberInput(module, read.reference.node) : inputAt(module, binding, read.reference.node);
        if (input === null) continue;
        if (!lasts || !isHandedOn(module, input.node)) used.add(input.key);
        if (!inputs.has(input.key)) inputs.set(input.key, input.node);
      }
    }
    const handed = lasts ? [...inputs].filter(([key, node]) => !used.has(key) && mayBeLibrarys(module, owner, node)).map(([, node]) => node) : [];
    calls.push({
      call, kind, owner: owner ?? null, inputs: [...inputs.values()],
      ...(handed.length === 0 ? {} : { handed: new Set(handed) }),
    });
  }

  const summaries = new Map(graph.functions.map((summary) => [summary.fn, summary]));
  const containsEffect = (fn: FunctionNode, visited: Set<Node>): boolean => {
    if (visited.has(fn)) return false;
    visited.add(fn);
    const summary = summaries.get(fn);
    if (summary === undefined) return false;
    return summary.calls.some((call) => {
      if (lifecycleKind(summary.module, call) === '$effect') return true;
      const callee = functionValue(summary.module, call.callee);
      return callee !== null && !components.has(callee) && containsEffect(callee, visited);
    });
  };
  const groups: EffectGroupPlan[] = [];
  const planned = new Set<Node>();
  const moduleFunctions = new Set(findAll(module.program, ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']));
  for (const owner of [null, ...components]) {
    if (owner !== null && (!is.Function(owner) || !is.BlockStatement(owner.body))) continue;
    if (owner !== null && !moduleFunctions.has(owner as FunctionNode)) continue;
    const body = owner === null ? module.program.body : (owner.body as Extract<Node, { type: 'BlockStatement' }>).body;
    const returns = (node: Node) => findAll(node, 'ReturnStatement').some((returned) => runnerOf(module, returned) === owner);
    for (const statement of body) {
      const declaration = is.ExportNamedDeclaration(statement) ? statement.declaration : statement;
      const roots = is.VariableDeclaration(declaration)
        ? declaration.declarations.flatMap((declarator) => declarator.init === null ? [] : [declarator.init])
        : [statement];
      for (const root of roots) {
        const registrations = findAll(root, 'CallExpression').filter((call) => {
          if (runnerOf(module, call) !== owner) return false;
          if (lifecycleKind(module, call) === '$effect') return true;
          const callee = functionValue(module, call.callee);
          return callee !== null && !components.has(callee) && containsEffect(callee, new Set());
        });
        if (registrations.length === 0) continue;
        // A component return must stay in its selector, not be moved into a
        // watch callback. Only wrap the registration's non-returning substatement.
        const activationRoots = returns(root) ? registrations.map((call) => {
          let selected: Node = call;
          for (const ancestor of module.ancestors(call)) {
            if (ancestor === root || is.Function(ancestor) || returns(ancestor)) break;
            if (is.Statement(ancestor)) selected = ancestor;
          }
          return selected;
        }) : [root];
        for (const activation of activationRoots) {
          if (planned.has(activation)) continue;
          planned.add(activation);
          const reads = queries.inputsOf(module, activation).reads.flatMap((read) => {
            const binding = read.binding ?? read.reference.binding;
            const target = binding === null ? undefined : graph.bindings.get(binding);
            return target === undefined ? [] : [{ node: read.reference.node, binding: target }];
          });
          groups.push({ owner: owner as FunctionNode | null, root: activation, reads });
        }
      }
    }
  }
  return { calls, groups, helperCleanups: hasHelperCleanup(graph, components) };
}

/**
 * The answer for each program and component set. Every module asks with the same two, and the
 * answer walks every module, so asking once per module made planning grow with the square of the
 * module count.
 */
const helperCleanups = new WeakMap<SemanticGraph, WeakMap<ReadonlySet<Node>, boolean>>();

/** The whole graph: a helper can be in another file from the component calling it. */
function hasHelperCleanup(graph: SemanticGraph, components: ReadonlySet<Node>): boolean {
  let answers = helperCleanups.get(graph);
  if (answers === undefined) {
    answers = new WeakMap();
    helperCleanups.set(graph, answers);
  }
  let answer = answers.get(components);
  if (answer === undefined) {
    answer = findHelperCleanup(graph, components);
    answers.set(components, answer);
  }
  return answer;
}

function findHelperCleanup(graph: SemanticGraph, components: ReadonlySet<Node>): boolean {
  return graph.resolved.modules.some(({ module }) => findAll(module.program, 'CallExpression').some((call) => {
    if (lifecycleKind(module, call) !== '$cleanup') return false;
    return ![...module.ancestors(call)].some((ancestor) => components.has(ancestor));
  }));
}
