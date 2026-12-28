/**
 * What evaluating an expression again would do, for a program that evaluates a component's sites
 * together (`core/emit/text.ts`). The ordinary programs evaluate a site only when its inputs changed,
 * so they never ask.
 */
import { walk, type Node } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode, SemanticGraph } from '../graph';
import type { InputQueries } from '../graph/inputs';
import { isComponentCall } from '../../features/components/plan';
import type { Module, ResolvedModule } from '../resolve';
import { findAll } from '../syntax';
import { mayRunForeign } from './foreign-reads';

export interface SiteEvaluation {
  /** The program's bindings that evaluating `node` reads, through every visible function it calls. */
  inputs(node: Node): readonly BindingNode[];
  /** Whether it is seen to write state. */
  writes(node: Node): boolean;
  /**
   * Whether it can do more than give its value: it calls or assigns, or it reads a property whose
   * code can write state: where the program has getters or proxies of its own (`{counter.next}`), or
   * the object may be one code outside it made (`foreign-reads.ts`). Showing a component does too
   * when a prop is another object each time (`givesNewProps`): the component would evaluate again
   * what reads it.
   */
  acts(node: Node): boolean;
  /** Whether `const { next, ...rest } = object` can. */
  takesApart(pattern: Node, object: Node): boolean;
}

/** `waits`: the module reads data, so a value it passes on can stand for one that has not come. */
export function planEvaluation(graph: SemanticGraph, queries: InputQueries, entry: ResolvedModule, waits: boolean): SiteEvaluation {
  const foreign = (object: Node) => mayRunForeign(graph, entry.module, object);
  const unpacks = (object: Node) => {
    const { any, names } = accessorsOf(graph);
    return any || names.size > 0 || foreign(object);
  };
  return {
    inputs(node) {
      const inputs = new Set<BindingNode>();
      for (const read of queries.inputsOf(entry.module, node).reads) {
        const binding = read.binding ?? read.reference.binding;
        const known = binding === null || binding === undefined ? undefined : graph.bindings.get(binding);
        if (known !== undefined) inputs.add(known);
      }
      return [...inputs];
    },
    writes: (node) => queries.inputsOf(entry.module, node).writes.length > 0,
    acts(node) {
      const accessors = accessorsOf(graph);
      let acts = false;
      walk(node, {
        enter(inner, path) {
          if (is.Function(inner)) {
            path.skip();
            return;
          }
          acts ||= is.CallExpression(inner) || is.NewExpression(inner) || is.TaggedTemplateExpression(inner)
            || is.AssignmentExpression(inner) || is.UpdateExpression(inner)
            || (is.JSXElement(inner) && isComponentCall(inner) && (waits || givesNewProps(inner)))
            || (is.MemberExpression(inner) && (mayBeAccessor(accessors, inner) || foreign(inner.object)))
            || (is.SpreadElement(inner) && unpacks(inner.argument))
            // Making text or a number of an object runs its `toString` or `valueOf`.
            || (is.TemplateLiteral(inner) && inner.expressions.some(foreign))
            || (is.BinaryExpression(inner) && !['===', '!==', 'instanceof'].includes(inner.operator)
              && (foreign(inner.left as Node) || foreign(inner.right)));
        },
      });
      return acts;
    },
    takesApart(pattern, object) {
      if (is.Identifier(pattern)) return false;
      const { any, names } = accessorsOf(graph);
      return any || foreign(object) || (names.size > 0 && (findAll(pattern, 'RestElement').length > 0
        || findAll(pattern, 'Property').some(({ key, computed }) => names.has(propertyName(key, computed) ?? '') || propertyName(key, computed) === null)));
    },
  };
}

/** What makes an object each time it is evaluated. A call does as well, which `acts` itself finds. */
export const NEW_OBJECTS = ['ObjectExpression', 'ArrayExpression', 'FunctionExpression', 'ArrowFunctionExpression', 'ClassExpression', 'JSXElement', 'JSXFragment'] as const;

function givesNewProps(call: Extract<Node, { type: 'JSXElement' }>): boolean {
  return call.openingElement.attributes.some((attribute) => is.JSXSpreadAttribute(attribute)
    || (attribute.value !== null && findAll(attribute.value, NEW_OBJECTS).length > 0))
    || call.children.some((child) => findAll(child, NEW_OBJECTS).length > 0)
    // Several children are given as one array.
    || call.children.filter((child) => !is.JSXText(child)).length > 1;
}

/** The properties of the program that run code when read: their names, or `any` when those are not known. */
interface Accessors {
  readonly any: boolean;
  readonly names: ReadonlySet<string>;
}

/** What gives an object accessors without the syntax for them. */
const ACCESSOR_MAKERS = new Set(['Proxy', 'defineProperty', 'defineProperties', '__defineGetter__']);
const known = new WeakMap<SemanticGraph, Accessors>();

/**
 * Whether `node` is `Object.create` given descriptors, or taken to be called elsewhere: `Object` and
 * its `create` only say something together, since much else has a `create` of its own.
 */
function createsWithDescriptors(module: Module, node: Node): boolean {
  if (!is.Identifier(node) || node.name !== 'Object' || module.referenceOf(node)?.binding != null) return false;
  const member = module.parentOf(node);
  if (!is.MemberExpression(member) || member.object !== node) {
    // `const O = Object`, `const { create } = Object`; not `Object(value)` nor `value instanceof Object`.
    return !(is.CallExpression(member) && member.callee === node) && !is.BinaryExpression(member) && module.referenceOf(node)?.inTypePosition !== true;
  }
  const name = propertyName(member.property, member.computed);
  if (name !== 'create') return name === null;
  const call = module.parentOf(member);
  return !is.CallExpression(call) || call.callee !== member || call.arguments.length > 1 || call.arguments.some(is.SpreadElement);
}

function accessorsOf(graph: SemanticGraph): Accessors {
  let accessors = known.get(graph);
  if (accessors !== undefined) return accessors;
  const names = new Set<string>();
  let any = false;
  for (const { module } of graph.resolved.modules) {
    walk(module.program, {
      enter(node) {
        if ((is.Property(node) || is.MethodDefinition(node)) && node.kind === 'get') {
          const name = propertyName(node.key, node.computed);
          if (name === null) any = true;
          else names.add(name);
        } else if (is.Identifier(node) && (ACCESSOR_MAKERS.has(node.name) || createsWithDescriptors(module, node))) {
          any = true;
        }
      },
    });
  }
  known.set(graph, accessors = { any, names });
  return accessors;
}

function mayBeAccessor({ any, names }: Accessors, member: Extract<Node, { type: 'MemberExpression' }>): boolean {
  if (any || names.size === 0) return any;
  const name = propertyName(member.property, member.computed);
  return name === null || names.has(name);
}

/** A property's name where it is written out, or null when it is worked out. */
function propertyName(key: Node, computed: boolean): string | null {
  if (!computed && is.Identifier(key)) return key.name;
  if (is.PrivateIdentifier(key)) return `#${key.name}`;
  return is.Literal(key) ? String(key.value) : null;
}
