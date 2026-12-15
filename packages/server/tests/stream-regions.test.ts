import '../../../test-support/dom';
/**
 * Streamed regions of a numbered page (`src/stream-regions.ts`): what the server sends as a source
 * settles, and how the browser's bootstrap applies it before the program mounts.
 */
import { afterEach, expect, it } from 'bun:test';
import { numbered, writeCreations } from '../src/creation-numbers';
import { RegionTracker, streamBootstrap, type StreamNode } from '../src/stream-regions';
import { stringTier } from '../src/view';

/** An element as streaming walks it: its children as parts, numbered by the session's map. */
class TestElement implements StreamNode {
  readonly nodeType = 1;
  readonly firstChild = null;
  readonly nextSibling = null;
  readonly children: StreamNode[] = [];

  constructor(private readonly tag: string, readonly namespaceURI?: string) {}

  streamParts(): StreamNode[] {
    return this.children;
  }

  toString(markers: boolean, initialTexts = false): string {
    const inner = this.children.map((child) => child.toString(markers, initialTexts)).join('');
    return numbered(this, `<${this.tag}>${inner}</${this.tag}>`);
  }
}

/**
 * A component's root element `<main>` (creation 0) holding a button (creation 3v:0), and the
 * server's writer for a page's HTML put into it (`ViewHtml`).
 */
function numberedRoot() {
  const writer = stringTier().document.htmlWriter;
  const ids = new WeakMap<object, string>();
  const main = new TestElement('main');
  const button = new TestElement('button');
  main.children.push(button);
  ids.set(main, '0');
  ids.set(button, '3v:0');
  const serialize = (node: StreamNode) => writeCreations(ids, () => node.toString(true, false));
  const tracker = new RegionTracker(main, serialize, (node) => ids.get(node));
  const page = (html: () => string) => {
    const node = writer.create(html) as unknown as StreamNode;
    ids.set(node, '1v:0');
    // The value slot puts the page before the button.
    main.children.unshift(node);
  };
  return { main, page, tracker };
}

const generation = (sequence: number, body: string) =>
  `<slot data-aw-page-render="g" data-aw-page-sequence="${sequence}">${body}</slot>`;

it("sends the root element when content goes straight into it, as a server page's first frame does", () => {
  // Before 2026-11-22 only the numbered elements inside the root were regions, so the page the
  // value slot put into <main> reached the browser only when the document ended.
  const { page, tracker } = numberedRoot();
  page(() => generation(1, '<h2>Available</h2>'));

  const regions = tracker.changes();
  expect(regions.map((region) => region.id)).toEqual(['[0']);
  expect(regions[0]!.html).toContain('<!--[1v:0--><slot data-aw-page-render="g"');
});

it("leaves a progressive page's later generations to its source delta", () => {
  const { main, page, tracker } = numberedRoot();
  let html = generation(1, '<p>Loading</p>');
  page(() => html);
  tracker.changes();

  const before = html;
  html = generation(2, '<p>Ready</p>');
  // Its own regions travel in the delta; resending the root would replace what the user typed.
  expect(tracker.changes([{ before, after: html }])).toEqual([]);
  // Anything else that changed is still sent.
  const previous = html;
  html = generation(3, '<p>Done</p>');
  main.children.push(new TestElement('footer'));
  expect(tracker.changes([{ before: previous, after: html }]).map((region) => region.id)).toEqual(['[0']);
});

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(document, 'currentScript');
  Reflect.deleteProperty(globalThis, '__awS');
});

/** Runs the bootstrap, then `__awS(root, ids)` as the chunk's script calls it. */
function patch(ids: string[]): void {
  const bootstrap = streamBootstrap(undefined);
  new Function(bootstrap.slice(bootstrap.indexOf('>') + 1, -'</script>'.length))();
  // `__awS` reads the delta just before the script that calls it.
  const caller = document.body.lastElementChild;
  Object.defineProperty(document, 'currentScript', { configurable: true, get: () => caller });
  (globalThis as unknown as { __awS(root: string, ids: string[]): void }).__awS('app', ids);
}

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
  patch([]);

  expect(document.querySelector('article')?.textContent).toBe('Summary ready');
  expect(document.querySelector('input')).toBe(input);
  expect(document.querySelector('[data-aw-page-render]')?.getAttribute('data-aw-page-sequence')).toBe('2');
});

it('replaces a numbered region with its template, marker and all, before the program mounts', () => {
  document.body.innerHTML = '<input><!--[0--><main><p>Loading</p></main>'
    + '<template data-aw-region="[0"><!--[0--><main><p>Ready</p></main></template><script></script>';
  const input = document.querySelector('input')!;
  patch(['[0']);

  expect(document.querySelectorAll('main')).toHaveLength(1);
  expect(document.querySelector('main')?.textContent).toBe('Ready');
  // The marker came back with it, so a later chunk finds the region again.
  expect(document.querySelector('main')?.previousSibling?.nodeValue).toBe('[0');
  expect(document.querySelector('template')).toBeNull();
  expect(document.querySelector('input')).toBe(input);
});

/**
 * A region's `<template>` holding its marker and `tag` with `text`, built with the DOM: the test
 * DOM drops table elements a `<template>`'s HTML holds, where a browser keeps them.
 */
function tableRegion(id: string, tags: readonly string[], text: string): void {
  const template = document.createElement('template');
  template.setAttribute('data-aw-region', id);
  let parent: Node = template.content;
  parent.appendChild(document.createComment(id));
  for (const tag of tags) parent = parent.appendChild(document.createElement(tag));
  parent.appendChild(document.createTextNode(text));
  document.body.insertBefore(template, document.querySelector('script'));
}

it('replaces a first row straight in a table, not the `<tbody>` the parser put it in', () => {
  // The parser keeps the marker in the `<table>` and opens a `<tbody>` for both rows, so the element
  // after it is the wrapper: replacing that lost the static row (a review of `2a05c3dc`).
  document.body.innerHTML = '<table><!--[0--><tr><td>Loading</td></tr><tr><td><input></td></tr></table><script></script>';
  tableRegion('[0', ['tr', 'td'], 'Ready');
  const input = document.querySelector('input')!;
  expect(document.querySelector('table')!.firstChild!.nextSibling!.nodeName).toBe('TBODY');
  patch(['[0']);

  expect([...document.querySelectorAll('tr')].map((row) => row.textContent)).toEqual(['Ready', '']);
  expect(document.querySelector('input')).toBe(input);
  expect(document.querySelectorAll('tbody')).toHaveLength(1);
  // The marker came back with the row, so a later chunk finds it again.
  expect(document.querySelector('tr')?.previousSibling?.nodeValue).toBe('[0');
});

it('replaces a `<tbody>` the program made, whose marker carries `^`', () => {
  document.body.innerHTML = '<table><!--[0^--><tbody><tr><td>Loading</td></tr></tbody></table><script></script>';
  tableRegion('[0^', ['tbody', 'tr', 'td'], 'Ready');
  patch(['[0^']);

  expect(document.querySelectorAll('tbody')).toHaveLength(1);
  expect(document.querySelector('tbody')?.textContent).toBe('Ready');
  expect(document.querySelector('tbody')?.previousSibling?.nodeValue).toBe('[0^');
});

const SVG = 'http://www.w3.org/2000/svg';

it('sends a region in an svg inside an `<svg>`, so a template parses it as svg', () => {
  // Parsed bare in a `<template>`, a `<g>` is an HTML element, which draws nothing (a review of
  // `fb3e5f2d`). The region's HTML starts with its number, so an element first is the wrapper.
  const ids = new WeakMap<object, string>();
  const root = new TestElement('svg', SVG);
  const group = new TestElement('g', SVG);
  root.children.push(group);
  ids.set(group, '1');
  const tracker = new RegionTracker(root, (node) => writeCreations(ids, () => node.toString(true)), (node) => ids.get(node));
  group.children.push(new TestElement('circle', SVG));
  expect(tracker.changes()).toEqual([{ id: '[1', html: '<svg><!--[1--><g><circle></circle></g></svg>' }]);
});

it('fills a region inside an svg with svg elements, before the program mounts', () => {
  document.body.innerHTML = '<svg><!--[1--><g><circle r="1"></circle></g></svg>'
    + '<template data-aw-region="[1"><svg><!--[1--><g><circle r="5"></circle></g></svg></template><script></script>';
  patch(['[1']);

  expect(document.querySelectorAll('svg')).toHaveLength(1);
  expect(document.querySelector('g')?.namespaceURI).toBe(SVG);
  expect(document.querySelector('circle')?.namespaceURI).toBe(SVG);
  expect(document.querySelector('circle')?.getAttribute('r')).toBe('5');
  expect(document.querySelector('g')?.previousSibling?.nodeValue).toBe('[1');
});

it("fills a progressive page's region inside an svg with svg elements, before the program mounts", () => {
  const state = { formatVersion: 1, sources: [{
    sourceId: 'page', contractId: 'aw-fetch/v1:page:1', requestFingerprint: 'page',
    snapshot: { status: 'success', data: { $aw: 'page', version: 1, id: 'p', html: '',
      progress: { id: 'g', sequence: 2, complete: false,
        regions: [{ id: '[2v:1', html: '<svg><!--[2v:1--><g><circle r="5"></circle></g></svg>', sequence: 2 }] } } },
  }] };
  document.body.innerHTML = '<script type="application/aw+json" data-aw-root="app">{"version":1}</script>'
    + generation(1, '<svg><!--[2v:1--><g><circle r="1"></circle></g></svg>')
    + `<script type="application/aw+json" data-aw-delta="app">${JSON.stringify(state)}</script><script></script>`;
  patch([]);

  expect(document.querySelectorAll('svg')).toHaveLength(1);
  expect(document.querySelector('g')?.namespaceURI).toBe(SVG);
  expect(document.querySelector('circle')?.namespaceURI).toBe(SVG);
  expect(document.querySelector('circle')?.getAttribute('r')).toBe('5');
});
