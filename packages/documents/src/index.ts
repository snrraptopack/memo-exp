import type { SourceLanguage } from '@auwla/compiler';
import { assemble, copiedSpanOrigin, generated } from '@auwla/jsx-plus/document-syntax';
import { emitDocument } from './emit';
import { scanDocument } from './scan';

export type { DocumentHeading } from './emit';

function documentName(filename: string): string {
  const basename = filename.split(/[/\\]/).at(-1)!.replace(/\.auwla\.md$/, '');
  const words = basename.match(/[a-zA-Z0-9]+/g) ?? [];
  const name = words.map((word) => word[0]!.toUpperCase() + word.slice(1)).join('');
  return /^[A-Z]/.test(name) ? name : `Document${name}`;
}

function unusedName(name: string, used: ReadonlySet<string>): string {
  if (!used.has(name)) {
    return name;
  }

  let candidate = `${name}Document`;
  for (let suffix = 2; used.has(candidate); suffix++) {
    candidate = `${name}Document${suffix}`;
  }
  return candidate;
}

/** Read Markdown and JSX+ as ordinary TSX with verbatim mappings back to the document. */
export function normalizeDocument(source: string, filename = './Document.auwla.md') {
  const { document } = prepareDocument(source, filename, false);
  return document;
}

function prepareDocument(source: string, filename: string, hot: boolean) {
  const { body, declarations, bindings, hasExports } = scanDocument(source, filename);
  const name = unusedName(documentName(filename), bindings);
  const key = `${filename}#${name}`;
  const { pieces, headings, paragraphs, paragraphPieces } = emitDocument(source, body, hot && !hasExports ? key : undefined);
  const headingsName = unusedName('headings', bindings);
  const headingsType = 'readonly { readonly depth: number; readonly id: string; readonly text: string }[]';
  const headingsDeclaration = `const ${headingsName}: ${headingsType} = ${JSON.stringify(headings)};\n`;
  const headingsCode = headingsName === 'headings' ? `export ${headingsDeclaration}`
    : `${headingsDeclaration}export { ${headingsName} as headings };\n`;

  const prefix = [
    ...declarations.flatMap((code) => [code, generated('\n')]),
    generated(`${headingsCode}export default function ${name}() {\n  return <>`),
  ];
  const suffix = generated('</>;\n}\n');
  const output = assemble([...prefix, ...pieces, suffix]);
  // Only the string literals of the marked paragraphs may differ between two text edits.
  const signature = paragraphs.length === 0 ? undefined : assemble([
    ...prefix, ...pieces.map((piece, index) => paragraphPieces.has(index) ? generated('{""}') : piece), suffix,
  ]).code;
  const hotText = signature === undefined ? undefined : { key, signature, paragraphs };
  return { document: { ...output, headings }, hotText };
}

type DocumentModule = ReturnType<SourceLanguage['toTsx']>;
const latest = new Map<string, { text: string; module: DocumentModule }>();
const latestHot = new Map<string, { text: string; module: DocumentModule }>();

export const documentsSource: SourceLanguage = {
  extensions: ['.auwla.md'],
  toTsx(source, path, hot = false) {
    const cache = hot ? latestHot : latest;
    const known = cache.get(path);
    if (known?.text === source) {
      return known.module;
    }

    const { document: { code, mappings }, hotText } = prepareDocument(source, path, hot);
    const module = { code, origin: copiedSpanOrigin(mappings), ...(hotText === undefined ? {} : { hotText }) };
    // The project reads imports before it compiles the complete graph.
    cache.set(path, { text: source, module });
    return module;
  },
};
