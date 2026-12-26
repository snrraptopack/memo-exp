/** Lexical function facts. Calling a function and creating its value are separate operations. */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../syntax';
import type { Binding, Module, Reference, Resolved, WriteSite } from '.';
import { declaringRunner, isParameter, runnerOf } from '.';
import type { PropertyReads } from './members';
import { registeredFormAction } from './exports';
import { insideSnapshot } from './ambient';
import { isEditRoot } from './edit-roots';
import { convertedOperands } from './conversions';

export type FunctionNode = Extract<Node, {
  type: 'FunctionDeclaration' | 'FunctionExpression' | 'ArrowFunctionExpression';
}>;

export type CallNode = Extract<Node, { type: 'CallExpression' | 'NewExpression' }>;

export interface FunctionSummary {
  readonly module: Module;
  readonly fn: FunctionNode;
  /** Captured values and parameters used by this invocation, excluding nested functions. */
  readonly reads: readonly Reference[];
  readonly writes: readonly WriteSite[];
  readonly calls: readonly CallNode[];
  /** `this` is supplied by the call site, so its roots need receiver analysis. */
  readonly usesReceiver: boolean;
  /** Potential mutations through `this`; call-site receiver mapping is still required. */
  readonly receiverWrites: readonly Node[];
  readonly opaque: boolean;
}

/** A summary while its module is scanned. */
interface SummaryDraft extends FunctionSummary {
  reads: Reference[];
  writes: WriteSite[];
  calls: CallNode[];
  usesReceiver: boolean;
  receiverWrites: Node[];
  opaque: boolean;
}

const FUNCTION_TYPES = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'] as const;

const BODY_TYPES = [
  'CallExpression', 'NewExpression', 'ThisExpression',
  'AssignmentExpression', 'UpdateExpression', 'UnaryExpression',
  'MemberExpression', 'ObjectPattern', 'ArrayPattern', 'AwaitExpression', 'YieldExpression', 'TaggedTemplateExpression',
  // Conversions only (`conversions.ts`), with the update, unary, assignment and member nodes above.
  'TemplateLiteral', 'BinaryExpression', 'JSXExpressionContainer',
] as const;

/** Follow immutable aliases and linked imports; changed function values remain opaque. */
export function functionValue(module: Module, value: Node): FunctionNode | null {
  return functionIn(module, value)?.fn ?? null;
}

/**
 * `functionValue`, with the file that holds the function: an imported one is in another file, and
 * only that file can say what is around it (`parentOf`, `ancestors`, `inputsOf`). Asked of the
 * importing file, `yuku` finds no parent, after walking that whole file (2026-12-04).
 */
export function functionIn(
  module: Module, value: Node, visited = new Set<Binding>(),
): { readonly fn: FunctionNode; readonly file: Module } | null {
  if (is.Function(value)) return { fn: value as FunctionNode, file: module };
  if ('expression' in value && (
    is.ParenthesizedExpression(value) || is.TSAsExpression(value)
    || is.TSNonNullExpression(value) || is.TSSatisfiesExpression(value)
  )) {
    return functionIn(module, value.expression as Node, visited);
  }
  const registered = registeredFormAction(module, value);
  if (registered !== null) return functionIn(module, registered, visited);
  if (!is.Identifier(value) && !is.JSXIdentifier(value)) return null;
  const binding = module.bindingOf(value);
  if (binding === null || visited.has(binding)) return null;
  visited.add(binding);
  if (binding.references.some((reference) => reference.isWrite)) return null;

  // A captured default can still identify a function. The recursive check
  // rejects any reassigned binding; this proves callable identity rather
  // than treating the captured export as a live reactive binding.
  const definition = binding.definition()?.binding;
  if (definition != null && definition !== binding) {
    const name = definition.declarations[0];
    return name === undefined ? null : functionIn(definition.file, name, visited);
  }
  const declaration = binding.declarations[0];
  if (declaration === undefined) return null;
  const parent = binding.file.parentOf(declaration);
  if (is.Function(parent) && parent.id === declaration) return { fn: parent as FunctionNode, file: binding.file };
  if (is.VariableDeclarator(parent) && parent.init !== null) {
    return functionIn(binding.file, parent.init, visited);
  }
  return null;
}

/**
 * Whether this name was declared with the function itself. `const Kept = Item` follows to
 * the same function, but reading `Item` as a value gives its callable adapter
 * (`componentValue`), so `Kept` holds that and not the function.
 */
export function declaredWithFunction(module: Module, name: Node): boolean {
  if (!is.Identifier(name) && !is.JSXIdentifier(name)) return false;
  const binding = module.bindingOf(name);
  if (binding === null) return false;

  const definition = binding.definition()?.binding ?? binding;
  const declaration = definition.declarations[0];
  if (declaration === undefined) return false;

  const parent = definition.file.parentOf(declaration);
  if (is.Function(parent) && parent.id === declaration) return true;
  if (!is.VariableDeclarator(parent) || parent.init === null) return false;

  let value: Node = parent.init;
  while (is.ParenthesizedExpression(value) || is.TSAsExpression(value)
    || is.TSNonNullExpression(value) || is.TSSatisfiesExpression(value)) {
    value = value.expression;
  }
  return is.Function(value);
}

/**
 * One summary per function. Each module is scanned once and every node is
 * attributed to the function whose run executes it (`runnerOf`), so the cost
 * grows with the module, not with the module times its functions.
 */
export function summarizeFunctions(
  resolved: Resolved,
  properties: PropertyReads,
): ReadonlyMap<FunctionNode, FunctionSummary> {
  const summaries = new Map<Node, SummaryDraft>();

  /** The summary of the function that runs `node`; undefined for module code and field initializers. */
  function summaryOf(runner: Node | null): SummaryDraft | undefined {
    return runner === null ? undefined : summaries.get(runner);
  }

  for (const entry of resolved.modules) {
    const module = entry.module;
    for (const fn of findAll(module.program, FUNCTION_TYPES)) {
      summaries.set(fn, {
        module, fn, reads: [], writes: [], calls: [],
        usesReceiver: false, receiverWrites: [], opaque: false,
      });
    }

    for (const reference of module.references) {
      if (reference.inTypePosition || reference.isWrite) continue;
      // A value taken once (`$snapshot(x)`): what `x` reads is no input of the function's callers.
      if (insideSnapshot(module, reference.node)) continue;
      // `log.push(x)`: finding the object to edit is no read of it (`edit-roots.ts`).
      if (isEditRoot(module, reference.node)) continue;
      const summary = summaryOf(runnerOf(module, reference.node));
      if (summary === undefined) continue;
      const binding = reference.binding;
      const captured = binding === null || isParameter(binding) || declaringRunner(module, binding) !== summary.fn;
      if (captured) summary.reads.push(reference);
    }

    for (const sites of entry.writes.values()) {
      for (const site of sites) summaryOf(site.runner)?.writes.push(site);
    }

    for (const node of findAll(module.program, BODY_TYPES)) {
      if (insideSnapshot(module, node)) continue;
      const summary = summaryOf(runnerOf(module, node));
      if (summary !== undefined) addBodyNode(summary, module, node, properties);
    }
  }
  return summaries as ReadonlyMap<FunctionNode, FunctionSummary>;
}

function addBodyNode(summary: SummaryDraft, module: Module, node: Node, properties: PropertyReads): void {
  // `${box}`: converting an object can call its own `toString`, which reads what it reads.
  if (convertedOperands(module, node).some((operand) => properties.conversionMayRunCode(module, operand))) {
    summary.opaque = true;
  }
  if (is.TemplateLiteral(node) || is.BinaryExpression(node) || is.JSXExpressionContainer(node)) return;

  if (is.CallExpression(node)) {
    summary.calls.push(node);
    if (receiverRoot(node.callee)) summary.receiverWrites.push(node);
  } else if (is.NewExpression(node)) {
    summary.calls.push(node);
  } else if (is.ThisExpression(node)) {
    summary.usesReceiver = true;
  } else if (is.AssignmentExpression(node)) {
    if (receiverRoot(node.left)) summary.receiverWrites.push(node);
  } else if (is.UpdateExpression(node)) {
    if (receiverRoot(node.argument)) summary.receiverWrites.push(node);
  } else if (is.UnaryExpression(node)) {
    if (node.operator === 'delete' && receiverRoot(node.argument)) summary.receiverWrites.push(node);
  } else if (is.MemberExpression(node)) {
    if (properties.mayRunCode(module, node)) summary.opaque = true;
  } else if (is.ObjectPattern(node) || is.ArrayPattern(node)) {
    if (properties.patternMayRunCode(module, node)) summary.opaque = true;
  } else {
    // `await` and `yield` suspend; a tagged template calls an unknown tag.
    summary.opaque = true;
  }
}

function receiverRoot(node: Node): boolean {
  // `delete this.data?.gone` ends an optional chain.
  let root: Node = is.ChainExpression(node) ? node.expression : node;
  while (is.MemberExpression(root)) root = root.object;
  return is.ThisExpression(root);
}
