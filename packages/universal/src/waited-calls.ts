/**
 * `confirm()` and `alert()`, for a native page.
 *
 * In a browser each stops all code until the person has answered. On a phone the code runs on the thread that draws, so
 * nothing can stop it there: the question itself would never show. The build therefore has the code wait:
 *
 *     function remove() {                       async function remove() {
 *       if (!confirm('Delete it?')) return;  →    if (!await globalThis.__auwlaConfirm('Delete it?')) return;
 *       …                                         …
 *     }                                         }
 *
 * The rest of the function runs once the person has answered, as in a browser. The function becomes `async`, so one that
 * gives its caller something cannot be changed so: that caller would get a promise. It is refused with a message.
 */
import { parse, type Node } from 'yuku';

/** What a native page has in their place (`lynx/ask.ts`). */
const NATIVE: Readonly<Record<string, string>> = { confirm: 'globalThis.__auwlaConfirm', alert: 'globalThis.__auwlaAlert' };

/** Whether `code` may call one of them at all, which most modules do not. */
const MAY_ASK = /\b(?:confirm|alert)\s*(?:\?\.)?\(/;

type FunctionNode = Extract<Node, { type: 'FunctionDeclaration' | 'FunctionExpression' | 'ArrowFunctionExpression' }>;

/** One text to put in place of the code from `start` to `end`. */
interface Change {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** `code` with each of its calls waited for, and whether it has any. `path` is for messages. */
export function withWaitedCalls(code: string, path: string): { readonly code: string; readonly asks: boolean } {
  if (!MAY_ASK.test(code)) {
    return { code, asks: false };
  }

  const changes: Change[] = [];
  const madeAsync = new Set<Node>();
  visit(parse(code, { lang: 'ts', sourceType: 'module' }).program as Node, [], (node, parents) => {
    const name = askedBy(node, code);
    if (name === undefined || node.type !== 'CallExpression') {
      return;
    }

    const index = parents.findLastIndex(isFunction);
    const around = parents[index] as FunctionNode | undefined;
    if (around === undefined) {
      throw new Error(`auwla: ${path} calls \`${name}()\` as it loads. A native page cannot wait there: call it in a handler.`);
    }
    if (!around.async) {
      if (givesSomething(around, parents[index - 1])) {
        throw new Error(
          `auwla: ${path} calls \`${name}()\` in a function that returns something. A native page waits for the answer, so its caller would get a promise. Make the function \`async\` and \`await\` it.`,
        );
      }
      if (!madeAsync.has(around)) {
        madeAsync.add(around);
        // A method's own name comes before its function: `{ remove() { … } }`.
        const holder = parents[index - 1];
        const start = isMethod(holder, around) ? (holder as Node).start : around.start;
        changes.push({ start, end: start, text: 'async ' });
      }
    }

    // In brackets, as what follows may be a member of the answer: `confirm(…).toString()`.
    changes.push({ start: node.start, end: node.callee.end, text: `(await ${NATIVE[name]}` });
    changes.push({ start: node.end, end: node.end, text: ')' });
  });
  if (changes.length === 0) {
    return { code, asks: false };
  }

  // From the end, so that a change does not move those before it.
  let result = code;
  for (const { start, end, text } of changes.sort((one, other) => other.start - one.start || other.end - one.end)) {
    result = result.slice(0, start) + text + result.slice(end);
  }
  return { code: result, asks: true };
}

/** Which of the two a node calls: `confirm(…)`, `window.confirm(…)` or `globalThis.confirm(…)`. */
function askedBy(node: Node, code: string): string | undefined {
  if (node.type !== 'CallExpression') {
    return undefined;
  }
  const called = code.slice(node.callee.start, node.callee.end).replace(/\s+/g, '');
  const [, owner, name] = /^(?:(window|globalThis|self)\.)?(confirm|alert)$/.exec(called) ?? [];
  if (name === undefined) {
    return undefined;
  }
  // A function of the app's own by that name, or a parameter, is not the browser's.
  const own = new RegExp(`\\b(?:const|let|var|function|class)\\s+${name}\\b|[{(,]\\s*(?:[\\w$]+\\s+as\\s+|[\\w$]+\\s*:\\s*)?${name}\\s*(?=[,)}=])`);
  return owner === undefined && own.test(code) ? undefined : name;
}

function isFunction(node: Node): node is FunctionNode {
  return node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression';
}

/** Whether `holder` is the method that `inside` is the function of. */
function isMethod(holder: Node | undefined, inside: Node): boolean {
  return (holder?.type === 'Property' && holder.method && holder.value === inside)
    || (holder?.type === 'MethodDefinition' && holder.value === inside);
}

/**
 * Whether a function's caller may use what it gives. One that ends in `return value`, a getter, and a generator do.
 * An arrow without braces gives its value to whoever calls it, which for a handler is nobody, and for `list.filter(…)`
 * is the list.
 */
function givesSomething(node: FunctionNode, holder: Node | undefined): boolean {
  if (node.type === 'ArrowFunctionExpression' && node.expression) {
    return holder?.type === 'CallExpression' && holder.callee.type === 'MemberExpression';
  }
  if (('generator' in node && node.generator) || (holder?.type === 'Property' && holder.kind !== 'init') || (holder?.type === 'MethodDefinition' && holder.kind !== 'method')) {
    return true;
  }
  let gives = false;
  visit(node.body as Node, [], (inside) => {
    gives ||= inside.type === 'ReturnStatement' && inside.argument !== null;
  }, isFunction);
  return gives;
}

/** Call `see` for `node` and all in it, each with what it is in. What `skip` says yes to is not entered. */
function visit(node: Node, parents: readonly Node[], see: (node: Node, parents: readonly Node[]) => void, skip: (node: Node) => boolean = () => false): void {
  see(node, parents);
  const within = [...parents, node];
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (typeof child === 'object' && child !== null && typeof (child as Node).type === 'string' && !skip(child as Node)) {
        visit(child as Node, within, see, skip);
      }
    }
  }
}
