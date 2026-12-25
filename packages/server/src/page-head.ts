/**
 * The tags a page's `<head>` blocks show, written into the document's head before the page is sent
 * (`runtime/src/head.ts`, the compiler's `wiki/compiler/head.md`).
 *
 * Search engines and link previews read the HTML the server sends, so a page's title and meta tags
 * have to be in it — and there must be only one `<title>` and `<meta name="description">`, even
 * for naive regex scrapers (WhatsApp, X, Slack). The template's own overridden tags are removed
 * from `<head>` and stored as escaped JSON in `<script type="application/json" data-aw-head-original>`
 * so no duplicate raw tags appear in the HTML, while the browser can still restore them on a page
 * that sets no `<head>` tag of its own.
 */
import type { ServerHeadTag } from '@auwla/runtime/server';
import { escapeJsonForScriptTag } from './json-script';
import { escapeAttribute } from './stream-regions';

/**
 * `prefix` with `<meta property="csp-nonce" nonce="…">` in its head, when the page has a Content
 * Security Policy nonce (`RenderPolicy.nonce`). The browser takes the nonce from it for the
 * `<style>` elements it creates for a server page (`runtime/src/content-region.ts`); Vite's
 * preload helper reads the same tag (its `html.cspNonce`). The nonce itself is not secret from
 * the page: the policy only refuses what an attacker injects without knowing it.
 */
export function withCspNonce(prefix: string, nonce: string | undefined): string {
  if (nonce === undefined) return prefix;
  const tag = `<meta property="csp-nonce" nonce="${escapeAttribute(nonce)}">`;
  const close = /<\/head\s*>/i.exec(prefix);
  // With no head in the template, the tag goes just before the outlet, as head tags do.
  return close === null ? prefix + tag : prefix.slice(0, close.index) + tag + prefix.slice(close.index);
}

/** `prefix` (the document up to the app's outlet) with the page's head tags in its head. */
export function withPageHead(prefix: string, tags: readonly ServerHeadTag[]): string {
  if (tags.length === 0) return prefix;
  const close = /<\/head\s*>/i.exec(prefix);
  let head = close === null ? '' : prefix.slice(0, close.index);
  const rest = close === null ? prefix : prefix.slice(close.index);

  const kept: string[] = [];
  for (const { key } of tags) {
    const pattern = key === null ? null : templateTag(key);
    const found = pattern === null ? null : pattern.exec(head);
    if (found === null) continue;
    kept.push(found[0]);
    head = head.slice(0, found.index) + head.slice(found.index + found[0].length);
  }
  const original = kept.length === 0
    ? ''
    : `<script type="application/json" data-aw-head-original>${escapeJsonForScriptTag(JSON.stringify(kept))}</script>`;
  const written = tags.map((tag) => tag.html).join('') + original;
  // With no head in the template, the tags go just before the outlet, as route styles do.
  return close === null ? prefix + written : head + written + rest;
}

/** The template's tag for `key` (`keyOf` in `runtime/src/head.ts`). */
function templateTag(key: string): RegExp | null {
  if (key === 'title') return /<title\b[^>]*>[\s\S]*?<\/title\s*>/i;
  if (key === 'link:canonical') return /<link\b[^>]*\brel\s*=\s*(["']?)canonical\1[^>]*>/i;
  const meta = /^meta:(name|property):(.*)$/.exec(key);
  if (meta === null) return null;
  const [, attribute, value] = meta;
  // The value ends where its quote does, or before a space, `/` or `>` when it has none.
  return new RegExp(`<meta\\b[^>]*\\b${attribute}\\s*=\\s*(["']?)${escapeRegExp(value!)}\\1(?=[\\s/>])[^>]*>`, 'i');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
