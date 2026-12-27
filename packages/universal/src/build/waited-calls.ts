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
 * The rest of the function runs once the person has answered, as in a browser. The function becomes `async`, so whoever calls
 * it by its name in the same module waits for it too, and so on outwards:
 *
 *     const sure = () => confirm('Delete it?');         const sure = async () => await globalThis.__auwlaConfirm('Delete it?');
 *     function remove() { if (sure()) … }          →    async function remove() { if (await sure()) … }
 *
 * **A caller that went on without the answer would do what was cancelled**: a promise counts as yes. So a function that
 * gives its caller something, and whose callers are not all known here, is refused with a message. For a handler, nobody
 * uses what it gives.
 */
import { parse, type Binding, type Node, type SourceFile } from 'yuku';
import { calledName, textOf } from './script-names.ts';

/** What a native page has in their place (`elements/dialog/ask.ts`). */
const NATIVE: Readonly<Record<string, string>> = { confirm: '__auwlaConfirm', alert: '__auwlaAlert' };

/** Whether `code` may call one of them at all, which most modules do not. */
const MAY_ASK = /\b(?:confirm|alert)\b/;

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
  const file = parse(code, { lang: 'ts', sourceType: 'module', analyze: true });
  const waiting = new Waiting(file, path, changes);
  visit(file.program as Node, (node) => {
    const asked = askedBy(node, file);
    if (asked === undefined) {
      return;
    }
    waiting.waitAround(node, asked.name);
    // In brackets, as what follows may be a member of the answer: `confirm(…).toString()`.
    if (asked.start === node.start) {
      changes.push({ start: node.start, end: asked.end, text: `(await ${asked.text}` });
    } else {
      changes.push({ start: node.start, end: node.start, text: '(await ' }, asked);
    }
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

/** The functions of a module that have to wait, each with those that call it. */
class Waiting {
  private readonly madeAsync = new Set<Node>();
  private readonly waitedFor = new Set<Node>();

  // Written out: Node runs this file with its types taken away, and knows no `constructor(private …)`.
  private readonly file: SourceFile;
  private readonly path: string;
  private readonly changes: Change[];

  constructor(file: SourceFile, path: string, changes: Change[]) {
    this.file = file;
    this.path = path;
    this.changes = changes;
  }

  /** Have the function around `node` be async, for `node` waits: for the answer of `name`, by way of `through` where that is another function. */
  waitAround(node: Node, name: string, through?: string): void {
    const { file, path } = this;
    const asks = `auwla: ${path} calls \`${name}()\`${through === undefined ? '' : `, by way of \`${through}()\`,`}`;
    let around = file.parentOf(node);
    while (around !== null && !isFunction(around)) {
      around = file.parentOf(around);
    }
    if (around === null) {
      throw new Error(`${asks} as it loads. A native page cannot wait there: call it in a handler.`);
    }
    // One that is async already gives its callers a promise in a browser too.
    if (around.async || this.madeAsync.has(around)) {
      return;
    }
    const holder = file.parentOf(around) ?? undefined;
    const cannot = `${asks} in a function that returns something. A native page waits for the answer, so its caller would get a promise, which counts as yes. `;
    if (cannotWait(around, holder)) {
      throw new Error(`${cannot}Ask in the function that calls it.`);
    }
    this.madeAsync.add(around);
    // A method's own name comes before its function: `{ remove() { … } }`.
    const start = isMethod(holder, around) ? (holder as Node).start : around.start;
    this.changes.push({ start, end: start, text: 'async ' });

    const gives = givesSomething(around);
    const named = bindingFor(around, holder, file);
    if (named === undefined) {
      if (gives && !isListener(around, file)) {
        throw new Error(`${cannot}Make the function \`async\` and \`await\` it, or write it with braces if nobody needs what it gives: \`() => { … }\`.`);
      }
      return;
    }
    for (const reference of named.references) {
      this.waitForUse(reference.node as Node, name, named.name, gives, cannot);
    }
    if (gives && isExported(around, file)) {
      throw new Error(`${cannot}Other modules may call \`${named.name}()\`: make it \`async\`, and \`await\` it there.`);
    }
  }

  /** One place that names a function which waits now. */
  private waitForUse(used: Node, name: string, through: string, gives: boolean, cannot: string): void {
    const call = callOf(used, this.file);
    if (call !== undefined) {
      if (!this.waitedFor.has(call)) {
        this.waitedFor.add(call);
        this.changes.push({ start: call.start, end: call.start, text: '(await ' }, { start: call.end, end: call.end, text: ')' });
        this.waitAround(call, name, through);
      }
    } else if (gives && !isListener(used, this.file)) {
      throw new Error(`${cannot}\`${through}\` is handed on, to where nobody waits for it: make it \`async\`, and \`await\` it there.`);
    }
  }
}

/** The call that has `used` as what it calls: `sure()`, and `callHanded(calleeOf(sure), […])`, which the compiler makes of it. */
function callOf(used: Node, file: SourceFile): Node | undefined {
  const holder = file.parentOf(used);
  if (holder?.type !== 'CallExpression') {
    return undefined;
  }
  if (holder.callee === used) {
    return holder;
  }
  const call = calledName(holder.callee as Node) === 'calleeOf' ? file.parentOf(holder) : null;
  return call?.type === 'CallExpression' && calledName(call.callee as Node) === 'callHanded' ? call : undefined;
}

/** Whether a function is handed to what calls it for an event or a moment, and does nothing with what it gives. */
function isListener(node: Node, file: SourceFile): boolean {
  const holder = file.parentOf(node);
  return holder?.type === 'CallExpression' && holder.callee !== node
    && /^(?:set(?:Fixed|Row)?Listener|addEventListener|listen|setTimeout|setInterval|queueMicrotask|requestAnimationFrame)$/.test(calledName(holder.callee as Node) ?? '');
}

/** The name by which a function is called: its own, or that of the `const` it is in. Undefined for one without. */
function bindingFor(node: FunctionNode, holder: Node | undefined, file: SourceFile): Binding | undefined {
  const id = node.type === 'FunctionDeclaration' ? node.id : holder?.type === 'VariableDeclarator' && holder.init === node ? holder.id : null;
  return id === null || (id as Node).type !== 'Identifier' ? undefined : file.bindingOf(id as Node) ?? undefined;
}

function isExported(node: Node, file: SourceFile): boolean {
  for (let around = file.parentOf(node); around !== null && !isFunction(around); around = file.parentOf(around)) {
    if (around.type === 'ExportNamedDeclaration' || around.type === 'ExportDefaultDeclaration') {
      return true;
    }
  }
  return false;
}

/** A call of one of the two: which, and what to have where it is named. */
interface Asked extends Change {
  readonly name: string;
}

/**
 * Which of the two a node calls, if any: `confirm(…)`, `window.confirm(…)` or `globalThis.confirm(…)`. In a handler that
 * is async, of an app with a package, the compiler has the runtime make the call, and gives it what to call:
 *
 *     callHanded(calleeOf(confirm), [question], …)
 *     callHanded(methodOf(window, "confirm"), [question], …)
 */
function askedBy(node: Node, file: SourceFile): Asked | undefined {
  if (node.type !== 'CallExpression') {
    return undefined;
  }
  // A function of the app's own by that name, or a parameter, is not the browser's.
  const isGlobal = (named: Node | undefined, names: readonly string[]): boolean => (
    named?.type === 'Identifier' && names.includes(named.name) && file.referenceOf(named)?.binding === null
  );
  const isOwner = (named: Node | undefined) => isGlobal(named, ['window', 'globalThis', 'self']);
  const asks = (name: string | undefined): name is string => name !== undefined && Object.hasOwn(NATIVE, name);

  const callee = node.callee as Node;
  if (isGlobal(callee, Object.keys(NATIVE)) || (callee.type === 'MemberExpression' && isOwner(callee.object as Node))) {
    const name = calledName(callee);
    return asks(name) ? { name, start: callee.start, end: callee.end, text: `globalThis.${NATIVE[name]}` } : undefined;
  }

  const found = node.arguments[0] as Node | undefined;
  if (calledName(callee) !== 'callHanded' || found?.type !== 'CallExpression') {
    return undefined;
  }
  const [first, second] = found.arguments as readonly Node[];
  if (calledName(found.callee as Node) === 'calleeOf' && isGlobal(first, Object.keys(NATIVE))) {
    const { name } = first as Extract<Node, { type: 'Identifier' }>;
    return { name, start: first!.start, end: first!.end, text: `globalThis.${NATIVE[name]}` };
  }
  if (calledName(found.callee as Node) === 'methodOf' && isOwner(first) && second !== undefined) {
    const name = textOf(second);
    return asks(name) ? { name, start: first!.start, end: second.end, text: `globalThis, "${NATIVE[name]}"` } : undefined;
  }
  return undefined;
}

function isFunction(node: Node): node is FunctionNode {
  return node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression';
}

/** Whether `holder` is the method that `inside` is the function of. */
function isMethod(holder: Node | undefined, inside: Node): boolean {
  return (holder?.type === 'Property' && holder.method && holder.value === inside)
    || (holder?.type === 'MethodDefinition' && holder.value === inside);
}

/** Whether a function can never be async: a getter, a constructor and a generator. */
function cannotWait(node: FunctionNode, holder: Node | undefined): boolean {
  return ('generator' in node && node.generator) || (holder?.type === 'Property' && holder.kind !== 'init') || (holder?.type === 'MethodDefinition' && holder.kind !== 'method');
}

/** Whether a function's caller may use what it gives: one that ends in `return value`, or an arrow without braces. */
function givesSomething(node: FunctionNode): boolean {
  if (node.type === 'ArrowFunctionExpression' && node.expression) {
    return true;
  }
  let gives = false;
  visit(node.body as Node, (inside) => {
    gives ||= inside.type === 'ReturnStatement' && inside.argument !== null;
  }, isFunction);
  return gives;
}

/** Call `see` for `node` and all in it. What `skip` says yes to is not entered. */
function visit(node: Node, see: (node: Node) => void, skip: (node: Node) => boolean = () => false): void {
  see(node);
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (typeof child === 'object' && child !== null && typeof (child as Node).type === 'string' && !skip(child as Node)) {
        visit(child as Node, see, skip);
      }
    }
  }
}
