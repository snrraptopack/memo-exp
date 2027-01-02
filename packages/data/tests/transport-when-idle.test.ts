/**
 * The code that sends requests comes by itself once the page has loaded, so the first request after a click doesn't wait for
 * it. Each test file runs in a process of its own (`--isolate`), so nothing has loaded that code before.
 */
import { afterAll, expect, it, mock } from 'bun:test';
import { Window } from 'happy-dom';
import { waitFor } from '../../../test-support/helpers';

const page = new Window({ url: 'https://app.test/' });
const before = { window: globalThis.window, document: globalThis.document };
let loads = 0;

mock.module('../src/lazy-transport', () => {
  loads++;
  return {};
});

afterAll(async () => {
  Object.assign(globalThis, before);
  await page.happyDOM.close();
});

it('loads the transport after the page, and not with it', async () => {
  let state = 'interactive';
  Object.defineProperty(page.document, 'readyState', { get: () => state });
  Object.assign(globalThis, { window: page, document: page.document });
  await import('../src/resource');
  await new Promise((resolve) => { setTimeout(resolve, 250); });
  expect(loads).toBe(0);

  state = 'complete';
  page.dispatchEvent(new page.Event('load'));
  await waitFor(() => expect(loads).toBe(1));
});
