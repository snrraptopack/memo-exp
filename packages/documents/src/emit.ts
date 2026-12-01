import { copied, generated, type Piece } from '@auwla/jsx-plus/document-syntax';
import type { Element, Nodes as HtmlNode, Text } from 'hast';
import { toHast } from 'mdast-util-to-hast';
import { sanitizeUri } from 'micromark-util-sanitize-uri';
import { find, html } from 'property-information';
import { markdown, REGION_CHARACTER } from './markdown';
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

export function emitDocument(source: string, body: Section) {
  const pieces: Piece[] = [];
  const headings: DocumentHeading[] = [];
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

  function writeText(node: Text, start: number, preserveLines: boolean) {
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

    const authored = source.slice(start + from, start + to);
    if (authored === escaped) {
      pieces.push(copied(source, start + from, start + to));
      return;
    }

    if (authored !== value) {
      pieces.push(generated(escaped));
      return;
    }

    let cursor = start + from;
    for (const match of value.matchAll(/[ \t]*(?:\r\n|\r|\n)[ \t]*|[&<>{}]/g)) {
      const offset = start + from + match.index;
      pieces.push(copied(source, cursor, offset), generated(textEntities[match[0]] ?? ' '));
      cursor = offset + match[0].length;
    }
    pieces.push(copied(source, cursor, start + to));
  }

  function write(section: Section) {
    const shadow: string[] = [];
    const placeholders = new Map<number, { length: number; block: boolean }>();
    const regions = new Map<number, Region>();
    let cursor = section.start;

    for (const region of section.regions) {
      shadow.push(source.slice(cursor, region.start));
      if (region.kind === 'module') {
        shadow.push(source.slice(region.start, region.end).replace(/[^\r\n]/g, ' '));
      } else {
        const offset = region.start - section.start;
        const length = region.end - region.start;
        shadow.push(REGION_CHARACTER.repeat(length));
        placeholders.set(offset, { length, block: region.block && !section.inline });
        regions.set(offset, region);
      }

      cursor = region.end;
    }
    shadow.push(source.slice(cursor, section.end));

    const tree = markdown(shadow.join(''), placeholders, section.inline);
    const markup = toHast(tree, {
      handlers: {
        auwlaDocumentRegion(state, node) {
          const region = { type: 'raw', value: '' } as const;
          state.patch(node, region);
          return region;
        },
      },
    });

    function render(node: HtmlNode, topLevel = false, preserveLines = false) {
      switch (node.type) {
        case 'root':
          for (const child of node.children) {
            render(child, true);
          }
          return;
        case 'text':
          writeText(node, section.start, preserveLines);
          return;
        case 'raw': {
          const offset = node.position?.start.offset;
          const region = offset === undefined ? undefined : regions.get(offset);
          if (region?.kind === 'value') {
            pieces.push(...region.pieces);
          } else if (region?.kind === 'element') {
            pieces.push(...region.opening);
            if (region.body && region.closing) {
              write(region.body);
              pieces.push(region.closing);
            }
          }
          return;
        }
        case 'element': {
          const tag = node.tagName;
          const single = node.children.length === 1 ? node.children[0] : undefined;
          if (tag === 'p' && ((topLevel && section.inline) || single?.type === 'raw')) {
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
          if (voidElements.has(tag)) {
            pieces.push(generated(`<${tag}${props} />`));
            return;
          }

          pieces.push(generated(`<${tag}${props}>`));
          for (const child of node.children) {
            render(child, false, preserveLines || tag === 'code' || tag === 'pre');
          }
          pieces.push(generated(`</${tag}>`));
          return;
        }
      }
    }

    render(markup);
  }

  write(body);
  return { pieces, headings };
}
