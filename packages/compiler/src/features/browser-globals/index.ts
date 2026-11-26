/**
 * Browser globals a component reads while it renders, in a program a server renders
 * (`wiki/compiler/server.md`, "Browser globals while rendering"). The server has no `window`: the
 * render fails there and the browser renders the page instead, which works but loses what server
 * rendering is for. Development shows that failure in Vite's overlay once it happens
 * (`packages/vite/src/dev-recovery.ts`); this warns at compile time, for the reads the compiler can
 * see.
 *
 * Only a component's own render code counts. A nested function (an event handler, an `$effect`, a
 * `.map` callback, a helper) is skipped: it may run only in the browser, and the compiler doesn't
 * follow calls. A read in a branch of a conditional is skipped too: it is how code checks it is in
 * the browser (`typeof window !== 'undefined' && window.innerWidth`). A read in the condition
 * itself still throws on the server, so it still warns.
 */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import { unresolvedReferences } from '../../core/syntax';
import { locate, type CompileWarning } from '../../core/diagnostics';
import { componentNameNode } from '../../core/emit/component-key';
import type { Resolved, ResolvedModule } from '../../core/resolve';
import type { FunctionNode } from '../../core/resolve/functions';

/**
 * Globals the browser has and Bun, Node and Workers don't. Left out because a server runtime has
 * them: `navigator`, `self`, `alert`, `confirm`, `prompt`, `localStorage`, `sessionStorage`.
 */
const BROWSER_ONLY = new Set([
  'window', 'document', 'location', 'history', 'screen',
  'innerWidth', 'innerHeight', 'outerWidth', 'outerHeight', 'scrollX', 'scrollY', 'devicePixelRatio',
  'matchMedia', 'getComputedStyle', 'getSelection', 'customElements',
  'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'IntersectionObserver', 'ResizeObserver', 'MutationObserver',
  'HTMLElement', 'Element', 'Node', 'Image',
]);

export function browserGlobalWarnings(resolved: Resolved, components: ReadonlySet<FunctionNode>): CompileWarning[] {
  const warnings: CompileWarning[] = [];
  for (const entry of resolved.modules) {
    if (!entry.hasJsx) continue;
    const module = entry.module;
    // One warning per global in each component, at the first read.
    const reported = new Set<string>();
    for (const reference of unresolvedReferences(module)) {
      if (reference.inTypePosition || !BROWSER_ONLY.has(reference.name)) continue;
      const component = renderingComponent(entry, reference.node, components);
      if (component === null) continue;
      const name = componentNameNode(module, component)?.name ?? 'a component';
      const key = `${component.start}\0${reference.name}`;
      if (reported.has(key)) continue;
      reported.add(key);
      warnings.push(warningAt(entry, reference.node.start,
        `\`${reference.name}\` is read while ${name} renders, and the server has no \`${reference.name}\`: rendering `
        + 'this page on the server fails, and the browser renders it instead. Read it in an `$effect` or an event '
        + `handler, or only after \`typeof ${reference.name} !== 'undefined'\`.`));
    }
  }
  return warnings;
}

/**
 * The component whose render reads `node`, or null: a read inside a nested function, in a branch
 * of a conditional, or under `typeof` doesn't run unguarded on the server.
 */
function renderingComponent(entry: ResolvedModule, node: Node, components: ReadonlySet<FunctionNode>): FunctionNode | null {
  const module = entry.module;
  let child = node;
  for (const ancestor of module.ancestors(node)) {
    if (is.Function(ancestor)) return components.has(ancestor as FunctionNode) ? ancestor as FunctionNode : null;
    if (guards(ancestor, child)) return null;
    child = ancestor;
  }
  return null;
}

/** Whether `child`, directly inside `parent`, runs only when a check allowed it, or can't throw. */
function guards(parent: Node, child: Node): boolean {
  // `typeof window` can't throw; `typeof window.innerWidth` reads `window` first, and can.
  if (is.UnaryExpression(parent)) return parent.operator === 'typeof' && is.Identifier(child);
  if (is.IfStatement(parent) || is.ConditionalExpression(parent)) return parent.test !== child;
  if (is.LogicalExpression(parent)) return parent.right === child;
  if (is.SwitchStatement(parent)) return parent.discriminant !== child;
  if (is.TryStatement(parent)) return parent.block === child;
  return false;
}

/** A warning at an offset of the analyzed text, placed in the text the author wrote. */
function warningAt(entry: ResolvedModule, offset: number, message: string): CompileWarning {
  const { line, column } = locate(entry.authored, entry.origin.original(offset));
  return { message, path: entry.path, line, column };
}
