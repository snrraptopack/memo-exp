import { error } from '@auwla/server';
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
      const inline = tokens[index + 1];
      const text = inline?.children?.map(child => child.content).join('') ?? '';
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

const guideOrder = [
  '/docs',
  '/docs/getting-started',
  '/docs/how-it-works',
  '/docs/auwla-files',
  '/docs/components',
  '/docs/state-and-derived',
  '/docs/conditionals-and-lists',
  '/docs/events',
  '/docs/effects',
  '/docs/refs',
  '/docs/styling',
  '/docs/assets',
  '/docs/data',
  '/docs/routing',
  '/docs/server',
  '/docs/dates-and-languages',
  '/docs/best-practices',
  '/docs/security',
  '/docs/deploying',
  '/docs/packages',
  '/docs/coming-from-nextjs',
  '/docs/limits',
];

const referenceOrder = [
  '/docs/reference/runtime',
  '/docs/reference/jsx',
  '/docs/reference/data',
  '/docs/reference/router',
  '/docs/reference/server',
  '/docs/reference/utils',
  '/docs/reference/cli',
  '/docs/reference/vite-plugin',
  '/docs/reference/compiler-api',
  '/docs/reference/errors',
];

function navigationPages(order: string[], reference: boolean) {
  const section = Array.from(documents.keys()).filter(path => path.startsWith('/docs/reference/') === reference);
  const paths = new Set([...order, ...section]);
  const pages = Array.from(paths).flatMap(path => {
    const document = documents.get(path);
    if (!document) {
      return [];
    }

    return [{ path, title: document.title }];
  });

  return pages.map((page, index) => ({ ...page, number: String(index + 1).padStart(2, '0') }));
}

const navigation = [
  { title: 'Guides', pages: navigationPages(guideOrder, false) },
  { title: 'Reference', pages: navigationPages(referenceOrder, true) },
];

export async function getDocument(pathname: string) {
  const path = pathname.replace(/\/$/, '');
  const document = documents.get(path);
  if (!document) {
    return error({ message: 'Documentation page not found.' }, { status: 404 });
  }

  const highlight = await loadSyntaxHighlighter();
  return {
    path,
    title: document.title,
    headings: document.headings,
    html: markdown.renderer.render(document.tokens, { ...markdown.options, highlight }, {}),
    navigation,
  };
}
