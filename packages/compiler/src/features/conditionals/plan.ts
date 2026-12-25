/** Native lazy selectors, with independently retained branch templates. */
import type { Expression, Node } from 'yuku';
import { is } from 'yuku/utils';
import type {
  ConditionalBranch, ConditionalSelection, FunctionScoped, ProgramStep, Site, Template,
} from '../../core/plan/model';
import { unwrap } from '../../core/plan/jsx';

function isMappingCallBranch(node: Node): node is Extract<Node, { type: 'CallExpression' }> {
  if (!is.CallExpression(node) || !is.MemberExpression(node.callee) || node.callee.computed || !is.Identifier(node.callee.property)) {
    return false;
  }
  const method = node.callee.property.name;
  if (method === 'map') {
    return node.arguments.length >= 1 && is.ArrowFunctionExpression(node.arguments[0]);
  }
  if (method === 'from' && is.Identifier(node.callee.object) && node.callee.object.name === 'Array') {
    return node.arguments.length >= 2 && is.ArrowFunctionExpression(node.arguments[1]);
  }
  return false;
}

export function canPlanConditional(
  expression: Expression,
  hasMarkup: (node: Node) => boolean,
  allowMappingBranch = false,
): boolean {
  const node = unwrap(expression);
  if (is.JSXElement(node) || is.JSXFragment(node)) {
    return true;
  }
  if (is.ConditionalExpression(node)) {
    return canPlanConditional(node.consequent, hasMarkup, allowMappingBranch)
      && canPlanConditional(node.alternate, hasMarkup, allowMappingBranch);
  }
  if (is.LogicalExpression(node)) {
    return !hasMarkup(node.left) && canPlanConditional(node.right, hasMarkup, allowMappingBranch);
  }
  if (allowMappingBranch && isMappingCallBranch(node)) {
    return true;
  }
  return !hasMarkup(node);
}

export interface ConditionalContext {
  hasMarkup(node: Node): boolean;
  template(node: Extract<Node, { type: 'JSXElement' | 'JSXFragment' }>): { template: Template; sites: Site[] };
  /** Wrap a mapping-call branch (`items.map(...)` / `Array.from(...)`) as a 1-site branch so `row-lists` can lower it. */
  mappingBranch?(expression: Expression): ConditionalBranch;
}

export function planConditional(expression: Expression, context: ConditionalContext) {
  const planner = new SelectionPlanner(context);
  const selection = planner.select(expression);
  return { selection, branches: planner.branches, selectorInputs: planner.selectorInputs };
}

/** A component tail as it runs: setup segments, native statements, and returns. */
export interface ReturnTail {
  readonly steps: readonly ProgramStep[];
  /** Each component `return`, with whether its markup reads a variable declared in the tail's own blocks. */
  readonly returns: readonly { readonly node: Extract<Node, { type: 'ReturnStatement' }>; readonly readsBlockLocal: boolean }[];
  /** What a native statement computes before it returns, apart from return arguments. */
  readonly inputs: readonly Expression[];
  /** `var` declarations inside the native statements. */
  readonly functionScoped: readonly FunctionScoped[];
}

export function planReturnProgram(tail: ReturnTail, context: ConditionalContext) {
  const planner = new SelectionPlanner(context);
  const returns = new Map<Node, ConditionalSelection>();
  for (const { node, readsBlockLocal } of tail.returns) {
    const argument = node.argument ?? null;
    // A template branch is created outside the selector, where a variable of
    // the tail's own blocks is not in scope. Such markup becomes a captured
    // value, evaluated where it is written.
    if (argument === null || readsBlockLocal || !canPlanConditional(argument, context.hasMarkup)) {
      returns.set(node, planner.value(argument));
    } else {
      returns.set(node, planner.select(argument));
    }
  }
  planner.selectorInputs.push(...tail.inputs);
  // Control can reach the end of the body unless its last statement returns.
  const last = tail.steps.at(-1);
  const endsInReturn = last?.kind === 'native' && is.ReturnStatement(last.statement);
  const selection: ConditionalSelection = {
    kind: 'program',
    steps: tail.steps,
    returns,
    fallthrough: endsInReturn ? null : planner.primitiveBranch(),
    functionScoped: tail.functionScoped,
  };
  return { selection, branches: planner.branches, selectorInputs: planner.selectorInputs };
}

class SelectionPlanner {
  readonly branches: ConditionalBranch[] = [];
  readonly selectorInputs: Expression[] = [];
  // A fallthrough return can reach the same authored JSX along several paths.
  // It must retain one branch identity rather than remounting on a path change.
  private readonly markupBranches = new Map<Node, number>();

  constructor(private readonly context: ConditionalContext) {}

  primitiveBranch(): number {
    const index = this.branches.length;
    this.branches.push({ template: null, sites: [] });
    return index;
  }

  /** A branch that shows a value as it is, markup included. */
  value(expression: Expression | null): ConditionalSelection {
    if (expression !== null) this.selectorInputs.push(expression);
    return { kind: 'branch', index: this.primitiveBranch(), value: expression };
  }

  select(original: Expression): ConditionalSelection {
    const node = unwrap(original);
    if (is.JSXElement(node) || is.JSXFragment(node)) {
      const existing = this.markupBranches.get(node);
      if (existing !== undefined) {
        return { kind: 'branch', index: existing, value: null };
      }
      const index = this.branches.length;
      this.markupBranches.set(node, index);
      this.branches.push(this.context.template(node));
      return { kind: 'branch', index, value: null };
    }
    if (is.ConditionalExpression(node)) {
      this.selectorInputs.push(node.test);
      return {
        kind: 'test',
        test: node.test,
        consequent: this.select(node.consequent),
        alternate: this.select(node.alternate),
      };
    }
    if (is.LogicalExpression(node) && !this.context.hasMarkup(node.left)) {
      this.selectorInputs.push(node.left);
      return {
        kind: 'logical',
        operator: node.operator,
        left: node.left,
        right: this.select(node.right),
        fallback: this.primitiveBranch(),
      };
    }
    if (this.context.mappingBranch !== undefined && isMappingCallBranch(node) && this.context.hasMarkup(node)) {
      const index = this.branches.length;
      this.branches.push(this.context.mappingBranch(original));
      return { kind: 'branch', index, value: null };
    }
    // Anything else, markup in a call or a list included, is shown as a value.
    return this.value(original);
  }
}
