/**
 * An event attribute given a change instead of a function (`wiki/compiler/handlers.md`, "A handler is
 * a function").
 *
 * `onClick={open = !open}` reads like an instruction for later, but it is an expression, evaluated as
 * the component renders. It changes `open`, so the component renders again and changes it again, and
 * the page stands still without a word. TypeScript sees it by the type; a build does not run
 * TypeScript, so it is refused here, before anything is planned.
 */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import { CompileError } from '../../core/diagnostics';
import { eventName } from '../../core/plan/jsx';
import type { Resolved } from '../../core/resolve';
import { findAll } from '../../core/syntax';

/** The longest change a message repeats. A longer one, or one of several lines, is shown as an example. */
const LONGEST_SHOWN = 40;

/** Throws a `CompileError` at the first `on…` attribute whose value changes something as it renders. */
export function checkHandlerValues(resolved: Resolved): void {
  for (const { module, path } of resolved.modules) {
    for (const attribute of findAll(module.program, 'JSXAttribute')) {
      if (!is.JSXIdentifier(attribute.name) || !/^on[A-Z]/.test(attribute.name.name)) {
        continue;
      }
      const value = attribute.value;
      if (value === null || !is.JSXExpressionContainer(value) || !isChange(value.expression)) {
        continue;
      }

      const name = attribute.name.name;
      const written = module.source.slice(value.expression.start, value.expression.end);
      const change = written.length > LONGEST_SHOWN || written.includes('\n') ? 'open = !open' : written;
      const event = `@${eventName(name)}={${change}}`;
      throw CompileError.at(
        {
          what: `\`${name}\` is given a change, not a function to call later`,
          why: `The value of \`${name}\` is worked out as the component renders, so the change is made then, and not when the event happens. `
            + 'It can also make the component render again and again, which stops the page.',
          // Only `.auwla` files have `@click`, whose value may be the change itself.
          fix: path.endsWith('.auwla') ? `Write it as \`${event}\`, or put it in a function.` : 'Put it in a function.',
          example: { before: `${name}={${change}}`, after: `${name}={() => { ${change}; }}` },
          code: 'AW-C004',
        },
        path,
        module.source,
        value.expression.start,
      );
    }
  }
}

/** Whether evaluating `value` changes something, and gives no function an event could call. */
function isChange(value: Node): boolean {
  if (is.UpdateExpression(value)) {
    return true;
  }
  if (is.AssignmentExpression(value)) {
    return !mayBeFunction(value.right);
  }
  // `ready && (open = true)`, `ready ? open = true : undefined`, `(a = 1, b = 2)`.
  if (is.LogicalExpression(value)) {
    return isChange(value.right);
  }
  if (is.ConditionalExpression(value)) {
    return isChange(value.consequent) || isChange(value.alternate);
  }
  if (is.SequenceExpression(value)) {
    return isChange(value.expressions.at(-1)!);
  }
  return isWrapped(value) && isChange(value.expression);
}

/** Whether `value`, which is being assigned, is a function or may give one: `save ??= makeSave()`. */
function mayBeFunction(value: Node): boolean {
  if (is.Function(value) || is.CallExpression(value)) {
    return true;
  }
  if (is.AssignmentExpression(value)) {
    return mayBeFunction(value.right);
  }
  if (is.LogicalExpression(value)) {
    return mayBeFunction(value.left) || mayBeFunction(value.right);
  }
  if (is.ConditionalExpression(value)) {
    return mayBeFunction(value.consequent) || mayBeFunction(value.alternate);
  }
  return isWrapped(value) && mayBeFunction(value.expression);
}

/** Whether `value` is another one in parentheses, or with a type given to it. */
function isWrapped(value: Node): value is Extract<Node, { type: 'ParenthesizedExpression' | 'TSAsExpression' | 'TSNonNullExpression' | 'TSSatisfiesExpression' }> {
  return is.ParenthesizedExpression(value) || is.TSAsExpression(value)
    || is.TSNonNullExpression(value) || is.TSSatisfiesExpression(value);
}
