import type { Nodes, Root, RootContent } from 'mdast';
import { markdown, REGION_CHARACTER } from './markdown';
import type { Region, Section } from './scan';

function shadowFor(source: string, section: Section) {
  const shadow: string[] = [];
  const placeholders = new Map<number, { length: number; block: boolean }>();
  let cursor = section.start;

  for (const region of section.regions) {
    shadow.push(source.slice(cursor, region.start));
    if (region.kind === 'module') {
      shadow.push(source.slice(region.start, region.end).replace(/[^\r\n]/g, ' '));
    } else {
      const length = region.end - region.start;
      shadow.push(REGION_CHARACTER.repeat(length));
      placeholders.set(region.start - section.start, { length, block: region.block && !section.inline });
    }
    cursor = region.end;
  }
  shadow.push(source.slice(cursor, section.end));
  return { text: shadow.join(''), placeholders };
}

function visit(node: Nodes, callback: (node: Nodes) => void): void {
  callback(node);
  if ('children' in node && node.children) {
    for (const child of node.children) {
      visit(child, callback);
    }
  }
}

export function documentTree(source: string, body: Section) {
  const sections = new Map<Section, { text: string; placeholders: ReturnType<typeof shadowFor>['placeholders']; tree: Root }>();
  const regions = new Map<number, Region>();
  const identifiers = new Set<string>();

  function collect(section: Section) {
    const { text, placeholders } = shadowFor(source, section);
    const tree = markdown(text, placeholders, section.inline);
    sections.set(section, { text, placeholders, tree });

    visit(tree, (node) => {
      if (node.type !== 'definition' && node.type !== 'footnoteDefinition') {
        return;
      }
      const offset = node.position!.start.offset!;
      const label = /^\[(?:\\.|[^\]\\\r\n])+\]:/.exec(text.slice(offset))?.[0];
      if (label !== undefined) {
        identifiers.add(label);
      }
    });

    for (const region of section.regions) {
      regions.set(region.start, region);
      if (region.kind === 'element' && region.body) {
        collect(region.body);
      }
    }
  }

  collect(body);
  // The Markdown tokenizer needs to know which labels exist before it will recognize shortcuts
  // such as [docs]. These seeds supply names only. The final tree retains the real definitions.
  const seeds = identifiers.size === 0 ? '' : [...identifiers].map((label) => `${label} /\n\n`).join('');

  function expand(section: Section): RootContent[] {
    const { text, placeholders, tree } = sections.get(section)!;
    let parsed = tree;
    if (seeds !== '') {
      const shifted = new Map([...placeholders].map(([offset, region]) => [offset + seeds.length, region]));
      parsed = markdown(seeds + text, shifted, section.inline);
    }
    const authored = parsed.children.filter((node) => node.position!.start.offset! >= seeds.length);

    for (const child of authored) {
      const nested: Extract<Nodes, { type: 'auwlaDocumentRegion' }>[] = [];
      visit(child, (node) => {
        if (!node.position) {
          return;
        }

        const start = node.position.start;
        const end = node.position.end;
        node.position = {
          start: { ...start, offset: section.start + start.offset! - seeds.length },
          end: { ...end, offset: section.start + end.offset! - seeds.length },
        };
        if (node.type === 'auwlaDocumentRegion') {
          nested.push(node);
        }
      });
      // Expand after rebasing so children from a nested section are only shifted once.
      for (const node of nested) {
        const region = regions.get(node.position!.start.offset!);
        if (region?.kind === 'element' && region.body) {
          node.children = expand(region.body);
        }
      }
    }

    return section.inline ? authored.flatMap((node) => node.type === 'paragraph' ? node.children : [node]) : authored;
  }

  const tree: Root = { type: 'root', children: expand(body) };
  return { tree, regions };
}
