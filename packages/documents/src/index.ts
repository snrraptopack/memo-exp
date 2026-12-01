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
  const { body, declarations, bindings } = scanDocument(source, filename);
  const { pieces, headings } = emitDocument(source, body);
  const name = unusedName(documentName(filename), bindings);
  const headingsName = unusedName('headings', bindings);
  const headingsCode = headingsName === 'headings'
    ? `export const headings = ${JSON.stringify(headings)};\n`
    : `const ${headingsName} = ${JSON.stringify(headings)};\nexport { ${headingsName} as headings };\n`;

  const output = assemble([
    ...declarations.flatMap((code) => [code, generated('\n')]),
    generated(`${headingsCode}export default function ${name}() {\n  return <>`),
    ...pieces,
    generated('</>;\n}\n'),
  ]);
  return { ...output, headings };
}

type DocumentModule = ReturnType<SourceLanguage['toTsx']>;
const latest = new Map<string, { text: string; module: DocumentModule }>();

export const documentsSource: SourceLanguage = {
  extensions: ['.auwla.md'],
  toTsx(source, path) {
    const known = latest.get(path);
    if (known?.text === source) {
      return known.module;
    }

    const { code, mappings } = normalizeDocument(source, path);
    const module = { code, origin: copiedSpanOrigin(mappings) };
    // The project reads imports before it compiles the complete graph.
    latest.set(path, { text: source, module });
    return module;
  },
};
