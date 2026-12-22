import { parse, walk, type NodeOfType } from 'yuku';

export interface TagRange {
  readonly start: number;
  readonly end: number;
}

export interface BuiltInTag<Name extends string> {
  readonly name: Name;
  readonly opening: TagRange;
  readonly closing?: TagRange;
  readonly attributes: readonly (TagRange & { readonly name: string })[];
  /** Whether it has a `{...props}`, which may bring any attribute. */
  readonly spreads: boolean;
}

function tagRange(node: TagRange): TagRange {
  return { start: node.start, end: node.end };
}

/**
 * Read JSX's existing lexical bindings after normalization. Only a bare tag
 * with no binding can be a built-in. Expressions like `new Text()` never
 * enter this lookup.
 */
export function resolveBuiltIns<Name extends string>(
  source: string,
  names: readonly Name[],
): { readonly tags: BuiltInTag<Name>[]; readonly usedNames: Set<string> } {
  const module = parse(source, { lang: 'tsx', sourceType: 'module', analyze: true });
  const tags: BuiltInTag<Name>[] = [];
  const usedNames = new Set<string>();
  const candidates = new Map<string, Name>();

  for (const name of names) {
    candidates.set(name, name);
  }

  function visitElement(node: NodeOfType<'JSXElement'>): void {
    const { name: opening } = node.openingElement;
    if (opening.type !== 'JSXIdentifier') {
      return;
    }

    const name = candidates.get(opening.name);
    if (name === undefined || module.referenceOf(opening)?.binding !== null) {
      return;
    }

    const closing = node.closingElement?.name;
    const attributes: (TagRange & { name: string })[] = [];
    for (const attribute of node.openingElement.attributes) {
      if (attribute.type === 'JSXAttribute' && attribute.name.type === 'JSXIdentifier') {
        attributes.push({ ...tagRange(attribute.name), name: attribute.name.name });
      }
    }

    tags.push({
      name,
      opening: tagRange(opening),
      ...(closing === undefined ? {} : { closing: tagRange(closing) }),
      attributes,
      spreads: node.openingElement.attributes.some(({ type }) => type === 'JSXSpreadAttribute'),
    });
  }

  walk(module.program, {
    Identifier(node) {
      usedNames.add(node.name);
    },
    JSXIdentifier(node) {
      usedNames.add(node.name);
    },
    JSXElement: visitElement,
  });

  return { tags, usedNames };
}
