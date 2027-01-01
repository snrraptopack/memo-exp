/**
 * The hot runtime's calls in a module built with `hot` (`wiki/compiler/project.md`, "Hot
 * replacement"). Added to the printed module's tree after linking, so companion outputs get them
 * too. The added nodes have no place in the authored text, so a source map leaves them unmapped.
 */
import type { Node, Statement } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../../core/syntax';
import { numberLiteral, statement, stringLiteral } from '../../core/emit/quote';

const DEFAULT_HOT_RUNTIME_PATH = '@auwla/runtime/hot';
const MODULE_EFFECTS = 'aw:effects:';

type Program = Extract<Node, { type: 'Program' }>;

export interface HotModule {
  /** The module defines components under keys, which the hot runtime must see defined. */
  readonly definesComponents: boolean;
  /** The module accepts its own update (`boundary.ts`). */
  readonly accepts: boolean;
  /** Each keyed component's line in its file, for the devtools (`wiki/devtools.md`). */
  readonly sources?: readonly { readonly key: string; readonly line: number }[];
}

/**
 * Adds to `tree`:
 * - before each module-scope effect scope its top level makes, `moduleEvaluating(path)`, which
 *   stops the effects of the module's previous evaluation. Placed there, not first: a companion
 *   module can make the scope of the module importing it, and evaluates before it;
 * - the hot runtime's import, first, so its hooks see every definition that follows, then where
 *   each component is written (`componentSource`), for the devtools;
 * - for a module that accepts its own update, the boundary, last.
 */
export function addHotRuntime(tree: Program, module: HotModule, hotRuntimePath = DEFAULT_HOT_RUNTIME_PATH): void {
  const statements = tree.body as Statement[];
  const usesHot = module.definesComponents || module.accepts || statements.some((node) => moduleEffectScope(node) !== null);
  // Decided from the top level alone, so a module that needs nothing is not walked for a name.
  if (!usesHot) {
    return;
  }
  const hot = freshName(tree, '__aw_hot');
  const body: Statement[] = [];
  for (const node of statements) {
    const owner = moduleEffectScope(node);
    if (owner !== null) {
      body.push(statement('$$hot.moduleEvaluating($$path);', {
        hot, path: stringLiteral(owner.slice(MODULE_EFFECTS.length)),
      }));
    }
    body.push(node);
  }

  if (module.accepts) {
    // A dev server finds `import.meta.hot.accept(` in the code to know the module accepts itself.
    body.push(statement('if (import.meta.hot) import.meta.hot.accept(() => $$hot.acceptComponents());', { hot }));
  }
  // Where each component is written, so the devtools can name its line and open it.
  for (const source of [...(module.sources ?? [])].reverse()) {
    body.unshift(statement('$$hot.componentSource($$key, $$line);', {
      hot, key: stringLiteral(source.key), line: numberLiteral(source.line),
    }));
  }
  body.unshift(statement(`import * as $$hot from ${JSON.stringify(hotRuntimePath)};`, { hot }));
  tree.body = body as typeof tree.body;
}

/** `const _effects = _MD.createEffectScope("aw:effects:./store.ts", …)`: its owner, or null. */
function moduleEffectScope(node: Node): string | null {
  if (!is.VariableDeclaration(node) || node.declarations.length !== 1) {
    return null;
  }
  const init = node.declarations[0]!.init;
  if (init == null || !is.CallExpression(init) || !is.MemberExpression(init.callee)) {
    return null;
  }
  const property = init.callee.property;
  const owner = init.arguments[0];
  if (!is.Identifier(property) || property.name !== 'createEffectScope' || owner === undefined) {
    return null;
  }
  return is.Literal(owner) && typeof owner.value === 'string' && owner.value.startsWith(MODULE_EFFECTS)
    ? owner.value
    : null;
}

/** `base`, or `base` with a number, that no identifier in `tree` already uses. */
function freshName(tree: Program, base: string): string {
  const used = new Set(findAll(tree, ['Identifier']).map((node) => (node as { name: string }).name));
  let name = base;
  for (let suffix = 2; used.has(name); suffix++) {
    name = `${base}${suffix}`;
  }
  return name;
}
