/** Build props in authored order, leaving nested JSX to the shared copy pass. */
import { b, type Expression, type Node } from 'yuku';
import { is } from 'yuku/utils';
import type { BoundedCallShape } from '../../core/plan/model';
import { cleanJsxText, intrinsicTag, unwrap } from '../../core/plan/jsx';
import { expression, stringLiteral } from '../../core/emit/quote';
import { copy } from '../../core/emit/copy';
import { hostNotes, type SiteNotes } from '../../core/emit/site-notes';
import type { ComponentCall } from './plan';

/** An object literal supplies the name of an anonymous function or class.
 * Even a static class initializer can observe that name during evaluation. */
export function needsPropertyName(value: Node): boolean {
  const input = unwrap(value);
  return is.ArrowFunctionExpression(input)
    || ((is.FunctionExpression(input) || is.ClassExpression(input)) && input.id === null);
}

export function emitComponentCall(
  call: ComponentCall,
  runtime: string,
  compiled = false,
  presentation?: Expression,
  data?: string,
  /** The tag names a component this compilation compiled, not an unknown value. */
  known = false,
  siteNotes?: SiteNotes,
  shape?: BoundedCallShape,
  /** In a server program, whose components have a text program as well (`core/emit/text.ts`). */
  server = false,
): Expression {
  const intrinsic = intrinsicTag(call);
  let tag = intrinsic === null ? tagExpression(call.openingElement.name) : stringLiteral(intrinsic);
  if (intrinsic === 'form') {
    // Its props can hold a server function as the action.
    tag = expression('$$runtime.formTag()', { runtime });
  }
  if (compiled) {
    tag = expression('$$runtime.defineComponent($$tag)', { runtime, tag });
    if (server) tag = expression('$$runtime.defineText($$tag)', { runtime, tag });
  }
  const properties: Extract<Expression, { type: 'ObjectExpression' }>['properties'] = [];
  for (const attribute of call.openingElement.attributes) {
    if (is.JSXSpreadAttribute(attribute)) {
      properties.push(b.SpreadElement({ argument: attribute.argument }));
      continue;
    }
    const name = is.JSXNamespacedName(attribute.name)
      ? `${attribute.name.namespace.name}:${attribute.name.name.name}`
      : attribute.name.name;
    properties.push(b.Property({
      key: stringLiteral(name),
      value: attributeValue(attribute.value),
      kind: 'init',
      method: false,
      shorthand: false,
      computed: false,
    }) as Extract<Expression, { type: 'ObjectExpression' }>['properties'][number]);
  }

  const children: Expression[] = [];
  for (const child of call.children) {
    if (is.JSXText(child)) {
      const text = cleanJsxText(child.value);
      if (text !== '') {
        children.push(stringLiteral(text));
      }
    } else if (is.JSXExpressionContainer(child)) {
      if (!is.JSXEmptyExpression(child.expression)) {
        children.push(child.expression);
      }
    } else if (is.JSXSpreadChild(child)) {
      children.push(b.SpreadElement({ argument: child.expression }) as unknown as Expression);
    } else {
      children.push(child as Expression);
    }
  }
  if (children.length > 0) {
    const single = children[0]!;
    const value = children.length === 1 && !is.SpreadElement(single)
      ? single
      : b.ArrayExpression({ elements: children });
    properties.push(b.Property({
      key: stringLiteral('children'), value, kind: 'init', method: false, shorthand: false, computed: false,
    }) as Extract<Expression, { type: 'ObjectExpression' }>['properties'][number]);
  }

  if (intrinsic !== null && siteNotes !== undefined) {
    const notes = hostNotes(call, siteNotes);
    if (notes !== null) {
      properties.push(b.Property({
        key: expression('$$runtime.hostSiteNotes', { runtime }),
        value: notes,
        kind: 'init',
        method: false,
        shorthand: false,
        computed: true,
      }) as Extract<Expression, { type: 'ObjectExpression' }>['properties'][number]);
    }
  }

  if (known && data === undefined && presentation === undefined && (shape === 'keyed' || shape === 'fields')) {
    // The first attribute is the only key, with no spreads or other controls.
    // Build the exact forwarded object once, in source order.
    const key = properties[0]!;
    if (is.Property(key) && !needsPropertyName(key.value)) {
      const field = properties[1];
      if (shape === 'fields' && properties.length === 2 && field && is.Property(field)
        && !needsPropertyName(field.value)) {
        // The receiver sees only destructured bindings. Keep evaluating
        // the tag, key and field on every pass, in their original order.
        return expression('$$runtime.createKeyedField($$tag, $$key, $$name, $$value)', {
          runtime, tag, key: key.value, name: field.key, value: field.value,
        });
      }
      return expression('$$runtime.createKeyedComponent($$tag, $$key, $$props, $$fields)', {
        runtime, tag, key: key.value, props: b.ObjectExpression({ properties: properties.slice(1) }),
        fields: expression(shape === 'fields' ? 'true' : 'false'),
      });
    }
  }
  // The runtime extracts key after evaluating the object. This preserves key
  // expressions and spread getters in their native left-to-right order.
  const factory = known ? 'createCompiledValue' : 'createComponentValue';
  if (data === undefined && presentation === undefined) {
    return expression(
      known && shape !== undefined
        ? '$$runtime.createCompiledValue($$tag, $$props, void 0, void 0, true)'
        : `$$runtime.${factory}($$tag, $$props)`,
      { runtime, tag, props: b.ObjectExpression({ properties }) },
    );
  }
  return expression(data === undefined
    ? known && shape !== undefined
      ? '$$runtime.createCompiledValue($$tag, $$props, void 0, $$presentation, true)'
      : `$$runtime.${factory}($$tag, $$props, void 0, $$presentation)`
    : known
      ? shape !== undefined
        ? '$$data.createSourceCompiledValue($$tag, $$props, void 0, $$presentation, true)'
        : '$$data.createSourceCompiledValue($$tag, $$props, void 0, $$presentation)'
      : '$$data.createSourceComponentValue($$tag, $$props, void 0, $$presentation)', {
    data: data ?? runtime,
    runtime, tag, props: b.ObjectExpression({ properties }),
    presentation: presentation ?? expression('void 0'),
  });
}

/** A JSX attribute's value as the props object holds it: `true` when it has none. */
export function attributeValue(value: Node | null): Expression {
  if (value === null) {
    return expression('true');
  }
  if (is.JSXExpressionContainer(value)) {
    return value.expression as Expression;
  }
  return value as Expression;
}

function tagExpression(tag: Node): Expression {
  if (is.JSXIdentifier(tag)) {
    // Copy retains authored identity for shared/local read replacements. A
    // fresh object spread would keep positions but lose that binding identity.
    const name = copy(tag) as unknown as Extract<Expression, { type: 'Identifier' }>;
    name.type = 'Identifier';
    return name;
  }
  if (is.JSXMemberExpression(tag)) {
    return b.MemberExpression({
      object: tagExpression(tag.object),
      property: b.Identifier({ name: tag.property.name }),
      computed: false,
      optional: false,
    });
  }
  throw new Error('auwla: invalid JSX tag syntax');
}
