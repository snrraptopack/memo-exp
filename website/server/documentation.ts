import GithubSlugger from 'github-slugger';
import MarkdownIt from 'markdown-it';
import { posix } from 'node:path';
import derivedCounterSource from '../src/docs/DerivedCounter.auwla?raw';
import derivedExampleSource from '../src/docs/DerivedExample.auwla.md?raw';
import { loadSyntaxHighlighter } from './syntax';

const root = '../../docs-next/';
const files = import.meta.glob<string>('../../docs-next/**/*.md', {
  eager: true,
  import: 'default',
  query: '?raw',
});

const markdown = new MarkdownIt({ html: false });
const derivedExampleFile = 'state-and-derived.md';
const derivedExampleIntro = '\n\n## Try a derived value\n\n' +
  'Increase the count to see the doubled value follow it. The component starts at 2, so the first doubled value is 4.\n';

for (const rule of ['fence', 'code_block'] as const) {
  const renderCode = markdown.renderer.rules[rule]!;
  markdown.renderer.rules[rule] = (...args) => (
    '<div class="docs-code-block">' + renderCode(...args) +
    '<button class="docs-copy-code" type="button" aria-label="Copy code" title="Copy code">' +
    '<span class="docs-copy-icon" aria-hidden="true"></span></button></div>\n'
  );
}

markdown.renderer.rules.table_open = (tokens, index, options, _env, renderer) => (
  '<div class="docs-table" tabindex="0">' + renderer.renderToken(tokens, index, options)
);
markdown.renderer.rules.table_close = (tokens, index, options, _env, renderer) => (
  renderer.renderToken(tokens, index, options) + '</div>\n'
);

type MarkdownToken = ReturnType<typeof markdown.parse>[number];
type LocalPath = `/${string}`;

interface DocLink {
  path: LocalPath;
  title: string;
}

interface DocGroup {
  title: string;
  pages: DocLink[];
}

interface SearchSection {
  path: LocalPath;
  title: string;
  heading: string;
  paragraphs: string[];
  text: string;
}

function inlineText(token: MarkdownToken | undefined) {
  return token?.children?.map(child => {
    if (child.type === 'softbreak' || child.type === 'hardbreak') {
      return ' ';
    }
    return child.content;
  }).join('') ?? '';
}

function docsPath(file: string): LocalPath {
  if (file === 'README.md') {
    return '/docs';
  }

  return `/docs/${file.slice(0, -'.md'.length)}`;
}

function resolveLink(file: string, href: string) {
  const match = /^(\.{1,2}\/[^?#]+\.md)([?#].*)?$/.exec(href);
  if (!match) {
    return href;
  }

  const linkedFile = posix.join(posix.dirname(file), match[1]!);
  if (!(root + linkedFile in files)) {
    return href;
  }

  return docsPath(linkedFile) + (match[2] ?? '');
}

function readDocument(path: string, source: string) {
  const tokens = markdown.parse(path === derivedExampleFile ? source + derivedExampleIntro : source, {});
  const slugger = new GithubSlugger();
  const headings: { id: string; title: string }[] = [];
  let title = '';

  for (const [index, token] of tokens.entries()) {
    if (token.type === 'heading_open') {
      const text = inlineText(tokens[index + 1]);
      const id = slugger.slug(text);
      token.attrSet('id', id);

      if (token.tag === 'h1') {
        title = text;
      }

      if (token.tag === 'h2') {
        headings.push({ id, title: text });
      }
    }

    for (const child of token.children ?? []) {
      const href = child.attrGet('href');
      if (child.type === 'link_open' && typeof href === 'string') {
        child.attrSet('href', resolveLink(path, href));
      }
    }
  }

  return { title, headings, tokens };
}

const documents = new Map<string, ReturnType<typeof readDocument>>(Object.entries(files).map(([file, source]) => {
  const path = file.slice(root.length);
  return [docsPath(path), readDocument(path, source)] as const;
}));

function readNavigation(): DocGroup[] {
  const overview = documents.get('/docs')!;
  const groups: DocGroup[] = [];
  const seen = new Set(['/docs']);
  let inIndex = false;
  let group: DocGroup | undefined;

  // Under "Docs", the README's headings and list links define the reading order.
  for (const [index, token] of overview.tokens.entries()) {
    if (token.type === 'heading_open' && token.tag === 'h2') {
      inIndex = token.attrGet('id') === 'docs';
      group = undefined;
    }

    if (!inIndex) {
      continue;
    }

    if (token.type === 'heading_open' && token.tag === 'h3') {
      group = { title: inlineText(overview.tokens[index + 1]), pages: [] };
      groups.push(group);
    }

    if (!group || token.type !== 'inline' || token.level < 3) {
      continue;
    }

    for (const child of token.children ?? []) {
      const path = child.attrGet('href');
      if (child.type !== 'link_open' || !isLocalPath(path) || seen.has(path)) {
        continue;
      }

      const page = documents.get(path);
      if (page) {
        seen.add(path);
        group.pages.push({ path, title: page.title });
      }
    }
  }

  groups[0]?.pages.unshift({ path: '/docs', title: 'Overview' });

  return groups.filter(section => section.pages.length > 0);
}

const navigation = readNavigation();
const pages = navigation.flatMap(section => section.pages);

function isLocalPath(value: string | number | null): value is LocalPath {
  return typeof value === 'string' && value.startsWith('/');
}

function readSearchSections() {
  const sections: SearchSection[] = [];
  for (const page of pages) {
    const tokens = documents.get(page.path)!.tokens;
    let path = page.path;
    let heading = '';
    let paragraphs: string[] = [];

    function saveSection() {
      const text = paragraphs.join(' ').toLowerCase();
      sections.push({ path, title: page.title, heading, paragraphs, text });
    }

    for (const [index, token] of tokens.entries()) {
      if (token.type === 'heading_open' && (token.tag === 'h2' || token.tag === 'h3')) {
        saveSection();
        path = `${page.path}#${token.attrGet('id')}`;
        heading = inlineText(tokens[index + 1]);
        paragraphs = [];
      } else if (token.type === 'inline' && tokens[index - 1]?.type !== 'heading_open') {
        const text = inlineText(token).replace(/\s+/g, ' ').trim();
        if (text) {
          paragraphs.push(text);
        }
      }
    }

    saveSection();
  }
  return sections;
}

const searchSections = readSearchSections();

export function searchDocumentation(input: string) {
  const query = input.trim().toLowerCase().slice(0, 120);
  if (query.length < 2) {
    return [];
  }

  const words = [...new Set(query.split(/\s+/))];
  const results = searchSections.flatMap((section) => {
    const title = section.title.toLowerCase();
    const heading = section.heading.toLowerCase();
    const match = (word: string) => title.includes(word) || heading.includes(word) || section.text.includes(word);
    if (!words.every(match)) {
      return [];
    }

    const titleScore = title.includes(query) ? (section.heading ? 12 : 30) : 0;
    const headingScore = heading.includes(query) ? 24 : 0;
    const wordScore = words.reduce((score, word) => {
      if (heading.includes(word)) {
        return score + 5;
      }
      return score + (title.includes(word) ? 3 : 1);
    }, 0);

    return [{ section, score: titleScore + headingScore + wordScore }];
  });

  return results.sort((left, right) => right.score - left.score).slice(0, 12).map(({ section }) => {
    const paragraph = section.paragraphs.find(text => words.some(word => text.toLowerCase().includes(word)));
    const text = paragraph ?? section.paragraphs[0] ?? '';
    const snippet = text.length > 150 ? text.slice(0, 147) + '…' : text;
    return { path: section.path, title: section.title, heading: section.heading, snippet };
  });
}

export function getDocumentationNavigation() {
  return navigation;
}

function renderExampleFile(name: string, source: string, options: typeof markdown.options, omitStyles = false) {
  const text = source.replace(/\r\n/g, '\n');
  // An example can opt out of showing the standalone CSS at the end of its file.
  const code = omitStyles ? text.replace(/\n\n<style>\n(?:(?!\n<\/style>).)*\n<\/style>\s*$/s, '\n') : text;
  const tokens = markdown.parse('```auwla\n```\n', {});
  tokens[0]!.content = code;

  return {
    name,
    html: markdown.renderer.render(tokens, options, {}),
    stylesOmitted: code !== text,
  };
}

export async function getDocument(pathname: string) {
  const path = pathname.replace(/\/$/, '');
  const document = documents.get(path);
  if (!document) {
    return null;
  }

  const highlight = await loadSyntaxHighlighter();
  const options = { ...markdown.options, highlight };
  const index = pages.findIndex(page => page.path === path);
  const exampleFiles = path === docsPath(derivedExampleFile) ? [
    renderExampleFile('DerivedCounter.auwla', derivedCounterSource, options, true),
    renderExampleFile('DerivedExample.auwla.md', derivedExampleSource, options),
  ] : undefined;

  return {
    title: document.title,
    headings: document.headings,
    html: markdown.renderer.render(document.tokens, options, {}),
    exampleFiles,
    previous: index > 0 ? pages[index - 1] : undefined,
    next: index >= 0 ? pages[index + 1] : undefined,
  };
}
