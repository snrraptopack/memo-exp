import { copied, generated, type Piece } from '@auwla/jsx-plus/document-syntax';
import type { Element, Nodes as HtmlNode, Text } from 'hast';
import { toHast } from 'mdast-util-to-hast';
import { sanitizeUri } from 'micromark-util-sanitize-uri';
import { find, html } from 'property-information';
import { documentTree } from './tree';
import type { Region, Section } from './scan';

export interface DocumentHeading {
  readonly depth: number;
  readonly id: string;
  readonly text: string;
}

const voidElements = new Set(['br', 'hr', 'img', 'input']);
const linkProtocol = /^(?:https?|ircs?|mailto|news|xmpp)$/i;
const imageProtocol = /^https?$/i;
const textEntities: Readonly<Record<string, string>> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '{': '&#123;', '}': '&#125;',
};

function escapedText(text: string): string {
  return text.replace(/[&<>{}]/g, (character) => textEntities[character]!);
}

function staticText(node: HtmlNode): string {
  if (node.type === 'text') {
    return node.value;
  }

  if ('children' in node) {
    return node.children.map(staticText).join('');
  }

  return '';
}

function attributes(node: Element): string {
  const pieces: string[] = [];

  for (const [property, value] of Object.entries(node.properties)) {
    if (value === false || value == null) {
      continue;
    }

    if (property === 'align' && (value === 'left' || value === 'center' || value === 'right')) {
      pieces.push(` style="text-align: ${value}"`);
      continue;
    }

    const info = find(html, property);
    const name = info.attribute;
    if (value === true && info.boolean) {
      pieces.push(` ${name}`);
      continue;
    }

    const text = Array.isArray(value) ? value.join(info.commaSeparated ? ', ' : ' ') : String(value);
    if (name === 'href' || name === 'src') {
      // sanitizeUri already encodes HTML characters. Escaping it again would change query strings.
      const url = sanitizeUri(text, name === 'href' ? linkProtocol : imageProtocol);
      if (url !== '' || text === '') {
        pieces.push(` ${name}="${url}"`);
      }
      continue;
    }

    pieces.push(` ${name}="${escapedText(text).replaceAll('"', '&quot;')}"`);
  }

  return pieces.join('');
}

export function emitDocument(source: string, body: Section, hotKey?: string) {
  const pieces: Piece[] = [];
  const headings: DocumentHeading[] = [];
  const paragraphs: string[] = [];
  const paragraphPieces = new Set<number>();
  const ids = new Set<string>();

  function headingId(text: string): string {
    const stem = text.toLowerCase().replace(/[^\p{L}\p{N}\s-]+/gu, '').trim().replace(/\s+/gu, '-') || 'section';
    let id = stem;
    for (let duplicate = 1; ids.has(id); duplicate++) {
      id = `${stem}-${duplicate}`;
    }

    ids.add(id);
    return id;
  }

  function writeText(node: Text, preserveLines: boolean) {
    const value = node.value;
    // JSX normalizes whitespace in text nodes. A literal child keeps fenced code's exact lines
    // and tabs, and the existing compiler folds that literal into its static template.
    if (preserveLines && /[\r\n\t]/.test(value)) {
      pieces.push(generated(`{${JSON.stringify(value)}}`));
      return;
    }

    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    // A soft break can be the last character before an inline component. JSX would drop it.
    const escaped = node.position ? escapedText(value.replace(/[ \t]*(?:\r\n|\r|\n)[ \t]*/g, ' ')) : escapedText(value);
    if (from === undefined || to === undefined) {
      pieces.push(generated(escaped));
      return;
    }

    const authored = source.slice(from, to);
    if (authored === escaped) {
      pieces.push(copied(source, from, to));
      return;
    }

    if (authored !== value) {
      pieces.push(generated(escaped));
      return;
    }

    let cursor = from;
    for (const match of value.matchAll(/[ \t]*(?:\r\n|\r|\n)[ \t]*|[&<>{}]/g)) {
      const offset = from + match.index;
      pieces.push(copied(source, cursor, offset), generated(textEntities[match[0]] ?? ' '));
      cursor = offset + match[0].length;
    }
    pieces.push(copied(source, cursor, to));
  }

  const { tree, regions } = documentTree(source, body);
  const embedded = new Map<HtmlNode, { region: Region; children: readonly HtmlNode[] }>();
  function write() {
    const markup = toHast(tree, {
      handlers: {
        auwlaDocumentRegion(state, node) {
          const raw = { type: 'raw', value: '' } as const;
          const region = regions.get(node.position.start.offset)!;
          embedded.set(raw, { region, children: node.children ? state.all(node) : [] });
          return raw;
        },
      },
    });

    function render(node: HtmlNode, preserveLines = false) {
      switch (node.type) {
        case 'root':
          for (const child of node.children) {
            render(child);
          }
          return;
        case 'text':
          writeText(node, preserveLines);
          return;
        case 'raw': {
          const entry = embedded.get(node);
          const region = entry?.region;
          if (region?.kind === 'value') {
            pieces.push(...region.pieces);
          } else if (region?.kind === 'element') {
            pieces.push(...region.opening);
            if (region.closing) {
              for (const child of entry!.children) {
                render(child);
              }
              pieces.push(region.closing);
            }
          }
          return;
        }
        case 'element': {
          const tag = node.tagName;
          const single = node.children.length === 1 ? node.children[0] : undefined;
          if (tag === 'p' && single?.type === 'raw') {
            for (const child of node.children) {
              render(child);
            }
            return;
          }

          const heading = /^h([1-6])$/.exec(tag);
          if (heading && node.position) {
            const text = staticText(node);
            const id = headingId(text);
            headings.push({ depth: Number(heading[1]), id, text });
            node.properties.id = id;
          }

          const props = attributes(node);
          if (hotKey !== undefined && tag === 'p' && node.children.every((child) => child.type === 'text')) {
            const text = staticText(node).replace(/[ \t]*(?:\r\n|\r|\n)[ \t]*/g, ' ').replaceAll('\t', ' ');
            const marker = `${hotKey}:${paragraphs.length}`;
            pieces.push(generated(`<p${props} data-aw-prose={${JSON.stringify(marker)}}>`));
            paragraphPieces.add(pieces.length);
            pieces.push(generated(`{${JSON.stringify(text)}}`), generated('</p>'));
            paragraphs.push(text);
            return;
          }
          if (voidElements.has(tag)) {
            pieces.push(generated(`<${tag}${props} />`));
            return;
          }

          pieces.push(generated(`<${tag}${props}>`));
          for (const child of node.children) {
            render(child, preserveLines || tag === 'code' || tag === 'pre');
          }
          pieces.push(generated(`</${tag}>`));
          return;
        }
      }
    }

    render(markup);
  }

  write();
  return { pieces, headings, paragraphs, paragraphPieces };
}
