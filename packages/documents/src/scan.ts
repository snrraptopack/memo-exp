import { copied, documentSyntax, type Piece } from '@auwla/jsx-plus/document-syntax';
import type { Nodes } from 'mdast';
import { parse } from 'yuku';
import { markdown } from './markdown';

export interface Section {
  readonly start: number;
  readonly end: number;
  readonly regions: readonly Region[];
  readonly inline?: boolean;
}

interface RegionRange {
  readonly start: number;
  readonly end: number;
  readonly block: boolean;
}

export type Region = RegionRange & (
  | { readonly kind: 'module' }
  | { readonly kind: 'value'; readonly pieces: readonly Piece[] }
  | { readonly kind: 'element'; readonly opening: readonly Piece[]; readonly body?: Section; readonly closing?: Piece }
);

const esmStart = /^(?:import|export)(?=[\s{*])/;
const elementStart = /^<[\p{ID_Start}_$]/u;

function lineEnd(source: string, offset: number): number {
  const end = source.indexOf('\n', offset);
  return end === -1 ? source.length : end;
}

function usesWholeLines(source: string, start: number, end: number): boolean {
  const before = source.slice(source.lastIndexOf('\n', start - 1) + 1, start);
  const after = source.slice(end, lineEnd(source, end));
  return /^ {0,3}$/.test(before) && /^[ \t\r]*$/.test(after);
}

/** Markdown itself determines which characters are inside code or a link destination. */
function markdownRanges(source: string) {
  const literal = new Map<number, number>();
  const containers: { start: number; end: number }[] = [];

  function visit(node: Nodes) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) {
      return;
    }

    switch (node.type) {
      case 'code':
      case 'inlineCode':
      case 'image':
      case 'imageReference':
      case 'definition':
        literal.set(start, end);
        return;
      case 'link': {
        if (source[start] === '<') {
          literal.set(start, end);
          return;
        }

        const labelEnd = node.children.at(-1)?.position?.end.offset ?? start + 1;
        literal.set(labelEnd, end);
        break;
      }
      case 'list':
      case 'blockquote':
      case 'table':
        containers.push({ start, end });
        break;
    }

    if ('children' in node && node.children) {
      for (const child of node.children) {
        visit(child);
      }
    }
  }

  // An empty root has no children to scan. Its own position is not needed.
  for (const child of markdown(source).children) {
    visit(child);
  }

  return { literal, containers };
}

export function scanDocument(source: string, filename: string) {
  const syntax = documentSyntax(source, filename);
  const { literal, containers } = markdownRanges(source);
  const declarations: Piece[] = [];
  const bindings = new Set<string>();
  let hasExports = false;
  const input = source.replace(/\r\n|\r/g, (line) => line.length === 2 ? ' \n' : '\n');

  function readModule(start: number): Region {
    const blankLine = /\n[ \t]*\n/g;
    blankLine.lastIndex = start;
    const end = blankLine.exec(input)?.index ?? source.length;
    const parsed = parse(source.slice(start, end), { lang: 'tsx', analyze: true });
    const error = parsed.diagnostics.find((diagnostic) => diagnostic.severity === 'error');
    if (error) {
      syntax.error('JPD1003', error.message, start + error.start, start + error.end);
    }

    for (const statement of parsed.program.body) {
      switch (statement.type) {
        case 'ImportDeclaration':
        case 'TSImportEqualsDeclaration':
          break;
        case 'ExportNamedDeclaration':
        case 'ExportAllDeclaration':
          hasExports = true;
          break;
        case 'ExportDefaultDeclaration':
        case 'TSExportAssignment':
          syntax.error('JPD1009', 'The document is the default export. Use a named export here', start + statement.start, start + statement.end);
          break;
        default:
          syntax.error('JPD1003', 'Write only imports and exports in a module block', start + statement.start, start + statement.end);
      }
    }

    for (const entry of parsed.exports) {
      if (entry.name === 'default') {
        syntax.error('JPD1009', 'The document is the default export. Use a named export here', start + entry.node.start, start + entry.node.end);
      }

      if (entry.name === 'headings') {
        const declaration = entry.local?.declarations[0] ?? entry.node;
        syntax.error('JPD1008', 'The document supplies its own headings export. Use another name', start + declaration.start, start + declaration.end);
      }
    }

    for (const binding of parsed.bindings) {
      bindings.add(binding.name);
    }

    declarations.push(copied(source, start, end));
    return { kind: 'module', start, end, block: true };
  }

  function readElement(start: number): Region {
    const tag = syntax.openingTag(start);
    if (tag.selfClosing) {
      return { kind: 'element', start, end: tag.end, block: usesWholeLines(input, start, tag.end), opening: tag.pieces };
    }

    const body = readSection(tag.end, { name: tag.name, start, end: tag.end });
    const end = body.closingEnd;
    const block = usesWholeLines(input, start, end);
    const firstText = /[^ \t\r]/.exec(input.slice(tag.end, body.end))?.[0];
    return {
      kind: 'element', start, end, block, opening: tag.pieces,
      body: { start: tag.end, end: body.end, regions: body.regions, inline: !block || firstText !== '\n' },
      closing: copied(source, body.end, end),
    };
  }

  function readSection(start: number, opener?: { name: string; start: number; end: number }): Section & { closingEnd: number } {
    const regions: Region[] = [];
    let cursor = start;

    while (cursor < source.length) {
      const codeEnd = literal.get(cursor);
      if (codeEnd !== undefined) {
        cursor = codeEnd;
        continue;
      }

      const character = source[cursor];
      if (character === '\\' && /[!-/:-@[-`{-~]/.test(source[cursor + 1] ?? '')) {
        cursor += 2;
        continue;
      }

      if (source.startsWith('</', cursor)) {
        const tag = syntax.closingTag(cursor);
        if (!opener) {
          return syntax.error('JPD1005', 'This closing tag has no opening tag', cursor, tag.end ?? tag.nameEnd);
        }

        if (tag.name !== opener.name || tag.end === null) {
          return syntax.error('JPD1002', `Close <${opener.name}> with </${opener.name}>`, cursor, tag.end ?? tag.nameEnd);
        }

        return { start, end: cursor, closingEnd: tag.end, regions };
      }

      if (source.startsWith('<!--', cursor)) {
        syntax.error('JPD1006', 'Write a document comment as {/* comment */}', cursor, cursor + 4);
      }

      if (source.startsWith('<>', cursor)) {
        syntax.error('JPD1007', 'Write the document children directly without fragment tags', cursor, cursor + 2);
      }

      let region: Region | undefined;
      if (character === '{') {
        const value = syntax.substitution(cursor);
        region = { kind: 'value', start: cursor, end: value.end, block: false, pieces: value.pieces };
      } else if (character === '<' && elementStart.test(source.slice(cursor, cursor + 4))) {
        region = readElement(cursor);
      } else if ((cursor === 0 || input[cursor - 1] === '\n') && esmStart.test(source.slice(cursor, cursor + 7))) {
        const nested = opener !== undefined || containers.some(({ start, end }) => start <= cursor && cursor < end);
        if (!nested) {
          region = readModule(cursor);
        } else if (source.startsWith('import', cursor)) {
          // A line of prose starting with “import” is still prose in a container.
          const statement = parse(source.slice(cursor, lineEnd(input, cursor)), { lang: 'tsx' });
          if (statement.diagnostics.length === 0 && statement.program.body[0]?.type === 'ImportDeclaration') {
            syntax.error('JPD1004', 'Move this import to the top level of the document', cursor, cursor + statement.program.body[0].end);
          }
        }
      }

      if (region) {
        regions.push(region);
        cursor = region.end;
      } else {
        cursor++;
      }
    }

    if (opener) {
      syntax.error('JPD1001', `Add </${opener.name}> to close this element`, opener.start, opener.end);
    }

    return { start, end: cursor, closingEnd: cursor, regions };
  }

  const body = readSection(0);
  return { body, declarations, bindings, hasExports };
}
