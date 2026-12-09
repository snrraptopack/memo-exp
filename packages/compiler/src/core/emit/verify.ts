/**
 * Verify that emitted JavaScript never references an undeclared compiler-generated identifier.
 *
 * A miscompile that omits a runtime import (`_MD`, `_data`) or emits a block-scoped reader
 * (`_read_verb`) outside its block otherwise surfaces only at run time, far from the module that
 * broke. Checking every free value identifier against the module's authored names and standard
 * built-ins catches that class of bug at compile time with zero false positives for authored globals.
 */
import type { Node, Program } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../syntax';
import { CompileError, compilerBug } from '../diagnostics';
import { boundNames } from '../../features/state/request-scope';

interface Scope {
  readonly names: ReadonlySet<string>;
  readonly parent: Scope | null;
}

const POSITION_KEYS = new Set(['type', 'start', 'end', 'loc', 'range']);

/** Built-in globals that compiler-emitted code may reference directly without importing. */
const COMPILER_BUILTINS = new Set([
  'undefined', 'Infinity', 'NaN', 'arguments', 'globalThis',
  'Object', 'Array', 'Symbol', 'Error', 'TypeError', 'RangeError',
  'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Reflect', 'JSON',
  'Function', 'String', 'Number', 'Boolean', 'Math', 'Date', 'RegExp',
  'console', 'document', 'window', 'URL', 'Response', 'Request', 'Headers', 'FormData',
]);

/** Names that belong to TypeScript type syntax, not runtime JavaScript expressions. */
const TYPE_KEYS = new Set([
  'typeAnnotation', 'returnType', 'typeParameters', 'superTypeArguments', 'typeArguments',
  'implements', 'definite', 'declare', 'override', 'readonly', 'accessibility', 'abstract',
  'importKind', 'exportKind',
]);

/**
 * Check `tree` for free compiler-generated identifiers and local export specifiers that have no
 * binding in scope. Throws a `CompileError` naming the offending module and identifier.
 */
export function verifyEmittedBindings(tree: Program, authored: Module, path: string): void {
  const allowed = new Set<string>(COMPILER_BUILTINS);
  for (const binding of authored.bindings) allowed.add(binding.name);
  for (const reference of authored.references) allowed.add(reference.name);

  const missing = findMissingGeneratedIdentifier(tree, allowed);
  if (missing !== null) {
    throw new CompileError(
      compilerBug(`emitted code references undefined identifier \`${missing}\``),
      path,
    );
  }
}

/**
 * Walk `tree` with lexical scopes and return the first unbound identifier not in `allowed`,
 * or `null` when every generated identifier is properly declared in scope.
 */
export function findMissingGeneratedIdentifier(tree: Program, allowed: ReadonlySet<string>): string | null {
  const topLevel = new Set<string>();
  collectTopLevelNames(tree.body as Node[], topLevel);
  const rootScope: Scope = { names: topLevel, parent: null };

  const inScope = (name: string, scope: Scope | null): boolean => {
    for (let current = scope; current !== null; current = current.parent) {
      if (current.names.has(name)) return true;
    }
    return false;
  };

  let missing: string | null = null;

  const checkName = (name: string, scope: Scope | null): void => {
    if (missing !== null) return;
    if (!inScope(name, scope) && !allowed.has(name)) {
      missing = name;
    }
  };

  const visitChildren = (node: Node, scope: Scope | null): void => {
    if (missing !== null) return;
    for (const [key, value] of Object.entries(node)) {
      if (POSITION_KEYS.has(key) || TYPE_KEYS.has(key)) continue;
      if (Array.isArray(value)) {
        for (const item of value) {
          if (isNode(item)) visit(item, scope);
          if (missing !== null) return;
        }
      } else if (isNode(value)) {
        visit(value, scope);
        if (missing !== null) return;
      }
    }
  };

  const visitPattern = (node: Node, scope: Scope | null): void => {
    if (missing !== null) return;
    if (is.Identifier(node)) return;
    if (is.TSParameterProperty(node)) {
      visitPattern(node.parameter, scope);
      return;
    }
    if (is.AssignmentPattern(node)) {
      visitPattern(node.left, scope);
      visit(node.right, scope);
      return;
    }
    if (is.ArrayPattern(node)) {
      for (const element of node.elements) {
        if (element !== null) visitPattern(element, scope);
      }
      return;
    }
    if (is.ObjectPattern(node)) {
      for (const property of node.properties) {
        if (is.RestElement(property)) {
          visitPattern(property.argument, scope);
          continue;
        }
        if (property.computed) visit(property.key, scope);
        visitPattern(property.value, scope);
      }
      return;
    }
    if (is.RestElement(node)) {
      visitPattern(node.argument, scope);
      return;
    }
    visit(node, scope);
  };

  const visitFunction = (
    node: Extract<Node, { type: 'FunctionDeclaration' | 'FunctionExpression' | 'ArrowFunctionExpression' }>,
    parentScope: Scope | null,
  ): void => {
    const declared = new Set<string>();
    for (const param of node.params) boundNames(is.TSParameterProperty(param) ? param.parameter : param, declared);
    if (is.FunctionExpression(node) && node.id !== null) declared.add(node.id.name);
    if (!is.ArrowFunctionExpression(node)) declared.add('arguments');

    const body = node.body;
    if (body !== null && is.BlockStatement(body)) {
      hoistedVars(body, declared);
      lexicalNames(body.body as Node[], declared);
    }

    const scope: Scope = { names: declared, parent: parentScope };
    for (const param of node.params) visitPattern(param, scope);
    if (body === null) return;

    if (is.BlockStatement(body)) {
      for (const stmt of body.body as Node[]) visit(stmt, scope);
    } else {
      visit(body, scope);
    }
  };

  const visit = (node: Node, scope: Scope | null): void => {
    if (missing !== null) return;

    // Unwrap TypeScript value-preserving expressions; ignore pure type nodes.
    if (is.TSAsExpression(node) || is.TSNonNullExpression(node) || is.TSSatisfiesExpression(node)
      || is.TSTypeAssertion(node) || is.TSInstantiationExpression(node)) {
      visit(node.expression, scope);
      return;
    }
    if (node.type.startsWith('TS')) {
      return;
    }

    if (is.Identifier(node)) {
      checkName(node.name, scope);
      return;
    }
    if (is.FunctionDeclaration(node) || is.FunctionExpression(node) || is.ArrowFunctionExpression(node)) {
      visitFunction(node, scope);
      return;
    }
    if (is.MemberExpression(node)) {
      visit(node.object, scope);
      if (node.computed) visit(node.property, scope);
      return;
    }
    if (is.Property(node) || is.MethodDefinition(node) || is.PropertyDefinition(node) || is.AccessorProperty(node)) {
      if (node.computed) visit(node.key, scope);
      if (node.value !== null && node.value !== undefined) visit(node.value as Node, scope);
      return;
    }
    if (is.VariableDeclaration(node)) {
      for (const declarator of node.declarations) {
        visitPattern(declarator.id, scope);
        if (declarator.init !== null) visit(declarator.init, scope);
      }
      return;
    }
    if (is.ClassDeclaration(node) || is.ClassExpression(node)) {
      if (node.superClass !== null) visit(node.superClass, scope);
      const declared = new Set<string>();
      if (node.id !== null) declared.add(node.id.name);
      visit(node.body, { names: declared, parent: scope });
      return;
    }
    if (is.BlockStatement(node) || is.StaticBlock(node)) {
      const declared = new Set<string>();
      lexicalNames(node.body as Node[], declared);
      const inside: Scope = { names: declared, parent: scope };
      for (const stmt of node.body as Node[]) visit(stmt, inside);
      return;
    }
    if (is.ForStatement(node) || is.ForInStatement(node) || is.ForOfStatement(node)) {
      const head = is.ForStatement(node) ? node.init : node.left;
      const declared = new Set<string>();
      if (head !== null && is.VariableDeclaration(head) && head.kind !== 'var') {
        for (const declarator of head.declarations) boundNames(declarator.id, declared);
      }
      visitChildren(node, { names: declared, parent: scope });
      return;
    }
    if (is.SwitchStatement(node)) {
      visit(node.discriminant, scope);
      const declared = new Set<string>();
      lexicalNames(node.cases.flatMap((entry) => entry.consequent as Node[]), declared);
      const inside: Scope = { names: declared, parent: scope };
      for (const entry of node.cases) {
        if (entry.test !== null) visit(entry.test, inside);
        for (const stmt of entry.consequent as Node[]) visit(stmt, inside);
      }
      return;
    }
    if (is.CatchClause(node)) {
      const declared = new Set<string>();
      if (node.param !== null) boundNames(node.param, declared);
      lexicalNames(node.body.body as Node[], declared);
      const inside: Scope = { names: declared, parent: scope };
      if (node.param !== null) visitPattern(node.param, inside);
      for (const stmt of node.body.body as Node[]) visit(stmt, inside);
      return;
    }
    if (is.LabeledStatement(node)) {
      visit(node.body, scope);
      return;
    }
    if (is.BreakStatement(node) || is.ContinueStatement(node) || is.MetaProperty(node)
      || is.ImportDeclaration(node) || is.ExportAllDeclaration(node)) {
      return;
    }
    if (is.ExportNamedDeclaration(node)) {
      if (node.exportKind === 'type') return;
      if (node.declaration !== null) {
        visit(node.declaration, scope);
      } else if (node.source === null) {
        for (const specifier of node.specifiers) {
          if (is.ExportSpecifier(specifier) && specifier.exportKind !== 'type' && is.Identifier(specifier.local)) {
            checkName(specifier.local.name, scope);
          }
        }
      }
      return;
    }
    visitChildren(node, scope);
  };

  for (const stmt of tree.body as Node[]) {
    visit(stmt, rootScope);
    if (missing !== null) break;
  }

  return missing;
}

function collectTopLevelNames(body: readonly Node[], into: Set<string>): void {
  for (const stmt of body) {
    if (is.ImportDeclaration(stmt)) {
      if (stmt.importKind === 'type') continue;
      for (const specifier of stmt.specifiers) {
        if (is.ImportSpecifier(specifier) && specifier.importKind === 'type') continue;
        into.add(specifier.local.name);
      }
      continue;
    }
    if (is.ExportNamedDeclaration(stmt) && stmt.declaration !== null) {
      collectDeclarationNames(stmt.declaration, into);
      continue;
    }
    if (is.ExportDefaultDeclaration(stmt)) {
      if ((is.FunctionDeclaration(stmt.declaration) || is.ClassDeclaration(stmt.declaration)) && stmt.declaration.id !== null) {
        into.add(stmt.declaration.id.name);
      }
      continue;
    }
    collectDeclarationNames(stmt, into);
  }
  for (const stmt of body) {
    hoistedVars(stmt, into);
  }
}

function collectDeclarationNames(stmt: Node, into: Set<string>): void {
  if (is.VariableDeclaration(stmt)) {
    for (const declarator of stmt.declarations) boundNames(declarator.id, into);
  } else if ((is.FunctionDeclaration(stmt) || is.ClassDeclaration(stmt)) && stmt.id !== null) {
    into.add(stmt.id.name);
  }
}

function lexicalNames(statements: readonly Node[], into: Set<string>): void {
  for (const stmt of statements) {
    if (is.VariableDeclaration(stmt) && stmt.kind !== 'var') {
      for (const declarator of stmt.declarations) boundNames(declarator.id, into);
    } else if ((is.ClassDeclaration(stmt) || is.FunctionDeclaration(stmt)) && stmt.id !== null) {
      into.add(stmt.id.name);
    }
  }
}

function hoistedVars(node: Node, into: Set<string>): void {
  if (is.VariableDeclaration(node) && node.kind === 'var') {
    for (const declarator of node.declarations) boundNames(declarator.id, into);
  }
  for (const [key, value] of Object.entries(node)) {
    if (POSITION_KEYS.has(key) || TYPE_KEYS.has(key)) continue;
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      if (!isNode(item)) continue;
      if (is.FunctionDeclaration(item) || is.FunctionExpression(item) || is.ArrowFunctionExpression(item)) continue;
      if (is.ClassDeclaration(item) || is.ClassExpression(item)) continue;
      hoistedVars(item, into);
    }
  }
}

function isNode(value: unknown): value is Node {
  return value !== null && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string';
}
