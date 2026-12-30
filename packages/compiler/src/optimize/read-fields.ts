/**
 * Which fields a component reads of what its parent hands it.
 *
 * A message in a chat is handed the chat, for its members. Every message sent is an edit below that same chat, and
 * without this pass each bubble there was looked through all the messages to find the edit, and ran again for it.
 * Here the plan notes `{ members: 1 }` for that binding: the runtime follows those fields alone
 * (`runtime/src/mutation.ts`, `Fields`), and an edit to another field is no change to the component.
 *
 * Covered: a prop, and a `const` or `let` that takes it, or a field of it, as it is (`const { chat } = props`). Every use
 * must be one that names the field: `chat.members`, `chat?.members`, `const { members } = chat`, or a test that looks at
 * the value alone (`chat === other`, `!chat`). Handed on, spread, given to a child or read by a computed name, the value
 * counts as a whole.
 *
 * A method may read any field through `this`, so `chat.title()` makes `chat` count as a whole. The component's own props
 * object is the exception: `props.onReply(message)` reads `onReply`. A function a parent hands over has no use for the
 * object it is handed in.
 *
 * What runs in an event handler alone is left out (`handler-reads.ts`): it reads the props there are by then.
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, isNamed, type Module } from '../core/syntax';
import type { BindingNode } from '../core/graph';
import type { ComponentPlan } from '../core/plan';
import type { ReadFields } from '../core/plan/model';
import { unwrap } from '../core/plan/jsx';
import { handlerReadsOf } from './handler-reads';
import type { Optimization } from '.';

/** What is read of a value: these fields, or 1 for all there is. No fields at all: only the value itself is looked at. */
type Uses = ReadFields | 1;

function join(one: Uses, other: Uses): Uses {
  if (one === 1 || other === 1) return 1;
  const joined: Record<string, Uses> = { ...one };
  for (const [name, uses] of Object.entries(other)) {
    joined[name] = Object.hasOwn(joined, name) ? join(joined[name]!, uses) : uses;
  }
  return joined;
}

/** The node around `node`, past what changes nothing of its value: parentheses, `!`, `as`, an optional chain. */
function around(module: Module, node: Node): { readonly inner: Node; readonly parent: Node | null } {
  let inner = node;
  let parent = module.parentOf(inner);
  while (parent !== null && (is.ParenthesizedExpression(parent) || is.TSNonNullExpression(parent) || is.TSAsExpression(parent)
    || is.TSSatisfiesExpression(parent) || is.ChainExpression(parent))) {
    inner = parent;
    parent = module.parentOf(inner);
  }
  return { inner, parent };
}

function onlyLookedAt(inner: Node, parent: Node): boolean {
  if (is.BinaryExpression(parent)) return parent.operator === '===' || parent.operator === '!==';
  if (is.UnaryExpression(parent)) return parent.operator === '!' || parent.operator === 'typeof';
  if (is.IfStatement(parent) || is.ConditionalExpression(parent)) return parent.test === inner;
  // `chat && …` is the chat itself only where that is nothing.
  return is.LogicalExpression(parent) && parent.operator === '&&' && parent.left === inner;
}

class Reader {
  private readonly known = new Map<Binding, Uses>();

  /** `own`: the component's props object, where its parameter is a name. */
  constructor(
    private readonly module: Module,
    private readonly declared: ReadonlyMap<Node, Binding>,
    private readonly inHandlers: ReadonlySet<Node>,
    private readonly own: Binding | null,
  ) {}

  usesOf(binding: Binding): Uses {
    const known = this.known.get(binding);
    if (known !== undefined) return known;
    // One that is read to make itself counts as a whole.
    this.known.set(binding, 1);

    let uses: Uses = {};
    for (const reference of binding.references) {
      if (reference.inTypePosition || binding.declarations.includes(reference.node as never) || this.inHandlers.has(reference.node)) continue;
      uses = join(uses, reference.isWrite ? this.writtenUse(reference.node) : this.use(reference.node, binding === this.own));
      if (uses === 1) break;
    }
    this.known.set(binding, uses);
    return uses;
  }

  /** `chat = other` reads nothing of the chat; `count += 1` and the like do. */
  private writtenUse(node: Node): Uses {
    const { inner, parent } = around(this.module, node);
    return is.AssignmentExpression(parent) && parent.operator === '=' && parent.left === inner ? {} : 1;
  }

  private use(node: Node, isOwn: boolean): Uses {
    const { inner, parent } = around(this.module, node);
    if (parent === null) return 1;
    if (onlyLookedAt(inner, parent)) return {};
    if (is.VariableDeclarator(parent) && parent.init === inner) return this.taken(parent.id);
    if (!is.MemberExpression(parent) || parent.object !== inner || parent.computed || !is.Identifier(parent.property)) return 1;

    const name = parent.property.name;
    // In a literal, that one sets the prototype.
    if (name === '__proto__') return 1;
    const outer = around(this.module, parent);
    if (is.CallExpression(outer.parent) && outer.parent.callee === outer.inner) return isOwn ? { [name]: 1 } : 1;
    if (is.TaggedTemplateExpression(outer.parent)) return 1;
    if (is.AssignmentExpression(outer.parent) && outer.parent.operator === '=' && outer.parent.left === outer.inner) return {};
    return { [name]: this.whatIsRead(this.use(parent, false)) };
  }

  /** What a declaration reads of the value it takes. */
  private taken(target: Node): Uses {
    if (is.Identifier(target)) {
      const binding = this.declared.get(target);
      return binding === undefined ? 1 : this.usesOf(binding);
    }
    if (!is.ObjectPattern(target)) return 1;

    let uses: Uses = {};
    for (const property of target.properties) {
      if (is.RestElement(property) || property.computed || !is.Identifier(property.key) || property.key.name === '__proto__') return 1;
      uses = join(uses, { [property.key.name]: this.whatIsRead(this.taken(property.value)) });
    }
    return uses;
  }

  /** A field that is only looked at is most often no object: 1 is as short as it gets. */
  private whatIsRead(uses: Uses): Uses {
    return uses !== 1 && Object.keys(uses).length === 0 ? 1 : uses;
  }
}

/** Whether `binding` takes a prop, or a field of one, as it is. */
function takesProp(binding: Binding, module: Module, props: ReadonlySet<Binding>): boolean {
  let node: Node | null = binding.declarations[0] ?? null;
  while (node !== null && !is.VariableDeclarator(node)) {
    if (is.Function(node) || is.AssignmentPattern(node)) return false;
    node = module.parentOf(node);
  }
  if (node === null || node.init === null) return false;

  let from: Node = unwrap(node.init as never);
  while (is.MemberExpression(from) && !from.computed) from = unwrap(from.object as never);
  const source = is.Identifier(from) ? module.referenceOf(from)?.binding ?? null : null;
  return source !== null && source !== binding && (props.has(source) || takesProp(source, module, props));
}

function readFieldsOf(
  component: ComponentPlan, module: Module, declared: ReadonlyMap<Node, Binding>, inHandlers: ReadonlySet<Node>,
): ReadonlyMap<BindingNode, ReadFields> {
  const found = new Map<BindingNode, ReadFields>();
  // `arguments[0]` is the props object by another name.
  if (findAll(component.fn, 'Identifier').some((node) => isNamed(node, 'arguments'))) return found;

  const props = component.state.filter((node) => node.kind === 'Prop');
  const [first] = component.fn.params;
  const own = is.Identifier(first) ? declared.get(first) ?? null : null;
  const reader = new Reader(module, declared, inHandlers, own);
  const bindings = new Set(props.map((node) => node.binding));
  const roots = component.mutationRoots.filter((node) => takesProp(node.binding, module, bindings));
  for (const node of new Set([...props, ...roots])) {
    const uses = reader.usesOf(node.binding);
    // With no field there is no object that would have to be followed, and little to save.
    if (uses !== 1 && Object.keys(uses).length > 0) found.set(node, uses);
  }
  return found;
}

export const readFields: Optimization = {
  name: 'read-fields',
  match(general) {
    const { module } = general.module;
    const dynamicScope = findAll(module.program, 'WithStatement').length > 0
      || findAll(module.program, 'CallExpression').some((call) => isNamed(unwrap(call.callee), 'eval'));
    if (dynamicScope) return null;

    const declared = new Map(module.bindings.flatMap((binding) => binding.declarations.map((node) => [node, binding] as const)));
    const inHandlers = handlerReadsOf(general);
    let changed = false;
    const components = new Map(general.components);
    for (const [fn, component] of general.components) {
      const fields = readFieldsOf(component, module, declared, inHandlers);
      if (fields.size > 0) {
        components.set(fn, { ...component, readFields: fields });
        changed = true;
      }
    }
    return changed ? { ...general, components } : null;
  },
};
