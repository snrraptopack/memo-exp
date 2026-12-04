/**
 * Dependency queries over untouched syntax, with visible direct-call expansion.
 *
 * Every answer is cached: a root is walked once, a call is resolved once, and a
 * function's transitive facts are gathered once. Classification asks about the
 * same statements and helpers many times (once per binding they build), so
 * without the caches its cost grows with the square of the module.
 */
import { walk, type Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Binding, Module, Reference, WriteSite } from '../resolve';
import { declaringRunner, isParameter, namespaceExport, namespaceModule } from '../resolve';
import { instanceIdCalls, snapshotCalls } from '../resolve/ambient';
import { isNamed, memberKey } from '../syntax';
import { isEditRoot } from '../resolve/edit-roots';
import { convertedOperands } from '../resolve/conversions';
import { functionValue } from '../resolve/functions';
import type { CallNode, FunctionNode, FunctionSummary } from '../resolve/functions';
import type { PropertyReads } from '../resolve/members';
import type { ReadFact } from './model';

export interface InputFacts {
  readonly reads: readonly ReadFact[];
  readonly writes: readonly WriteSite[];
  /** Unknown invocation/receiver behavior needs runtime dependency and mutation checks. */
  readonly opaque: boolean;
}

/** What running one call reads and writes, through every visible helper it reaches. */
export interface CallFacts {
  readonly reads: readonly Reference[];
  readonly writes: readonly WriteSite[];
  readonly opaque: boolean;
}

const UNKNOWN_CALL: CallFacts = { reads: [], writes: [], opaque: true };

export class InputQueries {
  readonly #summaries: ReadonlyMap<FunctionNode, FunctionSummary>;
  readonly #properties: PropertyReads;
  readonly #roots = new Map<Node, InputFacts>();
  readonly #calls = new Map<Node, CallFacts>();
  readonly #closures = new Map<FunctionSummary, CallFacts>();

  constructor(summaries: ReadonlyMap<FunctionNode, FunctionSummary>, properties: PropertyReads) {
    this.#summaries = summaries;
    this.#properties = properties;
  }

  /**
   * Whether converting `value` to text may run the program's code (`conversions.ts`): a text or
   * attribute site showing it converts it, as a template does.
   */
  conversionMayRunCode(module: Module, value: Node): boolean {
    return this.#properties.conversionMayRunCode(module, value);
  }

  /** Whether converting `value` is proven a primitive's conversion, which runs no code (`conversions.ts`). */
  conversionRunsNoCode(module: Module, value: Node): boolean {
    return this.#properties.conversionRunsNoCode(module, value);
  }

  /** What `member` holds, when it reads an own property of a literal nothing else reaches (`sealed.ts`). */
  ownProperty(module: Module, member: Node): Node | null {
    return this.#properties.ownProperty(module, member);
  }

  /** The summary of a function value, when the compiler can see its body. */
  summaryOf(fn: FunctionNode | null): FunctionSummary | undefined {
    return fn === null ? undefined : this.#summaries.get(fn);
  }

  /**
   * What evaluating `root` reads and writes. Code that `root` only creates
   * (a nested function, an instance field initializer) is not evaluated, so it
   * adds no dependency; a function root itself evaluates nothing.
   */
  inputsOf(module: Module, root: Node): InputFacts {
    const cached = this.#roots.get(root);
    if (cached !== undefined) return cached;

    const references = new Set<Reference>();
    const writes = new Set<WriteSite>();
    let opaque = false;

    const addCall = (call: CallNode) => {
      const facts = this.callFacts(module, call);
      opaque ||= facts.opaque;
      for (const reference of facts.reads) references.add(reference);
      for (const write of facts.writes) writes.add(write);
    };

    if (!is.Function(root)) {
      walk(root, {
        enter: (node, ctx) => {
          if (node !== root && is.Function(node)) {
            ctx.skip();
            return;
          }
          const parent = ctx.parent;
          if (is.PropertyDefinition(parent) && !parent.static && ctx.key === 'value') {
            ctx.skip();
            return;
          }
          // A value taken once (`$snapshot(x)`): what `x` reads is no input.
          if (is.CallExpression(node) && snapshotCalls(module).includes(node)) {
            ctx.skip();
            return;
          }
          // An id unique to the instance (`$id()`) is fixed when the instance is made.
          if (is.CallExpression(node) && instanceIdCalls(module).includes(node)) {
            ctx.skip();
            return;
          }

          // `${box}`, `'' + box`: converting an object can call its own `toString` (`conversions.ts`).
          if (convertedOperands(module, node).some((operand) => this.#properties.conversionMayRunCode(module, operand))) {
            opaque = true;
          }

          if (is.Identifier(node) || is.JSXIdentifier(node)) {
            const reference = module.referenceOf(node);
            // `log.push(x)`: finding the object to edit is no read of it (`edit-roots.ts`).
            if (reference !== null && isValueRead(reference) && !isEditRoot(module, node)) references.add(reference);
            // `[...arguments]` reads what the function was called with, as `arguments[0]` does.
            if (isNamed(node, 'arguments') && reference?.binding === null) opaque = true;
          } else if (is.CallExpression(node) || is.NewExpression(node)) {
            addCall(node);
          } else if (is.MemberExpression(node)) {
            // Accessors and proxies can conceal dependencies (`members.ts`).
            if (this.#properties.mayRunCode(module, node)) opaque = true;
          } else if (is.ObjectPattern(node) || is.ArrayPattern(node)) {
            if (this.#properties.patternMayRunCode(module, node)) opaque = true;
          } else if (is.ThisExpression(node) || is.AwaitExpression(node)
            || is.YieldExpression(node) || is.TaggedTemplateExpression(node)) {
            // The receiver is unknown, suspension hides what runs next, and a
            // tag is an unknown call.
            opaque = true;
          }
        },
      });
    }

    const reads = [...references].map((reference): ReadFact => {
      const path = readPath(reference, reference.file === module
        && reference.node.start >= root.start && reference.node.end <= root.end ? root : undefined);
      return literalExportRead(reference, path) ?? { reference, path };
    });
    const facts: InputFacts = { reads, writes: [...writes], opaque };
    this.#roots.set(root, facts);
    return facts;
  }

  /**
   * Running a visible function adds what its body reads and writes, and what the
   * helpers it calls do. An async function adds what it does before its first
   * `await`, which runs as part of the call; the rest runs later and is no input
   * of the caller (`#synchronousPart`). Anything else (an unknown callee, `new`,
   * a generator function) is opaque: its reads are found at runtime.
   */
  callFacts(module: Module, call: CallNode): CallFacts {
    let facts = this.#calls.get(call);
    if (facts === undefined) {
      const summary = this.#calleeSummary(module, call);
      facts = summary === undefined ? UNKNOWN_CALL : this.#closure(summary);
      this.#calls.set(call, facts);
    }
    return facts;
  }

  #calleeSummary(module: Module, call: CallNode): FunctionSummary | undefined {
    if (is.NewExpression(call)) return undefined;
    const fn = functionValue(module, call.callee);
    if (fn === null || fn.generator) return undefined;
    const summary = this.#summaries.get(fn);
    if (summary === undefined || summary.fn.body === null) return undefined;
    return fn.async ? this.#synchronousPart(summary) : summary;
  }

  readonly #synchronousParts = new Map<FunctionSummary, FunctionSummary>();

  /**
   * What an async function does as part of its call: its body up to the first `await` (or
   * `for await`), which JavaScript runs before the call returns its promise. In
   * `async function load() { return n * 10; }`, `load()` reads `n`, so a value computed from
   * `load()` follows `n`, as the reference finds by running it.
   */
  #synchronousPart(summary: FunctionSummary): FunctionSummary {
    let part = this.#synchronousParts.get(summary);
    if (part === undefined) {
      const end = firstAwait(summary.fn);
      const before = (node: Node) => node.start < end;
      part = {
        ...summary,
        reads: summary.reads.filter((reference) => before(reference.node)),
        writes: summary.writes.filter((write) => before(write.node)),
        calls: summary.calls.filter(before),
        receiverWrites: summary.receiverWrites.filter(before),
      };
      this.#synchronousParts.set(summary, part);
    }
    return part;
  }

  /** Everything a function's run reaches through the helpers it calls. Cycles end at visited functions. */
  #closure(start: FunctionSummary): CallFacts {
    const cached = this.#closures.get(start);
    if (cached !== undefined) return cached;

    const reads = new Set<Reference>();
    const writes = new Set<WriteSite>();
    let opaque = false;
    const visited = new Set<FunctionSummary>();
    const work = [start];

    while (work.length > 0) {
      const summary = work.pop()!;
      if (visited.has(summary)) continue;
      visited.add(summary);
      opaque ||= summary.usesReceiver || summary.opaque;

      for (const reference of summary.reads) {
        // Arguments already occur at the call site. A callee's parameter is not
        // a caller-owned dependency; defaults can still read captured bindings.
        if (isParameterOf(reference, summary.fn)) continue;
        if (isValueRead(reference)) reads.add(reference);
      }
      for (const write of summary.writes) writes.add(write);
      for (const call of summary.calls) {
        const callee = this.#calleeSummary(summary.module, call);
        if (callee === undefined) {
          opaque = true;
        } else {
          work.push(callee);
        }
      }
    }

    const facts: CallFacts = { reads: [...reads], writes: [...writes], opaque };
    this.#closures.set(start, facts);
    return facts;
  }
}

/**
 * `config.title`, where `config` is `import * as config` and `title` a `const` holding a literal,
 * reads that constant, not the namespace (`wiki/compiler/state-and-derived.md`, "Constant
 * primitives"). A namespace is a live input, since any export behind it may change; this one
 * cannot, so a value or site that reads only such exports stays constant. Decided from the
 * declaration alone, as classification has not run yet.
 */
function literalExportRead(reference: Reference, path: readonly (string | null)[]): ReadFact | null {
  const key = path[0];
  if (reference.binding == null || typeof key !== 'string') return null;
  const namespace = namespaceModule(reference.binding);
  const definition = namespace === null ? null : namespaceExport(namespace, key);
  if (definition === null || !holdsLiteral(definition)) return null;
  return { reference, binding: definition, path: path.slice(1) };
}

/** `const name = 'text'`, `= 2`, `= -1`, `= true`, `= null`, or a template without holes. */
function holdsLiteral(binding: Binding): boolean {
  const declarator = variableDeclaration(binding);
  if (declarator === null || !is.Identifier(declarator.id) || declarator.init == null) return false;
  const declaration = binding.file.parentOf(declarator);
  if (!is.VariableDeclaration(declaration) || declaration.kind !== 'const') return false;
  let value: Node = declarator.init;
  if (is.UnaryExpression(value) && (value.operator === '-' || value.operator === '+' || value.operator === '!')) {
    value = value.argument;
  }
  if (is.TemplateLiteral(value)) return value.expressions.length === 0;
  return is.Literal(value) && !('regex' in value && value.regex != null);
}

function isValueRead(reference: Reference): boolean {
  if (reference.inTypePosition || reference.isWrite) return false;
  return reference.binding === null || reference.binding.visibleIn('value');
}

function isParameterOf(reference: Reference, fn: FunctionNode): boolean {
  const binding = reference.binding;
  return binding !== null && isParameter(binding) && declaringRunner(reference.file, binding) === fn;
}

function readPath(reference: Reference, root?: Node): readonly (string | null)[] {
  const path: (string | null)[] = [];
  let child: Node = reference.node;
  let parent = reference.file.parentOf(child);
  while (is.MemberExpression(parent) && parent.object === child) {
    // A query for the receiver alone must not consume its parent's property.
    // Expanded helper reads lie outside the root and retain their full paths.
    if (root !== undefined && (parent.start < root.start || parent.end > root.end)) {
      break;
    }

    path.push(memberKey(parent));
    child = parent;
    parent = reference.file.parentOf(child);
  }
  return path;
}

/** Find a variable declaration through object/array patterns without crossing another declaration. */
export function variableDeclaration(binding: Binding): Extract<Node, { type: 'VariableDeclarator' }> | null {
  const name = binding.declarations[0];
  if (name === undefined) return null;
  for (const ancestor of binding.file.ancestors(name)) {
    if (is.VariableDeclarator(ancestor)) return ancestor;
    if (is.Function(ancestor) || is.Program(ancestor)) return null;
  }
  return null;
}

/** Where an async function first suspends: its first `await` or `for await`, not one in a nested function. */
function firstAwait(fn: FunctionNode): number {
  let first = Number.POSITIVE_INFINITY;
  if (fn.body === null) return first;
  walk(fn.body, {
    enter(node, context) {
      if (is.Function(node)) {
        context.skip();
      } else if (is.AwaitExpression(node) || (is.ForOfStatement(node) && node.await)) {
        first = Math.min(first, node.start);
      }
    },
  });
  return first;
}

export function parameterPattern(binding: Binding): Node | null {
  if (!isParameter(binding)) return null;
  const owner = declaringRunner(binding.file, binding);
  if (!is.Function(owner)) return null;
  const name = binding.declarations[0];
  if (name === undefined) return null;
  return owner.params.find((parameter) => name.start >= parameter.start && name.end <= parameter.end) ?? null;
}

/**
 * The complete statement under `owner`'s body that contains `node`, so
 * condition tests and loop inputs are retained. Null when `node` runs in
 * another function or field initializer, or is not in a statement of `owner`.
 */
export function bodyStatement(module: Module, node: Node, owner: Node | null): Node | null {
  let child = node;
  let parent = module.parentOf(child);
  while (parent !== null) {
    if (parent === owner && is.BlockStatement(parent)) return child;
    if (is.Program(parent)) return owner === null ? child : null;
    if (is.BlockStatement(parent) && module.parentOf(parent) === owner) return child;
    if (is.Function(parent)) return null;
    if (is.PropertyDefinition(parent) && !parent.static && parent.value === child) return null;
    child = parent;
    parent = module.parentOf(child);
  }
  return null;
}
