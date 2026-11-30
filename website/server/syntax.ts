import { createAuwlaGrammar } from '@auwla/jsx-plus/editor/grammar';
import { createHighlighterCore, type LanguageRegistration } from '@shikijs/core';
import { createOnigurumaEngine } from '@shikijs/engine-oniguruma';
import css from '@shikijs/langs/css';
import html from '@shikijs/langs/html';
import json from '@shikijs/langs/json';
import jsonc from '@shikijs/langs/jsonc';
import shell from '@shikijs/langs/shellscript';
import typescript from '@shikijs/langs/typescript';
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

const escape = new MarkdownIt().utils.escapeHtml;
let highlighter: ReturnType<typeof createHighlighterCore> | undefined;

function createHighlighter() {
  const grammar = createAuwlaGrammar(parseRawGrammar(tsx, 'TypeScriptReact.tmLanguage'));
  const auwla = { ...grammar, name: 'auwla' } as unknown as LanguageRegistration;

  return createHighlighterCore({
    engine: createOnigurumaEngine(import('@shikijs/engine-oniguruma/wasm-inlined')),
    themes: [githubLight],
    langs: [auwla, css, html, json, jsonc, shell, typescript],
  });
}

export async function loadSyntaxHighlighter() {
  highlighter ??= createHighlighter();
  const syntax = await highlighter;

  return (source: string, language: string) => {
    const lang = languages[language];
    if (!lang) {
      return '';
    }

    return syntax.codeToTokensBase(source, { lang, theme: githubLight.name }).map(line => (
      line.map(token => {
        const text = escape(token.content);
        if (token.color) {
          return `<span style="color:${token.color}">${text}</span>`;
        }

        return text;
      }).join('')
    )).join('\n');
  };
}
