import '../../../test-support/dom';
/**
 * Streamed regions of a numbered page (compiler output, `src/stream-regions.ts`): what the server
 * sends as a source settles, and how the browser's bootstrap applies it before the program mounts.
 */
import { afterEach, expect, it } from 'bun:test';
import { RegionTracker, streamBootstrap } from '../src/stream-regions';
import { StringDocument, writeCreations, type StringRenderableNode } from '../src/string-document';
import { stringTier } from '../src/view';

/**
 * A component's root element `<main>` (creation 0) holding a button (creation 3v:0), as string nodes,
 * and the server's writer for a page's HTML put into it (`ViewHtml`).
 */
function numberedRoot() {
  const elements = new StringDocument();
  const document = { createElement: (tag: string) => elements.createElement(tag), htmlWriter: stringTier().document.htmlWriter };
  const ids = new WeakMap<object, string>();
  const main = document.createElement('main') as unknown as StringRenderableNode;
  const button = document.createElement('button') as unknown as StringRenderableNode;
  main.appendChild(button);
  ids.set(main, '0');
  ids.set(button, '3v:0');
  const serialize = (node: StringRenderableNode) => writeCreations(ids, () => node.toString(true, false));
  const tracker = new RegionTracker(main, serialize, (node) => ids.get(node));
  return { document, ids, main, button, tracker };
}

const generation = (sequence: number, body: string) =>
  `<slot data-aw-page-render="g" data-aw-page-sequence="${sequence}">${body}</slot>`;

it("sends the root element when content goes straight into it, as a server page's first frame does", () => {
  // Before 2026-11-22 only the numbered elements inside the root were regions, so the page the
  // value slot put into <main> reached the browser only when the document ended.
  const { document, ids, main, button, tracker } = numberedRoot();
  const page = document.htmlWriter.create(() => generation(1, '<h2>Available</h2>')) as unknown as StringRenderableNode;
  ids.set(page, '1v:0');
  main.insertBefore(page, button);

  const regions = tracker.changes();
  expect(regions.map((region) => region.id)).toEqual(['[0']);
  expect(regions[0]!.html).toContain('<!--[1v:0--><slot data-aw-page-render="g"');
});

it("leaves a progressive page's later generations to its source delta", () => {
  const { document, ids, main, button, tracker } = numberedRoot();
  let html = generation(1, '<p>Loading</p>');
  const page = document.htmlWriter.create(() => html) as unknown as StringRenderableNode;
  ids.set(page, '1v:0');
  main.insertBefore(page, button);
  tracker.changes();

  const before = html;
  html = generation(2, '<p>Ready</p>');
  // Its own regions travel in the delta; resending the root would replace what the user typed.
  expect(tracker.changes([{ before, after: html }])).toEqual([]);
  // Anything else that changed is still sent.
  const previous = html;
  html = generation(3, '<p>Done</p>');
  main.appendChild(document.createElement('footer') as unknown as StringRenderableNode);
  expect(tracker.changes([{ before: previous, after: html }]).map((region) => region.id)).toEqual(['[0']);
});

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(document, 'currentScript');
  Reflect.deleteProperty(globalThis, '__awS');
});

it('fills a numbered page region in the server HTML before the program mounts', () => {
  // Before 2026-11-22 the bootstrap looked for marker ranges only, so a compiled page's sections
  // stayed pending until the browser's program mounted.
  const state = { formatVersion: 1, sources: [{
    sourceId: 'page', contractId: 'aw-fetch/v1:page:1', requestFingerprint: 'page',
    snapshot: { status: 'success', data: { $aw: 'page', version: 1, id: 'p', html: '',
      progress: { id: 'g', sequence: 2, complete: false,
        regions: [{ id: '[2v:1', html: '<!--[2v:1--><article>Summary ready</article>', sequence: 2 }] } } },
  }] };
  document.body.innerHTML = '<script type="application/aw+json" data-aw-root="app">{"version":1}</script>'
    + generation(1, '<input><!--[2v:1--><article>Loading</article>')
    + `<script type="application/aw+json" data-aw-delta="app">${JSON.stringify(state)}</script><script></script>`;
  const input = document.querySelector('input')!;
  const bootstrap = streamBootstrap(undefined);
  new Function(bootstrap.slice(bootstrap.indexOf('>') + 1, -'</script>'.length))();

  // `__awS` reads the delta just before the script that calls it.
  const caller = document.body.lastElementChild;
  Object.defineProperty(document, 'currentScript', { configurable: true, get: () => caller });
  (globalThis as unknown as { __awS(root: string, ids: string[]): void }).__awS('app', []);

  expect(document.querySelector('article')?.textContent).toBe('Summary ready');
  expect(document.querySelector('input')).toBe(input);
  expect(document.querySelector('[data-aw-page-render]')?.getAttribute('data-aw-page-sequence')).toBe('2');
});

it('fills a marker range (`<!--aw:g:id-->` … `<!--/aw-->`) by its id, before the program mounts', () => {
  // The id starts right after `aw:g:`. Renamed from `mmd:g:` on 2026-11-26, the bootstrap still
  // skipped six characters, so it never found a range and the section stayed as it was.
  const state = { formatVersion: 1, sources: [{
    sourceId: 'page', contractId: 'aw-fetch/v1:page:1', requestFingerprint: 'page',
    snapshot: { status: 'success', data: { $aw: 'page', version: 1, id: 'p', html: '',
      progress: { id: 'g', sequence: 2, complete: false,
        regions: [{ id: 'summary', html: '<article>Summary ready</article>', sequence: 2 }] } } },
  }] };
  document.body.innerHTML = '<script type="application/aw+json" data-aw-root="app">{"version":1}</script>'
    + generation(1, '<input><!--aw:g:summary--><article>Loading</article><!--/aw-->')
    + `<script type="application/aw+json" data-aw-delta="app">${JSON.stringify(state)}</script><script></script>`;
  const bootstrap = streamBootstrap(undefined);
  new Function(bootstrap.slice(bootstrap.indexOf('>') + 1, -'</script>'.length))();

  const caller = document.body.lastElementChild;
  Object.defineProperty(document, 'currentScript', { configurable: true, get: () => caller });
  (globalThis as unknown as { __awS(root: string, ids: string[]): void }).__awS('app', []);

  expect(document.querySelector('article')?.textContent).toBe('Summary ready');
});
