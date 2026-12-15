/**
 * Streamed regions in a table, in a real browser: how the parser places a region's marker and
 * element there is what the patch must follow, and the test DOM does not parse a `<template>`'s
 * table elements as a browser does. Both readers are covered: the stream bootstrap before the
 * program mounts (`server/src/stream-regions.ts`, `swap`) and a mounted page's updater
 * (`runtime/src/page-regions.ts`). Found by a review of `2a05c3dc`.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import { streamBootstrap } from '../packages/server/src/stream-regions';
import { browserExecutable, closeBrowser } from '../test-support/browser';

const executable = browserExecutable();
let browser: Browser | undefined;
let updater = '';

beforeAll(async () => {
  if (executable === null) return;
  // The mounted page's updater, as the browser runs it.
  const folder = await mkdtemp(resolve(tmpdir(), 'auwla-table-regions-'));
  const entry = resolve(folder, 'entry.ts');
  const source = resolve(import.meta.dirname, '../packages/runtime/src/page-regions.ts').replaceAll('\\', '/');
  await writeFile(entry, `import { updatePageRegions } from '${source}'; (globalThis as any).updatePageRegions = updatePageRegions;`);
  const built = await Bun.build({ entrypoints: [entry], format: 'iife' });
  updater = await built.outputs[0]!.text();
  await rm(folder, { recursive: true, force: true });
  browser = await puppeteer.launch({ executablePath: executable, headless: true });
});

afterAll(async () => {
  if (browser !== undefined) await closeBrowser(browser);
});

/** A page with `body`, the stream bootstrap, and `typed` written into its input. */
async function pageWith(body: string, typed: string | null): Promise<Page> {
  const page = await browser!.newPage();
  await page.setContent(`<!doctype html><body>${body}${streamBootstrap(undefined)}</body>`);
  await page.addScriptTag({ content: updater });
  if (typed !== null) await page.type('input', typed);
  await page.evaluate(() => { (window as unknown as { kept: Element | null }).kept = document.querySelector('input'); });
  return page;
}

/** The stream's patch for region `id`, its `<template>` holding `html`, before the program mounts. */
async function streamPatch(page: Page, id: string, html: string): Promise<void> {
  await page.evaluate((id, html) => {
    const template = document.createElement('template');
    template.setAttribute('data-aw-region', id);
    template.innerHTML = html;
    document.body.append(template);
    (window as unknown as { __awS(root: string, ids: string[]): void }).__awS('app', [id]);
  }, id, html);
}

/** A mounted page's update for region `id` with `html`. */
async function pageUpdate(page: Page, id: string, html: string): Promise<void> {
  await page.evaluate((id, html) => {
    const update = (window as unknown as { updatePageRegions(root: Element, previous: unknown, next: unknown): void }).updatePageRegions;
    update(document.querySelector('#page')!,
      { progress: { id: 'g', sequence: 1, complete: false, regions: [] } },
      { progress: { id: 'g', sequence: 2, complete: false, regions: [{ id, html, sequence: 2 }] } });
  }, id, html);
}

/** The table's rows' text, its `<tbody>` count, whether the input is the one typed in, and its value. */
function tableState(page: Page) {
  return page.evaluate(() => ({
    rows: [...document.querySelectorAll('tr')].map((row) => row.textContent),
    bodies: document.querySelectorAll('tbody').length,
    kept: document.querySelector('input') === (window as unknown as { kept: Element | null }).kept,
    value: document.querySelector('input')?.value ?? null,
    before: document.querySelector('tr')?.previousSibling?.nodeValue ?? null,
  }));
}

const ROWS = '<div id="page"><table><!--[0--><tr><td>Loading</td></tr><tr><td><input></td></tr></table></div>';
const MADE = '<div id="page"><table><!--[0^--><tbody><tr><td>Loading</td></tr></tbody></table></div>';

for (const [name, apply] of [['the stream bootstrap', streamPatch], ["a mounted page's updater", pageUpdate]] as const) {
  it.skipIf(executable === null)(`${name} replaces a first row straight in a table, keeping the rows after it`, async () => {
    // The parser opens a `<tbody>` after the marker for both rows: replacing that lost the static
    // row and what was typed in it.
    const page = await pageWith(ROWS, 'typed');
    await apply(page, '[0', '<!--[0--><tr><td>Ready</td></tr>');
    expect(await tableState(page)).toEqual({ rows: ['Ready', ''], bodies: 1, kept: true, value: 'typed', before: '[0' });
    await page.close();
  });

  it.skipIf(executable === null)(`${name} replaces a \`<tbody>\` the program made, numbered with \`^\``, async () => {
    const page = await pageWith(MADE, null);
    await apply(page, '[0^', '<!--[0^--><tbody><tr><td>Ready</td></tr></tbody>');
    expect(await tableState(page)).toEqual({ rows: ['Ready'], bodies: 1, kept: true, value: null, before: null });
    await page.close();
  });
}
