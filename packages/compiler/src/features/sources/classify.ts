/** Source identity follows values and bindings, independently of payload reads. */
import type { Expression, Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, isNamed } from '../../core/syntax';
import type { BindingFacts, ReadFact } from '../../core/graph';
import { dataApi, formAction, importedValue, internalSourceCall, staticPropertyName } from '../../core/graph/data-calls';
import { variableDeclaration } from '../../core/graph/inputs';
import { intrinsicTag, unwrap } from '../../core/plan/jsx';
import { importedDefinition, runnerOf, type Binding, type Module } from '../../core/resolve';
import { functionValue, type FunctionNode, type FunctionSummary } from '../../core/resolve/functions';
import { ASSIGNS } from './origins';

type SourceKind = 'fetch' | 'read';

export interface SourceReadUse {
  readonly handle: boolean;
  readonly payload: boolean;
  /** Handed on whole (`handsOn`): a request moves as it is; only a waiting marker waits. */
  readonly handed?: boolean;
}

const PAYLOAD_READ: SourceReadUse = { handle: false, payload: true };
const STATUS_READ: SourceReadUse = { handle: true, payload: false };
/** The value moves on whole (`handsOn`): its payload isn't read here, and a request doesn't wait. */
const HANDED_ON: SourceReadUse = { handle: true, payload: false, handed: true };

/**
 * Whether `value` hands its whole value on, as JavaScript does, rather than reading it:
 *
 * - `board = result`: the same value under another name, as `const board = result` is
 *   (`flow-plan.ts`); the request stays a request, still pending or failing on its own.
 * - `return result` from a `$forms` action: `$forms` takes what the action returns and tracks the
 *   request itself (`form.pending`, `form.errors`). Its payload isn't ready when the action
 *   returns, so reading it there would hand `$forms` a waiting marker instead.
 * - `optimistic({ source: [notes, summary] })`: the requests it protects (`optimisticSource`).
 */
function handsOn(module: Module, value: Node, parent: Node): boolean {
  if (is.AssignmentExpression(parent)) {
    return parent.operator === '=' && parent.right === value && is.Identifier(parent.left);
  }

  if (is.ReturnStatement(parent) && parent.argument === value) {
    const owner = runnerOf(module, parent);
    return owner !== null && is.Function(owner) && formAction(module, owner, module.parentOf(owner));
  }

  if (is.ArrowFunctionExpression(parent) && parent.body === value) {
    return formAction(module, parent, module.parentOf(parent));
  }

  return optimisticSource(module, value, parent);
}

/**
 * Whether what `value`, a path such as `props.user`, stands for goes on as it is at `parent`: it gets a name, it is returned,
 * a component is given it. Or the path is written, or nothing reads what is there.
 */
function movesOn(module: Module, value: Node, parent: Node): boolean {
  if (is.VariableDeclarator(parent) || is.ReturnStatement(parent) || is.ArrowFunctionExpression(parent) || is.AwaitExpression(parent)
    || is.ExpressionStatement(parent) || is.ExportDefaultDeclaration(parent) || is.UpdateExpression(parent)
    || is.ArrayPattern(parent) || is.RestElement(parent) || is.AssignmentPattern(parent)) {
    return true;
  }

  if (is.AssignmentExpression(parent)) {
    return parent.left === value || (ASSIGNS.has(parent.operator) && is.Identifier(parent.left));
  }

  if (is.ForOfStatement(parent) || is.ForInStatement(parent)) {
    return parent.left === value;
  }

  // `({ user: box.user } = given)`.
  if (is.Property(parent)) {
    return parent.value === value && is.ObjectPattern(module.parentOf(parent));
  }

  if (is.UnaryExpression(parent)) {
    return parent.operator === 'delete' || parent.operator === 'void';
  }

  // Its object is read for the member (`memberObjects`), and a function is no request.
  if (is.MemberExpression(parent)) {
    return parent.object === value;
  }

  if (is.CallExpression(parent) || is.NewExpression(parent)) {
    return parent.callee === value;
  }

  return is.JSXExpressionContainer(parent) && isComponentAttribute(module, module.parentOf(parent));
}

/** `<Card user={user} />`: an attribute that a component is given. Its `key` is none. */
export function isComponentAttribute(module: Module, attribute: Node | null): boolean {
  if (!is.JSXAttribute(attribute) || (is.JSXIdentifier(attribute.name) && attribute.name.name === 'key')) {
    return false;
  }

  const opening = module.parentOf(attribute);
  const element = opening === null ? null : module.parentOf(opening);
  return is.JSXElement(element) && intrinsicTag(element) === null;
}

/**
 * `optimistic({ source: notes })`, or `source: [notes, summary]`: the live requests to protect
 * while the change is pending (`@auwla/utils`). Their payload would protect nothing.
 */
function optimisticSource(module: Module, value: Node, parent: Node): boolean {
  let property: Node | null = parent;
  if (is.ArrayExpression(parent)) {
    if (!parent.elements.includes(value as never)) return false;
    property = module.parentOf(parent);
    value = parent;
  }

  if (!is.Property(property) || property.value !== value || property.computed
    || !is.Identifier(property.key) || property.key.name !== 'source') {
    return false;
  }

  const options = module.parentOf(property);
  const call = options === null ? null : module.parentOf(options);
  if (!is.ObjectExpression(options) || !is.CallExpression(call) || call.arguments[0] !== options) return false;

  const callee = importedValue(module, call.callee);
  return callee?.specifier === '@auwla/utils' && callee.name === 'optimistic';
}

/**
 * The runtime's own functions for requests (`@auwla/data/internal`: `trackResolvedValue`,
 * `disposeFetchResource`, `subscribeFetchResource`, …) and the functions they return (the release
 * `protectLiveSources` gives). They take a request as it is, never its payload, which a request
 * that is still loading doesn't have. A native package written at the runtime's level calls them:
 * `optimistic` (`@auwla/utils`) tracks and disposes the request it starts. Read as an
 * unknown call's argument, a request still loading threw "read before it committed".
 */
function takesRequestsWhole(module: Module, callee: Node): boolean {
  if (importedValue(module, callee)?.specifier === '@auwla/data/internal') return true;

  const value = unwrap(callee as Expression);
  const binding = is.Identifier(value) ? module.bindingOf(value) : null;
  if (binding === null || binding.references.some((reference) => reference.isWrite)) return false;

  const declaration = variableDeclaration(binding);
  const init = declaration?.init == null ? null : unwrap(declaration.init as Expression);
  return declaration?.id === binding.declarations[0] && is.CallExpression(init)
    && importedValue(binding.file, init.callee)?.specifier === '@auwla/data/internal';
}

/**
 * Whether a `$fetch` call certainly sends something: it returns a promise of the answer, never a
 * source (`transparentFetchResult`, `data/src/transparent-actions.ts`). A target that may be `null`
 * at run time gives a paused request, whatever its method.
 */
export function sendsAction(module: Module, call: Extract<Node, { type: 'CallExpression' }>): boolean {
  const target = call.arguments[0];
  const value = target === undefined ? null : unwrap(target as Expression);
  if (!is.StringLiteral(value) && !is.TemplateLiteral(value)) return false;

  const method = fetchMethod(module, call);
  return method !== null && method !== 'GET';
}

/**
 * `data.$fetch(url)` on a runtime the author holds. It gives them the resource itself, to read
 * `.status` and `.data` of (`markExplicitFetches`, `delivery.ts`), and so does each read of a name for it.
 */
export function fetchesExplicitly(call: Node): boolean {
  return is.CallExpression(call) && is.MemberExpression(call.callee) && !call.callee.computed && isNamed(call.callee.property, '$fetch');
}

/** Unknown request methods may be actions. Do not label their promises sources. */
export function fetchMethod(module: Module, call: Extract<Node, { type: 'CallExpression' }>): string | null {
  const options = call.arguments[1];

  if (options === undefined) {
    return 'GET';
  }

  const value = unwrap(options as Expression);

  // A server function's own request with arguments: `serverFunctionCallRequest("POST", …)`.
  if (is.CallExpression(value)) {
    const callee = importedValue(module, value.callee);
    const method = value.arguments[0];
    return callee?.specifier === '@auwla/data/internal'
      && (callee.name === 'serverFunctionCallRequest' || callee.name === 'serverFunctionRequest')
      && is.StringLiteral(method)
      ? method.value.toUpperCase()
      : null;
  }

  if (!is.ObjectExpression(value)) {
    return null;
  }

  let method: string | null = 'GET';

  for (const property of value.properties) {
    if (!is.Property(property)) {
      method = null;
      continue;
    }

    const key = staticPropertyName(property.key, property.computed);

    if (key === null) {
      method = null;
    }

    if (key !== 'method') {
      continue;
    }

    const input = unwrap(property.value as Expression);

    if (property.kind === 'init' && is.StringLiteral(input)) {
      method = input.value.toUpperCase();
    } else {
      method = null;
    }
  }

  return method;
}

/**
 * Whether a call can return a source. A helper merely creating one is not
 * enough: only its returned value flows to the caller. Async functions and
 * generators return promises/iterators and require an explicit $read.
 */
export class SourceQueries {
  readonly #summaries: ReadonlyMap<FunctionNode, FunctionSummary>;
  readonly #returns = new Map<FunctionNode, readonly Node[]>();

  constructor(summaries: ReadonlyMap<FunctionNode, FunctionSummary>) {
    this.#summaries = summaries;
  }

  sourceValue(module: Module, value: Node): SourceKind | null {
    return this.#value(module, value, new Set());
  }

  sourceCall(module: Module, call: Extract<Node, { type: 'CallExpression' }>): SourceKind | null {
    return this.#call(module, call, new Set());
  }

  waitsForPayload(read: ReadFact): boolean {
    return this.readUse(read).payload;
  }

  readUse(read: ReadFact): SourceReadUse {
    return this.#readUse(read.reference.file, read.reference.node, new Set());
  }

  /** `readUse` for a path, `props.user`. The name that `const user = props.user` declares is another one for the same request. */
  pathUse(module: Module, path: Node): SourceReadUse {
    let value = path;
    let parent = module.parentOf(path);

    while (parent !== null && isTransparentWrapper(parent)) {
      value = parent;
      parent = module.parentOf(parent);
    }

    return is.VariableDeclarator(parent) && parent.init === value && is.Identifier(parent.id)
      ? HANDED_ON
      : this.#readUse(module, value, new Set());
  }

  /**
   * Whether the code reads what is at `path`, `props.user`, where the path stands, as it reads a name there: it gets the data
   * of a request. Where the value moves on whole, whoever gets it reads it (`movesOn`), and a condition moves on what it picks.
   */
  readsPath(module: Module, path: Node): boolean {
    let value = path;
    let parent = module.parentOf(path);

    while (parent !== null && (isTransparentWrapper(parent) || is.ChainExpression(parent)
      || (is.ConditionalExpression(parent) && parent.test !== value)
      || (is.LogicalExpression(parent) && parent.right === value)
      || (is.SequenceExpression(parent) && parent.expressions.at(-1) === value))) {
      value = parent;
      parent = module.parentOf(parent);
    }

    return parent !== null && !movesOn(module, value, parent) && !this.#readUse(module, value, new Set()).handle;
  }

  #readUse(module: Module, value: Node, seen: Set<Binding>): SourceReadUse {
    for (const parent of module.ancestors(value)) {
      if (parent === value) {
        continue;
      }

      if (isTransparentWrapper(parent)) {
        value = parent;
        continue;
      }

      if (handsOn(module, value, parent)) {
        return HANDED_ON;
      }

      if (!is.CallExpression(parent)) {
        return PAYLOAD_READ;
      }

      const index = parent.arguments.indexOf(value as Expression);

      if (index === -1 || parent.arguments.slice(0, index).some(is.SpreadElement)) {
        return PAYLOAD_READ;
      }

      if (index === 0 && dataApi(module, parent.callee) === '$track') {
        return STATUS_READ;
      }

      if (takesRequestsWhole(module, parent.callee)) {
        return HANDED_ON;
      }

      const binding = this.#argumentParameter(module, parent, index);

      if (binding === null || seen.has(binding)) {
        return PAYLOAD_READ;
      }

      const uses = binding.references.filter((reference) => !reference.inTypePosition);

      if (uses.length === 0) {
        return PAYLOAD_READ;
      }

      // Forwarding a handle through a helper does not need the payload when
      // every use of that parameter ultimately reads only source status.
      const next = new Set(seen).add(binding);
      let handle = false;
      let payload = false;

      for (const use of uses) {
        const reached = use.isWrite ? PAYLOAD_READ : this.#readUse(binding.file, use.node, next);

        handle ||= reached.handle;
        payload ||= reached.payload;
      }

      return { handle, payload };
    }

    return PAYLOAD_READ;
  }

  #argumentParameter(
    module: Module,
    call: Extract<Node, { type: 'CallExpression' }>,
    index: number,
  ): Binding | null {
    const fn = functionValue(module, call.callee);
    const owner = fn === null ? undefined : this.#summaries.get(fn)?.module;
    let parameter: Node | undefined = fn?.params[index];

    if (is.AssignmentPattern(parameter)) {
      parameter = parameter.left;
    }

    if (owner === undefined || !is.Identifier(parameter)) {
      return null;
    }

    return owner.bindingOf(parameter);
  }

  #call(module: Module, call: Extract<Node, { type: 'CallExpression' }>, seen: Set<Node>): SourceKind | null {
    const api = dataApi(module, call.callee);

    if (api === '$read') {
      return 'read';
    }

    if (api === '$fetch') {
      return fetchMethod(module, call) === 'GET' ? 'fetch' : null;
    }

    // A live or generator server function's facade, or a server page's.
    if (internalSourceCall(module, call.callee)) {
      return 'fetch';
    }

    const fn = functionValue(module, call.callee);

    if (fn === null || fn.async || fn.generator || fn.body === null || seen.has(fn)) {
      return null;
    }

    const next = new Set(seen).add(fn);
    const owner = this.#summaries.get(fn)?.module;

    if (owner === undefined) {
      return null;
    }

    if (!is.BlockStatement(fn.body)) {
      return this.#value(owner, fn.body, next);
    }

    let returns = this.#returns.get(fn);

    if (returns === undefined) {
      returns = findAll(fn.body, 'ReturnStatement').flatMap((returned) => {
        if (returned.argument === null || runnerOf(owner, returned) !== fn) {
          return [];
        }

        return [returned.argument];
      });

      this.#returns.set(fn, returns);
    }

    for (const returned of returns) {
      const kind = this.#value(owner, returned, next);

      if (kind !== null) {
        return kind;
      }
    }

    return null;
  }

  #value(module: Module, value: Node, seen: Set<Node>): SourceKind | null {
    value = unwrap(value as Expression);

    if (seen.has(value)) {
      return null;
    }

    const next = new Set(seen).add(value);

    if (is.CallExpression(value)) {
      return this.#call(module, value, next);
    }

    if (is.ConditionalExpression(value)) {
      return this.#value(module, value.consequent, next) ?? this.#value(module, value.alternate, next);
    }
    if (is.LogicalExpression(value)) {
      return this.#value(module, value.left, next) ?? this.#value(module, value.right, next);
    }

    if (is.SequenceExpression(value)) {
      const last = value.expressions.at(-1);

      return last === undefined ? null : this.#value(module, last, next);
    }

    if (!is.Identifier(value)) {
      return null;
    }

    let binding = module.bindingOf(value);

    if (binding === null) {
      return null;
    }

    binding = importedDefinition(binding) ?? binding;

    const declaration = variableDeclaration(binding);

    if (declaration?.init == null || !is.Identifier(declaration.id)) {
      return null;
    }

    return this.#value(binding.file, declaration.init, next);
  }
}

export function classifySources(initial: ReadonlyMap<Binding, BindingFacts>, queries: SourceQueries) {
  const facts = new Map<Binding, BindingFacts>();

  for (const [binding, fact] of initial) {
    const initializer = fact.initial?.initializer;
    const value = initializer === null || initializer === undefined ? null : unwrap(initializer as Expression);

    // An alias keeps its dependency edge to the source rather than becoming
    // another source root. A call or branch can create a new source instance.
    const source = value !== null && !is.Identifier(value) && queries.sourceValue(binding.file, value) !== null;

    facts.set(binding, {
      ...fact,
      kind: source ? 'Source' : fact.kind,
      reads: fact.reads?.map((read) => {
        if (queries.waitsForPayload(read)) {
          return read;
        }

        return { ...read, readiness: false };
      }),
    });
  }

  return facts;
}

function isTransparentWrapper(node: Node): boolean {
  return is.ParenthesizedExpression(node)
    || is.TSAsExpression(node)
    || is.TSNonNullExpression(node)
    || is.TSSatisfiesExpression(node);
}
