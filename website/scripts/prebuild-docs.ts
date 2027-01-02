import { createAuwlaGrammar } from '../../packages/jsx-plus/src/editor/grammar';
import { createHighlighterCore, type LanguageRegistration } from '@shikijs/core';
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';
import css from '@shikijs/langs/css';
import html from '@shikijs/langs/html';
import json from '@shikijs/langs/json';
import jsonc from '@shikijs/langs/jsonc';
import shell from '@shikijs/langs/shellscript';
import typescript from '@shikijs/langs/typescript';
import darkPlus from '@shikijs/themes/dark-plus';
import githubDark from '@shikijs/themes/github-dark-default';
import githubLight from '@shikijs/themes/github-light';
import GithubSlugger from 'github-slugger';
import MarkdownIt from 'markdown-it';
import { readdir, readFile } from 'node:fs/promises';
import { posix, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';
import vsctm from 'vscode-textmate';
import type { CodeSample } from '../server/documentation';
import { SITE_ORIGIN } from '../src/site';
import { HOME_SAMPLES, type SampleSource } from './home-samples';

const { parseRawGrammar } = vsctm;

const VIRTUAL_ID = 'virtual:auwla-website/docs';
const RESOLVED_VIRTUAL_ID = `\0${VIRTUAL_ID}`;

/** The menu by itself. It only changes with a build, so it is part of the docs page's code and no request. */
const MENU_ID = 'virtual:auwla-website/docs-menu';
const RESOLVED_MENU_ID = `\0${MENU_ID}`;

/** The themes' colors that are too faint on the site's grounds, and a darker or lighter shade of each (4.5 to 1). */
const CLEARER: Record<string, Record<string, string>> = {
  [githubLight.name!]: { '#d73a49': '#cb3040', '#22863a': '#1f7d35', '#e36209': '#b84e00' },
  [darkPlus.name!]: { '#808080': '#949494' },
};

const languages: Record<string, string | undefined> = {
  auwla: 'auwla',
  bash: 'shellscript',
  css: 'css',
  html: 'html',
  json: 'json',
  jsonc: 'jsonc',
  ts: 'typescript',
  tsx: 'auwla',
};

const languageLabels: Record<string, string | undefined> = {
  auwla: 'Auwla',
  bash: 'Terminal',
  css: 'CSS',
  html: 'HTML',
  json: 'JSON',
  jsonc: 'JSONC',
  ts: 'TypeScript',
  tsx: 'TSX',
};

type LocalPath = `/${string}`;

interface DocLink {
  path: LocalPath;
  title: string;
}

interface DocGroup {
  title: string;
  pages: DocLink[];
}

interface DocsModule {
  code: string;
  menuCode: string;
  watchedFiles: string[];
  /** The address of each page of the docs. */
  paths: string[];
}

interface SearchSection {
  path: LocalPath;
  title: string;
  heading: string;
  paragraphs: string[];
  text: string;
}

const FILE_COMMENT = /^(?:\/\/|#)\s*([\w@.-]+(?:\/[\w@.-]+)*\.[a-z]{1,6})\s*\n/i;

function createMarkdown() {
  const markdown = new MarkdownIt({ html: false });
  const escapeHtml = markdown.utils.escapeHtml;

  for (const rule of ['fence', 'code_block'] as const) {
    markdown.renderer.rules[rule] = (tokens, index, options) => {
      const token = tokens[index]!;
      const language = rule === 'fence' ? token.info.trim().split(/\s+/)[0] ?? '' : '';
      let source = token.content.replace(/\n$/, '');
      let title = '';
      const file = FILE_COMMENT.exec(source + '\n');
      if (file) {
        title = file[1]!;
        source = source.slice(file[0].length);
      }

      const highlighted = options.highlight?.(source, language, '') || escapeHtml(source);
      const label = languageLabels[language] ?? language;
      const name = title
        ? `<span class="docs-code-file">${escapeHtml(title)}</span>`
        : `<span class="docs-code-language">${escapeHtml(label)}</span>`;
      const tag = title && label ? `<span class="docs-code-tag">${escapeHtml(label)}</span>` : '';

      return (
        `<div class="docs-code-block" data-language="${escapeHtml(language)}">` +
        `<div class="docs-code-bar">${name}${tag}` +
        '<button class="docs-copy-code" type="button" aria-label="Copy code" title="Copy code">' +
        '<span class="docs-copy-icon" aria-hidden="true"></span></button></div>' +
        `<pre class="code-tokens"><code>${highlighted}</code></pre></div>\n`
      );
    };
  }

  markdown.renderer.rules.heading_close = (tokens, index, options, _env, renderer) => {
    const open = tokens[index - 2];
    const id = open?.attrGet('id');
    const anchor = id && (open!.tag === 'h2' || open!.tag === 'h3')
      ? `<a class="docs-anchor" href="#${escapeHtml(String(id))}" aria-label="Link to this section"></a>`
      : '';
    return anchor + renderer.renderToken(tokens, index, options);
  };

  markdown.renderer.rules.table_open = (tokens, index, options, _env, renderer) => (
    '<div class="docs-table" tabindex="0">' + renderer.renderToken(tokens, index, options)
  );
  markdown.renderer.rules.table_close = (tokens, index, options, _env, renderer) => (
    renderer.renderToken(tokens, index, options) + '</div>\n'
  );

  return markdown;
}

interface Highlighter {
  /** A code block of the docs, in the colors of both themes. */
  docs(source: string, language: string): string;
  /** A piece of code on the home page, line by line, in the editor colors of its film. */
  home(sample: SampleSource): CodeSample;
}

const LINE_NAME = / *\/\/@([\w-]+)$/;

let cachedHighlighter: Promise<Highlighter> | undefined;

function loadHighlighter(repoRoot: string): Promise<Highlighter> {
  cachedHighlighter ??= (async () => {
    const tsxPath = resolve(repoRoot, 'packages/jsx-plus/editor-assets/vendor/TypeScriptReact.tmLanguage');
    const tsx = await readFile(tsxPath, 'utf8');
    const grammar = createAuwlaGrammar(parseRawGrammar(tsx, 'TypeScriptReact.tmLanguage'));
    const auwla = { ...grammar, name: 'auwla' } as unknown as LanguageRegistration;
    const syntax = await createHighlighterCore({
      engine: createJavaScriptRegexEngine({ forgiving: true }),
      themes: [githubLight, githubDark, darkPlus],
      langs: [auwla, css, html, json, jsonc, shell, typescript],
    });
    const escape = new MarkdownIt().utils.escapeHtml;

    function home({ file, language, source }: SampleSource): CodeSample {
      const sourceLines = source.split('\n');
      const names = sourceLines.map((line) => LINE_NAME.exec(line)?.[1] ?? '');
      const shown = sourceLines.map((line) => line.replace(LINE_NAME, '')).join('\n');
      const { tokens } = syntax.codeToTokens(shown, { lang: language, theme: darkPlus.name!, colorReplacements: CLEARER });
      const lines = tokens.map((line, index) => {
        // Neighbors of one color share an element, and the color of plain text comes from the page.
        const runs: { color: string | undefined; text: string }[] = [];
        for (const { content, color } of line) {
          const last = runs.at(-1);
          if (last && (last.color === color || content.trim() === '')) {
            last.text += content;
          } else {
            runs.push({ color, text: content });
          }
        }
        const html = runs.map(({ color, text }) => (
          color === darkPlus.colors!['editor.foreground'] ? escape(text) : `<i style="color:${color}">${escape(text)}</i>`
        )).join('');
        return { name: names[index]!, html };
      });
      return { file, lines };
    }

    function docs(source: string, language: string): string {
      const lang = languages[language];
      if (!lang) return '';
      const lines = syntax.codeToTokensWithThemes(source, {
        lang,
        themes: { light: githubLight.name!, dark: githubDark.name! },
        colorReplacements: CLEARER,
      });
      return lines.map((line) => (
        line.map((token) => {
          const text = escape(token.content);
          const light = token.variants.light?.color;
          const dark = token.variants.dark?.color;
          if (light || dark) {
            return `<span style="--l:${light ?? 'inherit'};--d:${dark ?? 'inherit'}">${text}</span>`;
          }
          return text;
        }).join('')
      )).join('\n');
    }

    return { docs, home };
  })();
  return cachedHighlighter;
}

type MarkdownToken = ReturnType<ReturnType<typeof createMarkdown>['parse']>[number];

function inlineText(token: MarkdownToken | undefined): string {
  return token?.children?.map((child) => {
    if (child.type === 'softbreak' || child.type === 'hardbreak') return ' ';
    return child.content;
  }).join('') ?? '';
}

function pageDescription(tokens: readonly MarkdownToken[]): string {
  const firstParagraph = tokens.findIndex((token) => token.type === 'paragraph_open' && token.level === 0);
  const text = firstParagraph < 0 ? '' : inlineText(tokens[firstParagraph + 1]).replace(/\s+/g, ' ').trim();
  if (text === '') return 'Read the Auwla guides and API reference.';
  if (text.length <= 160) return text;
  const cut = text.lastIndexOf(' ', 159);
  return text.slice(0, cut > 0 ? cut : 159) + '…';
}

function docsPath(file: string): LocalPath {
  // A folder's README is the page of the folder itself.
  return `/docs/${file}`.replace(/(\/README)?\.md$/, '') as LocalPath;
}

function isLocalPath(value: string | number | null): value is LocalPath {
  return typeof value === 'string' && value.startsWith('/');
}

async function listMarkdownFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => resolve(entry.parentPath, entry.name))
    .sort();
}

/** Pre-renders every doc page, navigation, search sections, and home code blocks at build time. */
async function buildDocsModule(repoRoot: string): Promise<DocsModule> {
  const docsRoot = resolve(repoRoot, 'docs');
  const absoluteFiles = await listMarkdownFiles(docsRoot);
  const fileMap = new Map<string, string>();
  for (const absolute of absoluteFiles) {
    const rel = relative(docsRoot, absolute).replaceAll('\\', '/');
    fileMap.set(rel, await readFile(absolute, 'utf8'));
  }

  const markdown = createMarkdown();
  const highlighter = await loadHighlighter(repoRoot);
  const highlight = highlighter.docs;

  function resolveLink(file: string, href: string): string {
    const match = /^(?![a-z]+:|\/)([^?#]+\.md)([?#].*)?$/.exec(href);
    if (!match) return href;
    const linkedFile = posix.join(posix.dirname(file), match[1]!);
    if (!fileMap.has(linkedFile)) {
      throw new Error(`docs/${file}: the link to ${href} leads to no page of the docs.`);
    }
    return docsPath(linkedFile) + (match[2] ?? '');
  }

  const parsed = new Map<string, {
    title: string;
    headings: { id: string; title: string }[];
    tokens: MarkdownToken[];
    file: string;
    minutes: number;
  }>();

  for (const [rel, source] of fileMap) {
    const tokens = markdown.parse(source, {});
    const slugger = new GithubSlugger();
    const headings: { id: string; title: string }[] = [];
    let title = '';

    for (const [index, token] of tokens.entries()) {
      if (token.type === 'heading_open') {
        const text = inlineText(tokens[index + 1]);
        const id = slugger.slug(text);
        token.attrSet('id', id);
        if (token.tag === 'h1') title = text;
        if (token.tag === 'h2') headings.push({ id, title: text });
      }
      for (const child of token.children ?? []) {
        const href = child.attrGet('href');
        if (child.type === 'link_open' && typeof href === 'string') {
          child.attrSet('href', resolveLink(rel, href));
        }
      }
    }

    const words = source.replace(/```[\s\S]*?```/g, ' ').split(/\s+/).filter(Boolean).length;
    const minutes = Math.max(1, Math.round(words / 230));
    parsed.set(docsPath(rel), { title, headings, tokens, file: rel, minutes });
  }

  const overview = parsed.get('/docs')!;
  const navigation: DocGroup[] = [];
  const seen = new Set(['/docs']);
  let inIndex = false;
  let group: DocGroup | undefined;

  for (const [index, token] of overview.tokens.entries()) {
    if (token.type === 'heading_open' && token.tag === 'h2') {
      inIndex = token.attrGet('id') === 'docs';
      group = undefined;
    }
    if (!inIndex) continue;
    if (token.type === 'heading_open' && token.tag === 'h3') {
      group = { title: inlineText(overview.tokens[index + 1]), pages: [] };
      navigation.push(group);
    }
    if (!group || token.type !== 'inline' || token.level < 3) continue;
    for (const child of token.children ?? []) {
      const path = child.attrGet('href');
      if (child.type !== 'link_open' || !isLocalPath(path) || seen.has(path)) continue;
      const page = parsed.get(path);
      if (page) {
        seen.add(path);
        group.pages.push({ path, title: page.title });
      }
    }
  }
  navigation[0]?.pages.unshift({ path: '/docs', title: 'Overview' });
  const navGroups = navigation.filter((section) => section.pages.length > 0);
  const pages = navGroups.flatMap((section) => section.pages);

  const searchSections: SearchSection[] = [];
  for (const page of pages) {
    const tokens = parsed.get(page.path)!.tokens;
    let path: LocalPath = page.path;
    let heading = '';
    let paragraphs: string[] = [];

    function saveSection() {
      const text = paragraphs.join(' ').toLowerCase();
      searchSections.push({ path, title: page.title, heading, paragraphs, text });
    }

    for (const [index, token] of tokens.entries()) {
      if (token.type === 'heading_open' && (token.tag === 'h2' || token.tag === 'h3')) {
        saveSection();
        path = `${page.path}#${token.attrGet('id')}`;
        heading = inlineText(tokens[index + 1]);
        paragraphs = [];
      } else if (token.type === 'inline' && tokens[index - 1]?.type !== 'heading_open') {
        const text = inlineText(token).replace(/\s+/g, ' ').trim();
        if (text) paragraphs.push(text);
      }
    }
    saveSection();
  }

  // Store each pre-highlighted document as its own JSON string so Cloudflare Worker cold start
  // only parses the single page being requested (not all 50 documents at startup).
  const documentJson: Record<string, string> = {};
  for (const [path, doc] of parsed) {
    const index = pages.findIndex((page) => page.path === path);
    const section = path.startsWith('/docs/reference/')
      ? 'Reference'
      : navGroups.find((g) => g.pages.some((p) => p.path === path))?.title;

    const rendered = {
      path,
      title: doc.title,
      description: pageDescription(doc.tokens),
      section: section ?? 'Documentation',
      source: `docs/${doc.file}`,
      minutes: doc.minutes,
      headings: doc.headings,
      html: markdown.renderer.render(doc.tokens, { ...markdown.options, highlight }, {}),
      previous: index > 0 ? pages[index - 1] : undefined,
      next: index >= 0 ? pages[index + 1] : undefined,
    };
    documentJson[path] = JSON.stringify(rendered);
  }

  const homeSamples = Object.fromEntries(
    Object.entries(HOME_SAMPLES).map(([name, sample]) => [name, highlighter.home(sample)]),
  );

  const code = [
    `export const homeSamplesJson = ${JSON.stringify(JSON.stringify(homeSamples))};`,
    `export const searchSectionsJson = ${JSON.stringify(JSON.stringify(searchSections))};`,
    `export const documentJson = ${JSON.stringify(documentJson)};`,
  ].join('\n') + '\n';

  const menuCode = `export const docsMenu = ${JSON.stringify(navGroups)};\n`;

  return { code, menuCode, watchedFiles: absoluteFiles, paths: [...parsed.keys()] };
}

/** Every page of the website, for search engines. */
function sitemap(docs: readonly string[]): string {
  const pages = ['/', ...docs].map((path) => `  <url><loc>${new URL(path, SITE_ORIGIN).href}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.join('\n')}\n</urlset>\n`;
}

/** Vite plugin that pre-renders docs and home code samples at build time (zero Shiki/markdown in Workers). */
export function docsPrebuildPlugin(): Plugin {
  const repoRoot = resolve(import.meta.dirname, '../..');
  const docsRoot = resolve(repoRoot, 'docs');
  let cached: Promise<DocsModule> | undefined;

  return {
    name: 'auwla-website:docs-prebuild',
    enforce: 'pre',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_VIRTUAL_ID;
      if (id === MENU_ID) return RESOLVED_MENU_ID;
      return null;
    },
    async load(id) {
      if (id !== RESOLVED_VIRTUAL_ID && id !== RESOLVED_MENU_ID) return null;
      cached ??= buildDocsModule(repoRoot);
      const built = await cached;
      for (const file of built.watchedFiles) {
        this.addWatchFile(file);
      }
      return id === RESOLVED_MENU_ID ? built.menuCode : built.code;
    },
    async generateBundle() {
      if (this.environment.name === 'client') {
        cached ??= buildDocsModule(repoRoot);
        this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap((await cached).paths) });
      }
    },
    configureServer(server) {
      server.watcher.add(docsRoot);
      const invalidate = (file: string) => {
        if (!resolve(file).startsWith(docsRoot)) return;
        cached = undefined;
        for (const environment of Object.values(server.environments)) {
          for (const id of [RESOLVED_VIRTUAL_ID, RESOLVED_MENU_ID]) {
            const mod = environment.moduleGraph.getModuleById(id);
            if (mod) environment.moduleGraph.invalidateModule(mod);
          }
        }
      };
      server.watcher.on('change', invalidate);
      server.watcher.on('add', invalidate);
      server.watcher.on('unlink', invalidate);
    },
  };
}
