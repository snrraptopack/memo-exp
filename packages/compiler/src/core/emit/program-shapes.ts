/**
 * Stored markup that has the same shape shares its program (`wiki/compiler/output.md`, "Shared
 * program shapes", 2026-12-03).
 *
 * Each stored JSX value gets a program that mounts it and updates it (`render-value.ts`). Many
 * of a module's programs differ only in their template and in their own local names: every
 * `<b>{x}</b>` mounts the same way, whatever `x` is. The build report found 205 programs in
 * Triaxis with 61 shapes, the repeats 71 of their 148 kB. Programs of one shape in a module are
 * written once, as a factory given the templates, and each program is made by calling it:
 *
 *     function _renderProgramOf(_template) { return { mount(_values, _owner) { … } }; }
 *     const _renderProgram = _renderProgramOf(_template3);
 *     const _renderProgram2 = _renderProgramOf(_template7);
 *
 * A program does the same work either way, so updates and mounts cost the same; its methods are
 * one function each, which the engine compiles once. The calls read the templates, so programs go
 * after them (`core/emit/dom.ts`).
 */
import { b, walk, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { SPAN_KEYS } from '../syntax';
import type { Names } from './names';
import { statement } from './quote';

/** A program declaration: `const _renderProgram = { mount(…) { … } };`. */
interface Program {
  readonly declaration: Statement;
  readonly name: string;
  readonly init: Node;
  /** The templates it clones, by name, in the order it first names each. */
  readonly templates: readonly string[];
}

/**
 * The declarations, in order, with each shape that more than one has written once as a factory.
 * A program of a shape no other has stays as it is.
 */
export function shareProgramShapes(declarations: readonly Statement[], names: Names): Statement[] {
  const programs = declarations.map(readProgram);
  const shapes = new Map<string, Program[]>();
  const shapeOf = new Map<Program, string>();
  for (const program of programs) {
    if (program === null) continue;
    const shape = programShape(program);
    shapeOf.set(program, shape);
    shapes.set(shape, [...shapes.get(shape) ?? [], program]);
  }

  const factories = new Map<string, string>();
  const output: Statement[] = [];
  declarations.forEach((declaration, index) => {
    const program = programs[index];
    const shape = program === null || program === undefined ? undefined : shapeOf.get(program);
    const shared = shape === undefined ? undefined : shapes.get(shape)!;
    if (program === null || program === undefined || shared === undefined || shared.length < 2) {
      output.push(declaration);
      return;
    }
    let factory = factories.get(shape!);
    if (factory === undefined) {
      factory = names.fresh('_renderProgramOf');
      factories.set(shape!, factory);
      output.push(factoryDeclaration(factory, program, names));
    }
    output.push(programCall(program, factory));
  });
  return output;
}

function readProgram(declaration: Statement): Program | null {
  if (!is.VariableDeclaration(declaration) || declaration.declarations.length !== 1) return null;
  const [declarator] = declaration.declarations;
  if (!is.Identifier(declarator!.id) || declarator!.init == null || !is.ObjectExpression(declarator!.init)) return null;

  const templates: string[] = [];
  walk(declarator!.init, {
    enter(node) {
      if (!is.CallExpression(node) || !is.MemberExpression(node.callee) || node.callee.computed) return;
      if (!is.Identifier(node.callee.property) || node.callee.property.name !== 'cloneTemplate') return;
      const template = node.arguments[0];
      if (template !== undefined && is.Identifier(template) && !templates.includes(template.name)) templates.push(template.name);
    },
  });
  return { declaration, name: declarator!.id.name, init: declarator!.init, templates };
}

/** Fields that say where a node came from, not what it does. */
const POSITION = SPAN_KEYS;

/**
 * What the program does, as text: its code with each name it declares numbered in the order it
 * first appears, and each template numbered by the order it clones them. Names it reads from the
 * module (`_MD`) stay as they are, so two programs share a shape only when they run the same code.
 */
function programShape(program: Program): string {
  const locals = declaredNames(program.init);
  const numbered = new Map<string, string>();
  const nameOf = (name: string): string => {
    const template = program.templates.indexOf(name);
    if (template >= 0) return `@${template}`;
    if (!locals.has(name)) return name;
    let local = numbered.get(name);
    if (local === undefined) {
      local = `#${numbered.size}`;
      numbered.set(name, local);
    }
    return local;
  };

  const write = (value: unknown, skipName: boolean): string => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
    if (Array.isArray(value)) return `[${value.map((item) => write(item, false)).join(',')}]`;
    const node = value as Record<string, unknown> & { type?: string };
    if (node.type === 'Identifier') return skipName ? `.${String(node.name)}` : nameOf(String(node.name));
    const parts: string[] = [];
    for (const [key, field] of Object.entries(node)) {
      if (POSITION.has(key)) continue;
      // A property's name is not a name in scope: `obj.update`, `{ nodes: … }`.
      const isKey = (key === 'property' && node.type === 'MemberExpression' && node.computed !== true)
        || (key === 'key' && (node.type === 'Property' || node.type === 'MethodDefinition') && node.computed !== true);
      parts.push(`${key}:${write(field, isKey)}`);
    }
    return `{${parts.join(',')}}`;
  };
  return write(program.init, false);
}

/** Every name declared inside the program: parameters, variables and functions. */
function declaredNames(root: Node): Set<string> {
  const names = new Set<string>();
  const addPattern = (pattern: Node | null | undefined): void => {
    if (pattern == null) return;
    if (is.Identifier(pattern)) names.add(pattern.name);
    else if (is.AssignmentPattern(pattern)) addPattern(pattern.left);
    else if (is.RestElement(pattern)) addPattern(pattern.argument);
    else if (is.ArrayPattern(pattern)) pattern.elements.forEach((element) => addPattern(element));
    else if (is.ObjectPattern(pattern)) {
      for (const property of pattern.properties) addPattern(is.RestElement(property) ? property : property.value);
    }
  };
  walk(root, {
    enter(node) {
      if (is.VariableDeclarator(node)) addPattern(node.id);
      else if (is.Function(node)) {
        if (node.id != null) names.add(node.id.name);
        node.params.forEach((parameter) => addPattern(parameter));
      } else if (is.CatchClause(node)) addPattern(node.param);
    },
  });
  return names;
}

/** `function _renderProgramOf(_template) { return { mount… }; }`, from the shape's first program. */
function factoryDeclaration(factory: string, program: Program, names: Names): Statement {
  const parameters = program.templates.map(() => names.fresh('_template'));
  // The first program's own object becomes the factory's: its templates read the parameters.
  walk(program.init, {
    enter(node) {
      if (!is.Identifier(node)) return;
      const index = program.templates.indexOf(node.name);
      if (index >= 0) node.name = parameters[index]!;
    },
  });
  const declaration = statement('function $$factory() { return $$program; }', { factory, program: program.init });
  if (is.FunctionDeclaration(declaration)) {
    declaration.params = parameters.map((name) => b.Identifier({ name }));
  }
  return declaration;
}

/** `const _renderProgram2 = _renderProgramOf(_template7);` */
function programCall(program: Program, factory: string): Statement {
  const declaration = statement('const $$program = $$factory();', { program: program.name, factory });
  if (is.VariableDeclaration(declaration)) {
    const call = declaration.declarations[0]!.init;
    if (call != null && is.CallExpression(call)) {
      call.arguments = program.templates.map((name) => b.Identifier({ name }));
    }
  }
  return declaration;
}
