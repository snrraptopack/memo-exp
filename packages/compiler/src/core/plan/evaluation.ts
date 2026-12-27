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
import type { ResolvedModule } from '../resolve';
import { findAll } from '../syntax';

export interface SiteEvaluation {
  /** The program's bindings that evaluating `node` reads, through every visible function it calls. */
  inputs(node: Node): readonly BindingNode[];
  /** Whether it is seen to write state. */
  writes(node: Node): boolean;
  /**
   * Whether it can do more than give its value: it calls or assigns, or it reads a property where the
   * program has getters or proxies of its own, whose code can write state (`{counter.next}`). Showing
   * a component does too when a prop is another object each time (`givesNewProps`): the component
   * would evaluate again what reads it.
   */
  acts(node: Node): boolean;
}

/** `waits`: the module reads data, so a value it passes on can stand for one that has not come. */
export function planEvaluation(graph: SemanticGraph, queries: InputQueries, entry: ResolvedModule, waits: boolean): SiteEvaluation {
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
            || (is.MemberExpression(inner) && mayBeAccessor(accessors, inner))
            || (is.SpreadElement(inner) && (accessors.any || accessors.names.size > 0));
        },
      });
      return acts;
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
        } else if (is.Identifier(node) && ACCESSOR_MAKERS.has(node.name)) {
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
