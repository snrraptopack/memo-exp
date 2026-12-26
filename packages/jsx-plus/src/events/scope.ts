/**
 * Lexical scope resolution for `@event` modifiers (DX-53).
 *
 * Per DX-53, built-in runtime modifiers (`.debounce`, `.log`, `.throttle`,
 * `.once`, `.outside`, ...) come from `@auwla/events` automatically unless a
 * binding of the same name exists in lexical scope at that element, in which
 * case the in-scope binding wins.
 *
 * This module walks the parsed `yuku` AST of the normalized TSX module and
 * reports, for each event site's generated offset, which candidate modifier
 * names are declared or imported in enclosing lexical scopes.
 */
import type { Node } from 'yuku';
import type { VerbatimMapping } from '../model';

export interface EventScopeSite {
  /** Authored offset of `@` for this event attribute. */
  readonly at: number;
  /** Built-in `@auwla/events` modifier names referenced on this attribute. */
  readonly candidates: readonly string[];
}

/** Collect every identifier bound by a JS/TS destructuring or parameter pattern. */
function collectPatternNames(pattern: Node | null | undefined, into: Set<string>): void {
  if (pattern === null || pattern === undefined) return;

  switch (pattern.type) {
    case 'Identifier':
      into.add((pattern as { name: string }).name);
      return;
    case 'AssignmentPattern':
      collectPatternNames((pattern as { left: Node }).left, into);
      return;
    case 'RestElement':
      collectPatternNames((pattern as { argument: Node }).argument, into);
      return;
    case 'ArrayPattern': {
      const elements = (pattern as { elements: readonly (Node | null)[] }).elements;
      for (const element of elements) {
        collectPatternNames(element, into);
      }
      return;
    }
    case 'ObjectPattern': {
      const properties = (pattern as { properties: readonly Node[] }).properties;
      for (const prop of properties) {
        if (prop.type === 'RestElement') {
          collectPatternNames((prop as { argument: Node }).argument, into);
        } else if (prop.type === 'Property') {
          collectPatternNames((prop as { value: Node }).value, into);
        }
      }
      return;
    }
    case 'TSParameterProperty':
      collectPatternNames((pattern as { parameter: Node }).parameter, into);
      return;
    default:
      return;
  }
}

/** Collect runtime value declarations directly owned by a statement list. */
function collectStatementListNames(
  statements: readonly Node[],
  blockNames: Set<string>,
  varNames: Set<string>,
): void {
  for (const statement of statements) {
    collectStatementNames(statement, blockNames, varNames);
  }
}

function collectStatementNames(
  statement: Node,
  blockNames: Set<string>,
  varNames: Set<string>,
): void {
  switch (statement.type) {
    case 'ImportDeclaration': {
      const decl = statement as { importKind?: string; specifiers?: readonly Node[] };
      if (decl.importKind === 'type') return;
      for (const spec of decl.specifiers ?? []) {
        const specObj = spec as { importKind?: string; local?: { name?: string } };
        if (specObj.importKind === 'type') continue;
        if (specObj.local?.name !== undefined) {
          blockNames.add(specObj.local.name);
        }
      }
      return;
    }
    case 'VariableDeclaration': {
      const decl = statement as { kind: string; declarations: readonly { id: Node }[] };
      const target = decl.kind === 'var' ? varNames : blockNames;
      for (const item of decl.declarations) {
        collectPatternNames(item.id, target);
      }
      return;
    }
    case 'FunctionDeclaration': {
      const decl = statement as { id?: { name?: string } | null };
      if (decl.id?.name !== undefined) {
        blockNames.add(decl.id.name);
      }
      return;
    }
    case 'ClassDeclaration': {
      const decl = statement as { id?: { name?: string } | null };
      if (decl.id?.name !== undefined) {
        blockNames.add(decl.id.name);
      }
      return;
    }
    case 'TSEnumDeclaration': {
      const decl = statement as { id?: { name?: string } | null };
      if (decl.id?.name !== undefined) {
        blockNames.add(decl.id.name);
      }
      return;
    }
    case 'ExportNamedDeclaration':
    case 'ExportDefaultDeclaration': {
      const decl = (statement as { declaration?: Node | null }).declaration;
      if (decl !== null && decl !== undefined) {
        collectStatementNames(decl, blockNames, varNames);
      }
      return;
    }
    default:
      return;
  }
}

/** Collect `var` declarations anywhere inside a function/program without crossing nested functions. */
function collectHoistedVars(node: Node, into: Set<string>): void {
  if (node.type === 'VariableDeclaration' && (node as { kind: string }).kind === 'var') {
    for (const decl of (node as { declarations: readonly { id: Node }[] }).declarations) {
      collectPatternNames(decl.id, into);
    }
    return;
  }
  if (
    node.type === 'FunctionDeclaration'
    || node.type === 'FunctionExpression'
    || node.type === 'ArrowFunctionExpression'
    || node.type === 'StaticBlock'
  ) {
    return;
  }
  visitChildren(node, (child) => collectHoistedVars(child, into));
}

function visitChildren(node: Node, visit: (child: Node) => void): void {
  for (const [key, value] of Object.entries(node as unknown as Record<string, unknown>)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== null && typeof item === 'object' && 'type' in item) {
          visit(item as Node);
        }
      }
    } else if (value !== null && typeof value === 'object' && 'type' in value) {
      visit(value as Node);
    }
  }
}

/** Map an authored offset to its generated offset (or the nearest span covering/preceding it). */
function generatedOffsetOf(mappings: readonly VerbatimMapping[], authoredOffset: number): number {
  let best = 0;
  for (const mapping of mappings) {
    const [aStart, aEnd] = mapping.authored;
    const [gStart, gEnd] = mapping.generated;
    if (authoredOffset >= aStart && authoredOffset <= aEnd) {
      return gStart + (authoredOffset - aStart);
    }
    if (aEnd <= authoredOffset) {
      best = gEnd;
    }
  }
  return best;
}

/**
 * Find every runtime-modifier name that is shadowed by a binding in lexical
 * scope at each `@event` site. Returns an empty map when nothing is shadowed.
 */
export function findShadowedModifiers(
  program: Node,
  mappings: readonly VerbatimMapping[],
  sites: readonly EventScopeSite[],
  allCandidates: ReadonlySet<string>,
): Map<number, Set<string>> {
  const shadowed = new Map<number, Set<string>>();
  if (sites.length === 0 || allCandidates.size === 0) {
    return shadowed;
  }

  // Convert authored `@` offsets to their corresponding generated offsets inside `program`.
  const targets = sites.map((site) => ({
    at: site.at,
    offset: generatedOffsetOf(mappings, site.at),
    candidates: site.candidates,
  }));

  function recordAt(target: (typeof targets)[number], scopes: readonly Set<string>[]): void {
    for (const candidate of target.candidates) {
      if (scopes.some((scope) => scope.has(candidate))) {
        let entry = shadowed.get(target.at);
        if (entry === undefined) {
          entry = new Set();
          shadowed.set(target.at, entry);
        }
        entry.add(candidate);
      }
    }
  }

  function walkNode(node: Node, scopes: Set<string>[], activeTargets: typeof targets): void {
    if (activeTargets.length === 0) return;

    const nodeStart = (node as { start?: number }).start ?? 0;
    const nodeEnd = (node as { end?: number }).end ?? Number.POSITIVE_INFINITY;
    const matching = activeTargets.filter((item) => item.offset >= nodeStart && item.offset <= nodeEnd);
    if (matching.length === 0) return;

    const nextScope = new Set<string>();
    const varNames = new Set<string>();

    if (node.type === 'Program') {
      const body = (node as { body: readonly Node[] }).body;
      collectStatementListNames(body, nextScope, varNames);
      for (const stmt of body) collectHoistedVars(stmt, varNames);
      for (const name of varNames) nextScope.add(name);
    } else if (node.type === 'BlockStatement') {
      collectStatementListNames((node as { body: readonly Node[] }).body, nextScope, varNames);
    } else if (node.type === 'SwitchStatement') {
      const cases = (node as { cases?: readonly { consequent?: readonly Node[] }[] }).cases ?? [];
      for (const switchCase of cases) {
        if (switchCase.consequent !== undefined) {
          collectStatementListNames(switchCase.consequent, nextScope, varNames);
        }
      }
    } else if (
      node.type === 'FunctionDeclaration'
      || node.type === 'FunctionExpression'
      || node.type === 'ArrowFunctionExpression'
    ) {
      const fn = node as { id?: { name?: string } | null; params?: readonly Node[]; body?: Node | null };
      if (node.type === 'FunctionExpression' && fn.id?.name !== undefined) {
        nextScope.add(fn.id.name);
      }
      for (const param of fn.params ?? []) {
        collectPatternNames(param, nextScope);
      }
      if (fn.body !== null && fn.body !== undefined) {
        collectHoistedVars(fn.body, varNames);
        for (const name of varNames) nextScope.add(name);
      }
    } else if (node.type === 'ForStatement' || node.type === 'ForOfStatement' || node.type === 'ForInStatement') {
      const loop = node as { init?: Node | null; left?: Node | null };
      const decl = loop.init ?? loop.left;
      if (decl?.type === 'VariableDeclaration') {
        collectStatementNames(decl, nextScope, varNames);
      }
    } else if (node.type === 'CatchClause') {
      collectPatternNames((node as { param?: Node | null }).param, nextScope);
    }

    const pushed = nextScope.size > 0;
    if (pushed) {
      scopes.push(nextScope);
    }

    let descended = false;
    visitChildren(node, (child) => {
      const childStart = (child as { start?: number }).start ?? 0;
      const childEnd = (child as { end?: number }).end ?? -1;
      const childTargets = matching.filter((item) => item.offset >= childStart && item.offset <= childEnd);
      if (childTargets.length > 0) {
        descended = true;
        walkNode(child, scopes, childTargets);
      }
    });

    if (!descended) {
      for (const target of matching) {
        recordAt(target, scopes);
      }
    } else {
      // Any target sitting directly inside `node` between children still gets recorded at this scope.
      for (const target of matching) {
        let coveredByChild = false;
        visitChildren(node, (child) => {
          const childStart = (child as { start?: number }).start ?? 0;
          const childEnd = (child as { end?: number }).end ?? -1;
          if (target.offset >= childStart && target.offset <= childEnd) {
            coveredByChild = true;
          }
        });
        if (!coveredByChild) {
          recordAt(target, scopes);
        }
      }
    }

    if (pushed) {
      scopes.pop();
    }
  }

  walkNode(program, [], targets);
  return shadowed;
}
