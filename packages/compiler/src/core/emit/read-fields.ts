/** The fields a component reads of a prop (`ComponentPlan.readFields`), as the runtime is given them. */
import { b, type Binding, type Expression, type Node } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode } from '../graph';
import type { ComponentPlan } from '../plan';
import type { ModulePlan, ReadFields } from '../plan/model';
import type { Names } from './names';
import { numberLiteral, statement, stringLiteral } from './quote';

/**
 * The name of the constant with these fields, or null where the whole value counts. A server's page is written once, and
 * is told of no edit.
 */
export function readFieldsName(plan: ComponentPlan, binding: BindingNode, names: Names): string | null {
  const fields = plan.readFields?.get(binding);
  return fields === undefined ? null : constantOf(fields, names);
}

export interface FieldsRead {
  /** The name of the constant. */
  readonly fields: string;
  /** Whether the value is the component's object of props, which its parent makes anew each time. */
  readonly ofProps: boolean;
}

/** The same for an expression that reads such a value: `chat`, or `props.chat`. */
export function fieldsReadAt(plan: ModulePlan, names: Names): (node: Node) => FieldsRead | null {
  const known = new Map<Binding, ReadFields>();
  const own = new Set<Binding>();
  for (const component of plan.components.values()) {
    for (const [{ binding }, fields] of component.readFields ?? []) {
      known.set(binding, fields);
      if (binding.declarations.includes(component.fn.params[0] as never)) own.add(binding);
    }
  }
  if (known.size === 0) return () => null;

  const { module } = plan.module;
  const fieldsOf = (node: Node): ReadFields | 1 | undefined => {
    if (is.Identifier(node)) {
      const binding = module.referenceOf(node)?.binding;
      return binding == null ? undefined : known.get(binding);
    }
    if (!is.MemberExpression(node) || node.computed || !is.Identifier(node.property)) return undefined;
    const around = fieldsOf(node.object);
    return around === undefined || around === 1 ? undefined : around[node.property.name];
  };
  return (node) => {
    const fields = fieldsOf(node);
    const name = fields === undefined || fields === 1 ? null : constantOf(fields, names);
    return name === null ? null : { fields: name, ofProps: is.Identifier(node) && own.has(module.referenceOf(node)?.binding as Binding) };
  };
}

function constantOf(fields: ReadFields, names: Names): string | null {
  if (names.server) return null;

  const text = JSON.stringify(fields);
  let name = names.fieldSets.get(text);
  if (name === undefined) {
    name = names.fresh('_fields');
    names.fieldSets.set(text, name);
    names.hoisted.push(statement('const $$name = $$fields;', { name, fields: fieldsObject(fields) }));
  }
  return name;
}

function fieldsObject(fields: ReadFields): Expression {
  return b.ObjectExpression({
    properties: Object.entries(fields).map(([name, inside]) => b.Property({
      key: stringLiteral(name),
      value: inside === 1 ? numberLiteral(1) : fieldsObject(inside),
      kind: 'init',
      method: false,
      shorthand: false,
      computed: false,
    }) as Extract<Expression, { type: 'ObjectExpression' }>['properties'][number]),
  });
}
