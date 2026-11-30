import GithubSlugger from 'github-slugger';
import MarkdownIt from 'markdown-it';
import { posix } from 'node:path';
import { loadSyntaxHighlighter } from './syntax';

const root = '../../docs-next/';
const files = import.meta.glob<string>('../../docs-next/**/*.md', {
  eager: true,
  import: 'default',
  query: '?raw',
});

const markdown = new MarkdownIt({ html: false });

markdown.renderer.rules.table_open = (tokens, index, options, _env, renderer) => (
  '<div class="docs-table" tabindex="0">' + renderer.renderToken(tokens, index, options)
);
markdown.renderer.rules.table_close = (tokens, index, options, _env, renderer) => (
  renderer.renderToken(tokens, index, options) + '</div>\n'
);

type MarkdownToken = ReturnType<typeof markdown.parse>[number];

interface DocLink {
  path: string;
  title: string;
}

interface DocGroup {
  title: string;
  pages: DocLink[];
}

function inlineText(token: MarkdownToken | undefined) {
  return token?.children?.map(child => child.content).join('') ?? '';
}

function docsPath(file: string) {
  if (file === 'README.md') {
    return '/docs';
  }

  return '/docs/' + file.slice(0, -'.md'.length);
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
  const tokens = markdown.parse(source, {});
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

const documents = new Map(Object.entries(files).map(([file, source]) => {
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
      if (child.type !== 'link_open' || typeof path !== 'string' || seen.has(path)) {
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
const guides = navigation.filter(section => section.title !== 'Reference' && section.title !== 'Further reading')
  .flatMap(section => section.pages);

export function getDocumentationNavigation() {
  return navigation;
}

export async function getDocument(pathname: string) {
  const path = pathname.replace(/\/$/, '');
  const document = documents.get(path);
  if (!document) {
    return null;
  }

  const highlight = await loadSyntaxHighlighter();
  const index = guides.findIndex(page => page.path === path);

  return {
    title: document.title,
    headings: document.headings,
    html: markdown.renderer.render(document.tokens, { ...markdown.options, highlight }, {}),
    previous: index > 0 ? guides[index - 1] : undefined,
    next: index >= 0 ? guides[index + 1] : undefined,
  };
}
