/**
 * What code reads of `window` and `document`, read from where a native page has it.
 *
 *     window.setInterval(…)         →   globalThis.setInterval(…)
 *     document.visibilityState      →   globalThis.__auwlaDocument.visibilityState
 *
 * In a browser `window` is the global object, so any member of it is one of that. What a native page lacks is
 * `undefined` there, as code expects that asks for it first. Of `document` only what a page has is read from it.
 *
 * `window` and `document` themselves are left undefined, which is how code tells that there is no DOM
 * (`lynx/web-platform/device.ts`): `typeof window === 'undefined'` stays as it is.
 *
 * **Which `window` is meant is the parser's to say.** A module may have a variable or a parameter by that name. A pattern
 * for those took the compiler's own `methodOf(window, "prompt")` for one, and left a whole module as it was, which then
 * ended with "window is not defined".
 */
import { parse, type Node } from 'yuku';

/** Where a native page has the members of the two. */
const PAGE_OBJECTS = { window: 'globalThis', document: 'globalThis.__auwlaDocument' };

type PageObject = keyof typeof PAGE_OBJECTS;

/** What a native page has of `document`. */
const DOCUMENT_MEMBERS: ReadonlySet<string> = new Set([
  'addEventListener', 'removeEventListener', 'visibilityState', 'hidden', 'activeElement', 'cookie', 'documentElement',
  'querySelector', 'querySelectorAll', 'getElementById', 'createElement', 'body',
  // With a `<canvas>`, whose words wait for their font (`elements/canvas/words.ts`).
  'fonts',
]);

/** Whether `code` may name one of them at all, which most modules do not. */
const MAY_NAME = /\b(?:window|document)\b/;

/** How `code` is written, by its file. The compiler's own output is TypeScript. */
export function languageOf(path: string): 'ts' | 'tsx' | 'jsx' {
  if (/\.tsx$/.test(path)) {
    return 'tsx';
  }
  return /\.(?:[cm]?js|jsx)$/.test(path) ? 'jsx' : 'ts';
}

/** `code` with those members read from where a native page has them. `path` is its file. */
export function withPageMembers(code: string, path = 'module.ts'): string {
  if (!MAY_NAME.test(code)) {
    return code;
  }

  const file = parse(code, { lang: languageOf(path), sourceType: 'module', analyze: true });
  let result = '';
  let done = 0;
  // In the order they are written.
  for (const reference of file.references) {
    const { name, node } = reference;
    if ((name !== 'window' && name !== 'document') || reference.binding !== null || reference.inTypePosition) {
      continue;
    }
    if (isForMember(node as Node, name, file.parentOf(node as Node))) {
      result += code.slice(done, node.start) + PAGE_OBJECTS[name];
      done = node.end;
    }
  }
  return result + code.slice(done);
}

/** Whether `node`, which names `window` or `document`, is there for a member that a native page has. */
function isForMember(node: Node, name: PageObject, parent: Node | null): boolean {
  if (parent === null) {
    return false;
  }
  const has = (member: string | undefined) => name === 'window' || (member !== undefined && DOCUMENT_MEMBERS.has(member));

  // window.location, window['location']
  if (parent.type === 'MemberExpression' && parent.object === node) {
    return has(parent.computed ? textOf(parent.property as Node) : (parent.property as { name: string }).name);
  }
  // const { location } = window
  if (parent.type === 'VariableDeclarator' && parent.init === node && parent.id.type === 'ObjectPattern') {
    return name === 'window';
  }
  // The compiler's own ways to say the same.
  if (parent.type === 'CallExpression') {
    const [first, second] = parent.arguments as readonly Node[];
    switch (calledName(parent.callee as Node)) {
      // methodOf(window, "prompt"): the method that a call hands the app's data to.
      case 'methodOf':
        return first === node && second !== undefined && has(textOf(second));
      // trackGlobal("document", document).cookie: a global that the app writes to.
      case 'trackGlobal':
        return second === node;
      default:
        return false;
    }
  }
  return false;
}

/** The name of what is called: `methodOf`, of `_MD.methodOf(…)` as well. */
export function calledName(callee: Node): string | undefined {
  if (callee.type === 'Identifier') {
    return callee.name;
  }
  return callee.type === 'MemberExpression' && !callee.computed ? (callee.property as { name?: string }).name : undefined;
}

/** The text a node stands for, when it is one: `"prompt"`. */
export function textOf(node: Node): string | undefined {
  return node.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined;
}

/**
 * A pattern for compiled code that uses one of these members of `document`, however the compiler has it (above):
 * `document.cookie`, `trackGlobal("document", document).cookie`, `methodOf(document, "querySelector")`.
 */
export function usesDocument(...members: readonly string[]): RegExp {
  return new RegExp(`\\bdocument\\s*(?:\\)?\\s*\\??\\.\\s*|,\\s*["'])(?:${members.join('|')})\\b`);
}
