/**
 * Where a name gets its value: each place in the code that gives it one, with the part of that value which the name is
 * (`places.ts`). `const { user, ...others } = props` is an origin of `user` and one of `others`.
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../../core/syntax';
import type { FunctionNode } from '../../core/resolve/functions';
import { takenBy, type Taken } from './places';
import { contains } from './reach-helpers';

export type Origin = ValueOrigin | ParameterOrigin | CaughtOrigin;

interface Given {
  readonly module: Module;
  /** What the name gets of the value given. */
  readonly taken: Taken;
}

export interface ValueOrigin extends Given {
  /** `const user = value`, `user = value`, and `for (const user of value)`, where the name is each element in turn. */
  readonly kind: 'declared' | 'written' | 'each';
  readonly value: Node;
}

export interface ParameterOrigin extends Given {
  readonly kind: 'parameter';
  readonly fn: FunctionNode;
  readonly index: number;
}

/** `catch (error)`. */
export interface CaughtOrigin extends Given {
  readonly kind: 'caught';
}

/** The assignments that give a name another value. The others make a number or a string. */
export const ASSIGNS: ReadonlySet<string> = new Set(['=', '||=', '&&=', '??=']);

/** All of them. None for the name of a function, of a class or of an import, or for one that is only ever counted (`x++`). */
export function originsOf(binding: Binding): readonly Origin[] {
  const declared = binding.declarations.map((name) => declaredFrom(binding.file, name));
  const written = binding.references.map((reference) => reference.isWrite ? writtenFrom(reference.file, reference.node) : null);

  return [...declared, ...written].filter((origin) => origin !== null);
}

function declaredFrom(module: Module, name: Node): Origin | null {
  for (const ancestor of module.ancestors(name)) {
    if (is.VariableDeclarator(ancestor)) {
      const taken = takenBy(ancestor.id, name);
      if (ancestor.init !== null) return { kind: 'declared', module, taken, value: ancestor.init };

      const declaration = module.parentOf(ancestor);
      const loop = declaration === null ? null : module.parentOf(declaration);
      return is.ForOfStatement(loop) ? { kind: 'each', module, taken, value: loop.right } : null;
    }

    if (is.CatchClause(ancestor)) {
      return ancestor.param === null ? null : { kind: 'caught', module, taken: takenBy(ancestor.param, name) };
    }

    if (is.Function(ancestor)) {
      const index = ancestor.params.findIndex((param) => contains(param, name));
      const parameter = ancestor.params[index];
      if (parameter === undefined) return null;

      const taken = takenBy(is.RestElement(parameter) ? parameter.argument : parameter, name);
      return { kind: 'parameter', module, taken, fn: ancestor as FunctionNode, index };
    }

    if (is.Class(ancestor) || is.Program(ancestor)) return null;
  }

  return null;
}

function writtenFrom(module: Module, target: Node): Origin | null {
  for (const ancestor of module.ancestors(target)) {
    if (is.AssignmentExpression(ancestor)) {
      return ASSIGNS.has(ancestor.operator)
        ? { kind: 'written', module, taken: takenBy(ancestor.left, target), value: ancestor.right }
        : null;
    }

    if (is.ForOfStatement(ancestor)) {
      return { kind: 'each', module, taken: takenBy(ancestor.left, target), value: ancestor.right };
    }

    // `for (key in object)` gives texts.
    if (is.ForInStatement(ancestor) || is.UpdateExpression(ancestor) || is.Function(ancestor) || is.Program(ancestor)) return null;
  }

  return null;
}
