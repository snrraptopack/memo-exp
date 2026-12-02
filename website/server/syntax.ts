import { createAuwlaGrammar } from '@auwla/jsx-plus/editor/grammar';
import { createHighlighterCore, type LanguageRegistration } from '@shikijs/core';
import { createOnigurumaEngine } from '@shikijs/engine-oniguruma';
import css from '@shikijs/langs/css';
import html from '@shikijs/langs/html';
import json from '@shikijs/langs/json';
import jsonc from '@shikijs/langs/jsonc';
import shell from '@shikijs/langs/shellscript';
import typescript from '@shikijs/langs/typescript';
import githubDark from '@shikijs/themes/github-dark-default';
import githubLight from '@shikijs/themes/github-light';
import MarkdownIt from 'markdown-it';
import { parseRawGrammar } from 'vscode-textmate';
import tsx from '../../packages/jsx-plus/editor-assets/vendor/TypeScriptReact.tmLanguage?raw';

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

/** The name shown above a code block for each fence language. */
export const languageLabels: Record<string, string | undefined> = {
  auwla: 'Auwla',
  bash: 'Terminal',
  css: 'CSS',
  html: 'HTML',
  json: 'JSON',
  jsonc: 'JSONC',
  ts: 'TypeScript',
  tsx: 'TSX',
};

const escape = new MarkdownIt().utils.escapeHtml;
let highlighter: ReturnType<typeof createHighlighterCore> | undefined;

function createHighlighter() {
  const grammar = createAuwlaGrammar(parseRawGrammar(tsx, 'TypeScriptReact.tmLanguage'));
  const auwla = { ...grammar, name: 'auwla' } as unknown as LanguageRegistration;

  return createHighlighterCore({
    engine: createOnigurumaEngine(import('@shikijs/engine-oniguruma/wasm-inlined')),
    themes: [githubLight, githubDark],
    langs: [auwla, css, html, json, jsonc, shell, typescript],
  });
}

/**
 * Highlights code for both themes at once: each token carries its light and dark color as `--l`
 * and `--d`, and the page's `.code-tokens` rule picks one, so switching themes needs no request.
 */
export async function loadSyntaxHighlighter() {
  highlighter ??= createHighlighter();
  const syntax = await highlighter;

  return (source: string, language: string) => {
    const lang = languages[language];
    if (!lang) {
      return '';
    }

    const lines = syntax.codeToTokensWithThemes(source, {
      lang,
      themes: { light: githubLight.name!, dark: githubDark.name! },
    });

    return lines.map(line => (
      line.map(token => {
        const text = escape(token.content);
        const light = token.variants.light?.color;
        const dark = token.variants.dark?.color;
        if (light || dark) {
          return `<span style="--l:${light ?? 'inherit'};--d:${dark ?? 'inherit'}">${text}</span>`;
        }

        return text;
      }).join('')
    )).join('\n');
  };
}
