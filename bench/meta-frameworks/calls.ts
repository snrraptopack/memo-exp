/**
 * The request each app's own client sends for a server function. Every framework has a format of its
 * own, and some name a function by an id made at build time. So the app's page is opened in a
 * browser, its buttons are pressed, and what goes out is what is measured.
 */
import puppeteer, { type Browser } from 'puppeteer-core';
import { browserExecutable, closeBrowser } from '../../test-support/browser';
import type { LoadRequest } from '../server/load';

export const CALLS = ['read', 'write'] as const;
export type Call = (typeof CALLS)[number];

/** What the page shows once its function has answered. */
const SHOWN: Readonly<Record<Call, string>> = {
  read: JSON.stringify({ id: '42', name: 'User 42', admin: false }),
  write: JSON.stringify({ id: 1, text: 'Buy milk' }),
};

/**
 * Not repeated: what belongs to a connection, and the encodings a browser takes. A server in
 * production leaves compression to its proxy, and some here would do it themselves.
 */
const LEFT_OUT = new Set(['host', 'connection', 'content-length', 'accept-encoding']);

export async function openBrowser(): Promise<Browser> {
  const executablePath = browserExecutable();
  if (executablePath === null) throw new Error('No Chrome, Chromium or Edge found: set AUWLA_CHROME_PATH');
  return puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
}

export { closeBrowser };

export async function callsOf(browser: Browser, name: string, origin: string): Promise<Record<Call, LoadRequest>> {
  const calls: Partial<Record<Call, LoadRequest>> = {};
  for (const call of CALLS) {
    const page = await browser.newPage();
    try {
      await page.goto(origin, { waitUntil: 'networkidle0' });
      const sent = page.waitForRequest((request) => ['fetch', 'xhr'].includes(request.resourceType()), { timeout: 10_000 });
      await page.click(`#${call}`);
      const request = await sent;
      await page.waitForFunction((shown) => document.querySelector('#out')?.textContent === shown, { timeout: 10_000 }, SHOWN[call])
        .catch(() => { throw new Error(`${name}: its page didn't show what \`${call}\` answered`); });

      const url = new URL(request.url());
      const body = request.postData() ?? (request.hasPostData() ? await request.fetchPostData() : undefined);
      calls[call] = {
        method: request.method(),
        path: url.pathname + url.search,
        headers: Object.fromEntries(Object.entries(request.headers()).filter(([header]) => !LEFT_OUT.has(header) && !header.startsWith(':'))),
        ...(body === undefined ? {} : { body }),
      };
    } finally {
      await page.close();
    }
  }
  return calls as Record<Call, LoadRequest>;
}

/** The same request for a server on another port: its `Origin` and `Referer` say where it runs. */
export function movedTo(request: LoadRequest, from: string, to: string): LoadRequest {
  const headers = Object.fromEntries(Object.entries(request.headers ?? {}).map(([name, value]) => [name, value.replaceAll(from, to)]));
  return { ...request, headers };
}
