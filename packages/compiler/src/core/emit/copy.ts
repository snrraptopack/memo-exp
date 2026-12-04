/** Copy authored syntax, replacing only nodes explicitly named by the plan. */
import type { Node } from 'yuku';

// Fresh trees retain their authored identities outside the AST. Later feature
// replacements can then reach a callback already copied into another wrapper.
const origins = new WeakMap<object, object>();
const finished = new WeakSet<object>();
/** Replacements for syntax that names nothing, such as a non-computed key: none. */
const NO_REPLACEMENTS: ReadonlyMap<Node, Node> = new Map();

/** Distinguish authored syntax from generated nodes after copying a module. */
export function originOf(node: Node): Node {
  return (origins.get(node) ?? node) as Node;
}

/** A fully composed component must not receive an earlier module-only rewrite. */
export function finishCopy<T extends Node>(node: T): T {
  finished.add(node);
  return node;
}

export function copy<T>(value: T, replacements: ReadonlyMap<Node, Node> = new Map()): T {
  return clone(value, replacements, new Set(), false);
}

function clone<T>(value: T, replacements: ReadonlyMap<Node, Node>, applying: Set<object>, sealed: boolean): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  // Inside a finished tree the nodes are generated output. A later pass (such
  // as exception recovery) may still replace a node it found in that tree, but
  // nothing may follow a node's authored origin back to an earlier rewrite.
  // Copying the children adds only new outputs to `finished`, never `value`, so this holds after.
  const isFinished = finished.has(value);
  const inside = sealed || isFinished;
  const origin = origins.get(value) ?? value;
  const key = inside ? value : origin;
  const replacement = replacements.get(value as unknown as Node)
    ?? (inside ? undefined : replacements.get(origin as Node));

  if (replacement !== undefined && finished.has(replacement)) {
    const output = cloneTree(replacement, new Map());
    finished.add(output);
    return output as T;
  }
  if (replacement !== undefined && !applying.has(key)) {
    // Wrappers can contain a copy of the node they replace. Apply that wrapper
    // once, then continue inside it without recursively applying it to itself.
    applying.add(key);
    const output = clone(replacement, replacements, applying, inside) as T;
    applying.delete(key);
    if (!inside && output !== null && typeof output === 'object') {
      origins.set(output, origin);
    }
    return output;
  }
  if (Array.isArray(value)) {
    const items: unknown[] = new Array(value.length);
    for (let index = 0; index < value.length; index++) {
      const item: unknown = value[index];
      items[index] = item === null || typeof item !== 'object' ? item : clone(item, replacements, applying, inside);
    }
    return items as T;
  }

  const output: Record<string, unknown> = {};
  const node = value as Record<string, unknown> & { type?: string; computed?: boolean };
  // Every generated module is copied through here, so no per-node arrays or maps, and a field
  // holding no object (`type`, `start`, a name) is taken as it is, without a call.
  for (const key in node) {
    const field = node[key];
    if (field === null || typeof field !== 'object') {
      output[key] = field;
      continue;
    }
    // A shorthand's key is syntax, even when its value is a binding reference.
    const literalKey = node.computed === false
      && (key === 'key' || (node.type === 'MemberExpression' && key === 'property'));
    output[key] = clone(field, literalKey ? NO_REPLACEMENTS : replacements, applying, inside);
  }
  if (isFinished) {
    finished.add(output);
  }
  if (output.type === 'ChainExpression' && !isChainElement(output.expression)) {
    // A rewrite inside a chain can leave no link of it at the top: `keepShortCircuits`
    // (`features/sources/flow-dom.ts`) tests an optional link first, under a guard that keeps
    // the chain. Nothing is left for the chain to cut short, and yuku's `print` accepts only a
    // call or a member read in it, so its expression takes its place. `print` adds the
    // parentheses that place needs. A generated expression has no span of its own (`quote.ts`),
    // so it takes the chain's, and the source map still leads to the authored chain.
    const expression = output.expression as { start: number; end: number };
    if (expression.start === 0 && expression.end === 0) {
      expression.start = output.start as number;
      expression.end = output.end as number;
    }
    return expression as T;
  }
  if (output.type === 'Property' && output.shorthand && output.value !== undefined) {
    const property = output.value as { type?: string; name?: string; left?: { type?: string; name?: string } };
    const target = property.type === 'AssignmentPattern' ? property.left : property;
    const key = output.key as { name?: string };
    if (target?.type !== 'Identifier' || target.name !== key.name) {
      output.shorthand = false;
    }
  }
  if (!inside) {
    origins.set(output, origin);
  }
  return output as T;
}

/** What a `ChainExpression` may hold: a call, a member read, or `x!` around one. */
function isChainElement(value: unknown): boolean {
  const type = (value as { type?: string } | null)?.type;
  return type === 'CallExpression' || type === 'MemberExpression' || type === 'TSNonNullExpression';
}

/**
 * What `structuredClone` gives for a syntax tree, several times faster: plain objects and arrays
 * copied, a node met twice copied once and shared again in the copy. A finished component is
 * copied this way each time a module puts it in place, which with `structuredClone` measured as a
 * large part of emitting (2026-11-16). Anything else (a regular expression literal's value) goes
 * to `structuredClone`, as before.
 */
export function cloneTree<T>(value: T, seen: Map<object, unknown> = new Map()): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  const known = seen.get(value);
  if (known !== undefined) {
    return known as T;
  }
  if (Array.isArray(value)) {
    const output: unknown[] = [];
    seen.set(value, output);
    for (const item of value) {
      output.push(cloneTree(item, seen));
    }
    return output as T;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) {
    const output = structuredClone(value);
    seen.set(value, output);
    return output;
  }
  const output: Record<string, unknown> = {};
  seen.set(value, output);
  const node = value as Record<string, unknown>;
  for (const key in node) {
    const field = node[key];
    output[key] = field === null || typeof field !== 'object' ? field : cloneTree(field, seen);
  }
  return output as T;
}
