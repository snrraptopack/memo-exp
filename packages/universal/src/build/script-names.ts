/** How the build reads the names in an app's code: what is called, and whether a member of `document` is used. */
import type { Node } from 'yuku';

/** How `code` is written, by its file. The compiler's own output is TypeScript. */
export function languageOf(path: string): 'ts' | 'tsx' | 'jsx' {
  if (/\.tsx$/.test(path)) {
    return 'tsx';
  }
  return /\.(?:[cm]?js|jsx)$/.test(path) ? 'jsx' : 'ts';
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
 * A pattern for compiled code that uses one of these members of `document`, however the compiler has it:
 * `document.cookie`, `trackGlobal("document", document).cookie`, `methodOf(document, "querySelector")`.
 */
export function usesDocument(...members: readonly string[]): RegExp {
  return new RegExp(`\\bdocument\\s*(?:\\)?\\s*\\??\\.\\s*|,\\s*["'])(?:${members.join('|')})\\b`);
}
