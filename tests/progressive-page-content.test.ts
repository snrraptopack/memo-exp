/**
 * A progressive server page in a compiled child site (`render-value.ts`, `mountPage`). These ran
 * on the old compiler's content region until it went (2026-11-18).
 */
import { afterEach, expect, it } from 'bun:test';
import { acceptPageContent, type PageContent } from '../packages/runtime/src/page-content';
import { createValueSlot } from '../packages/runtime/src/render-value';
import { registerEntity, unregisterSubtree } from '../packages/runtime/src/kernel';
import { adoptRoot } from '../packages/runtime/src/adoption';

afterEach(() => { unregisterSubtree('one'); unregisterSubtree('two'); document.body.replaceChildren(); });
// A compiled page's regions are its numbered elements (`server/src/stream-regions.ts`).
const shell = '<div><h1>Static</h1><input value="initial"><!--[1--><section><i>Summary loading</i></section><!--[2--><aside><i>Notes loading</i></aside></div>';
function value(sequence: number, regions: NonNullable<PageContent['progress']>['regions'] = [], complete = false, generation = 'first'): PageContent {
  return acceptPageContent({ $aw: 'page', version: 1, id: 'board', html: shell, progress: { id: generation, sequence, complete, regions } });
}

/** A host element with a compiled child site owned by `id`. */
function site(id = 'one') {
  const host = document.createElement('main');
  const text = document.createTextNode('');
  host.append(text);
  document.body.append(host);
  const entity = { id, parent: null, render() {} };
  registerEntity(entity);
  return { host, slot: createValueSlot(text, { id, entity, batch: null }) };
}

it('fills only ready regions and retains static nodes, typed input and sibling loading UI', () => {
  const { host, slot } = site();
  slot.write(value(1));
  const heading = host.querySelector('h1'), input = host.querySelector('input')!;
  input.value = 'unsaved';
  input.focus();
  const summary = { id: '[1', html: '<!--[1--><section><p>Summary ready 🌍</p></section>', sequence: 2 };
  slot.write(value(2, [summary]));
  expect(host.querySelector('section')?.textContent).toBe('Summary ready 🌍');
  expect(host.querySelector('aside')?.textContent).toBe('Notes loading');
  expect(host.querySelector('h1')).toBe(heading);
  expect(host.querySelector('input')).toBe(input);
  expect(input.value).toBe('unsaved');
  expect(document.activeElement).toBe(input);
  slot.write(value(4, [summary, { id: '[2', html: '<!--[2--><aside><p>Notes ready</p></aside>', sequence: 3 }], true));
  expect(host.querySelector('aside')?.textContent).toBe('Notes ready');
  expect(host.querySelector('input')).toBe(input);
  slot.dispose();
  expect(host.querySelector('div')).toBeNull();
});

it('scopes equal region numbers to their own mounted page and handles skipped frames', () => {
  const one = site('one'), two = site('two');
  one.slot.write(value(1));
  two.slot.write(value(1));
  one.slot.write(value(3, [
    { id: '[1', html: '<!--[1--><section><p>Ready</p></section>', sequence: 2 },
    { id: '[2', html: '<!--[2--><aside><p>Done</p></aside>', sequence: 3 },
  ], true));
  expect(one.host.querySelector('aside')?.textContent).toBe('Done');
  expect(two.host.querySelector('aside')?.textContent).toBe('Notes loading');
  one.slot.dispose();
  two.slot.dispose();
});

it('fills numbered regions, as a compiled page sends them, again and again', () => {
  // A compiled page's regions are its numbered elements (`server/src/stream-regions.ts`): a
  // region's id is its marker's data, and its HTML the marker and the element. Before 2026-12-12
  // only marker ranges were found, so a mounted page never filled in.
  const numbered = '<div><h1>Static</h1><input value="initial"><!--[1--><section><i>Summary loading</i></section>'
    + '<!--[2--><aside><i>Notes loading</i></aside></div>';
  const at = (sequence: number, regions: NonNullable<PageContent['progress']>['regions'], complete = false) =>
    acceptPageContent({ $aw: 'page', version: 1, id: 'board', html: numbered, progress: { id: 'first', sequence, complete, regions } });
  const { host, slot } = site();
  slot.write(at(1, []));
  const input = host.querySelector('input')!;
  input.value = 'unsaved';
  const summary = { id: '[1', html: '<!--[1--><section><p>Summary ready</p></section>', sequence: 2 };
  slot.write(at(2, [summary]));
  expect(host.querySelector('section')?.textContent).toBe('Summary ready');
  expect(host.querySelector('aside')?.textContent).toBe('Notes loading');
  expect(host.querySelector('input')).toBe(input);
  expect(input.value).toBe('unsaved');
  // The marker comes back with the region, so a later frame finds it again.
  slot.write(at(4, [summary, { id: '[2', html: '<!--[2--><aside>Notes ready</aside>', sequence: 3 },
    { id: '[1', html: '<!--[1--><section>Summary final</section>', sequence: 4 }], true));
  expect(host.querySelector('aside')?.textContent).toBe('Notes ready');
  expect(host.querySelector('section')?.textContent).toBe('Summary final');
  expect(host.querySelectorAll('section')).toHaveLength(1);
  slot.dispose();
});

it('fills a region inside an svg with svg elements', () => {
  // The server sends an svg region's HTML in an `<svg>` (`server/src/stream-regions.ts`): parsed
  // bare in a `<template>`, `<g>` is an HTML element, which draws nothing (a review of `fb3e5f2d`).
  const drawing = '<div><svg><!--[1--><g><circle r="1"></circle></g></svg></div>';
  const at = (sequence: number, regions: NonNullable<PageContent['progress']>['regions']) =>
    acceptPageContent({ $aw: 'page', version: 1, id: 'board', html: drawing, progress: { id: 'first', sequence, complete: false, regions } });
  const { host, slot } = site();
  slot.write(at(1, []));
  slot.write(at(2, [{ id: '[1', html: '<svg><!--[1--><g><circle r="5"></circle></g></svg>', sequence: 2 }]));
  const svg = 'http://www.w3.org/2000/svg';
  expect(host.querySelectorAll('svg')).toHaveLength(1);
  expect(host.querySelector('g')?.namespaceURI).toBe(svg);
  expect(host.querySelector('circle')?.namespaceURI).toBe(svg);
  expect(host.querySelector('circle')?.getAttribute('r')).toBe('5');
  expect(host.querySelector('g')?.previousSibling?.nodeValue).toBe('[1');
  slot.dispose();
});

it("adopts the server's page element, so what the user typed in it survives hydration", () => {
  // As the server numbers it (`content-region.ts`): the slot's region takes 0 and the page's HTML
  // 0v:0. The [0] inside is the page's own render's number, which the program's must not meet.
  // Before 2026-11-22 the page was not numbered: adoption dropped it and parsed the HTML again.
  const page = '<div data-aw-page-render="first"><input value="initial"><!--[0--><b>own</b></div>';
  document.body.innerHTML = `<main><!--open--><!--aw:page--><!--[0v:0-->${page}<!--end--></main>`;
  const host = document.querySelector('main')!;
  const [open, end] = [host.firstChild!, host.lastChild!];
  const serverPage = host.querySelector('div')!, input = host.querySelector('input')!;
  input.value = 'typed';
  const entity = { id: 'one', parent: null, render() {} };
  registerEntity(entity);
  const mismatches: unknown[] = [];

  const fragment = adoptRoot(open, end, () => {
    const fragment = document.createDocumentFragment();
    const text = document.createTextNode('');
    fragment.append(text);
    createValueSlot(text, { id: 'one', entity, batch: null })
      .write(acceptPageContent({ $aw: 'page', version: 1, id: 'board', html: page, progress: { id: 'first', sequence: 1, complete: false, regions: [] } }));
    return fragment;
  }, (error) => mismatches.push(error));
  host.append(fragment);

  expect(mismatches).toEqual([]);
  expect(host.querySelector('div')).toBe(serverPage);
  expect(host.querySelector('input')).toBe(input);
  expect(input.value).toBe('typed');
  expect(host.querySelector('b')?.previousSibling?.nodeValue).toBe('[0');
});

it('keeps a committed page until a replacement generation completes', () => {
  const { host, slot } = site();
  slot.write(value(1, [], true));
  const original = host.querySelector('div');
  slot.write(value(1, [], false, 'replacement'));
  expect(host.querySelector('div')).toBe(original);
  slot.write(acceptPageContent({ ...value(2, [], true, 'replacement'), html: '<div><h1>Replacement ready</h1></div>' }));
  expect(host.querySelector('div') === original).toBe(false);
  expect(host.textContent).toBe('Replacement ready');
  slot.dispose();
});
