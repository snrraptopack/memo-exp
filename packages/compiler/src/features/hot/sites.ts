/** Source snippets for the inspector's DOM binding and listener notes. */
import { b, type Expression, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { attributeName, eventName, jsxAttributeName, PROPERTIES, RESERVED_ATTRIBUTES, unwrap } from '../../core/plan/jsx';
import { stringLiteral } from '../../core/emit/quote';

export function siteCode(node: Node, source: string): string | null {
  const { start, end } = node;
  if (typeof start !== 'number' || typeof end !== 'number' || end > source.length || end <= start) {
    return null;
  }

  const code = source.slice(start, end).replace(/\s+/g, ' ').trim();
  return code.length > 120 ? `${code.slice(0, 119)}…` : code;
}

/** Host values carry notes with their props until the runtime has a DOM node. */
export function hostNotes(element: Extract<Node, { type: 'JSXElement' }>, source: string): Expression | null {
  const attributes = new Map<string, Expression>();
  const children: Expression[] = [];

  for (const attribute of element.openingElement.attributes) {
    if (is.JSXSpreadAttribute(attribute)) {
      // The spread can overwrite any earlier value. Its keys are only known at runtime.
      attributes.clear();
      continue;
    }

    const name = jsxAttributeName(attribute);
    if (RESERVED_ATTRIBUTES.has(name) || name === 'key' || name === 'ref' || name === 'leave' || name === 'children') {
      continue;
    }

    const event = /^on[A-Z]/.test(name) ? eventName(name) : null;
    const value = attribute.value;
    const node = is.JSXExpressionContainer(value) ? value.expression : value;
    const kind = event !== null ? 'event' : PROPERTIES.has(name) ? 'property' : 'attribute';
    const label = event ?? attributeName(name);
    const key = `${kind}:${label}`;
    const note = node === null ? null : dynamicNote(node, source, kind, label);

    if (note === null) {
      attributes.delete(key);
    } else {
      attributes.set(key, note);
    }
  }

  for (const child of element.children) {
    if (!is.JSXExpressionContainer(child)) {
      continue;
    }

    const note = dynamicNote(child.expression, source, 'text', '');
    if (note !== null) {
      children.push(note);
    }
  }

  const notes = [...attributes.values(), ...children];
  return notes.length === 0 ? null : b.ArrayExpression({ elements: notes });
}

function dynamicNote(node: Node, source: string, kind: string, name: string): Expression | null {
  const value = unwrap(node);
  if (is.Literal(value) || is.JSXEmptyExpression(value) || is.JSXElement(value) || is.JSXFragment(value)
    || (is.TemplateLiteral(value) && value.expressions.length === 0)) {
    return null;
  }

  const code = siteCode(node, source);
  return code === null ? null : b.ArrayExpression({ elements: [kind, name, code].map(stringLiteral) });
}
