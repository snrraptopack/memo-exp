/** What somebody who opens the record page waits for and downloads, in a real browser. */
import { gzipSync } from 'node:zlib';
import type { Browser, Page } from 'puppeteer-core';

export interface Visit {
  /** Milliseconds from the start of the visit. */
  readonly shown: number;
  readonly firstClick: number;
  /** Milliseconds from a click on the link until the other record is there. */
  readonly nextPage: number;
  /** Bytes, compressed. */
  readonly html: number;
  readonly scripts: number;
}

/** A phone of the middle kind on a slow mobile network, as Lighthouse has it. */
const PHONE = { latency: 150, bytesPerSecond: (1.6 * 1024 * 1024) / 8, slowdown: 4 };

/**
 * Stands before an app's server and compresses, as a proxy in production does: some of the servers
 * compress and others leave it to a proxy, which on a slow network would be all that is seen.
 */
export function compressing(origin: string) {
  let html = 0;
  let scripts = 0;
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    async fetch(request) {
      const url = new URL(request.url);
      const headers = new Headers(request.headers);
      headers.delete('host');
      headers.set('accept-encoding', 'identity');
      const answer = await fetch(origin + url.pathname + url.search, {
        method: request.method, headers, body: request.body, redirect: 'manual',
      });
      const kept = new Headers(answer.headers);
      kept.delete('content-length');
      kept.delete('transfer-encoding');
      const type = kept.get('content-type') ?? '';
      if (answer.body === null || !/html|javascript|css|json|text/.test(type)) {
        return new Response(answer.body, { status: answer.status, headers: kept });
      }
      const body = gzipSync(new Uint8Array(await answer.arrayBuffer()), { level: 6 });
      if (type.includes('html')) html += body.length;
      if (type.includes('javascript')) scripts += body.length;
      kept.set('content-encoding', 'gzip');
      return new Response(body, { status: answer.status, headers: kept });
    },
  });
  return {
    origin: `http://127.0.0.1:${server.port}`,
    /** What went out since the last time. */
    sent() {
      const bytes = { html, scripts };
      html = scripts = 0;
      return bytes;
    },
    stop: () => server.stop(true),
  };
}

/** Presses the button until it works, and notes when that was. Runs in the page, before its own scripts. */
export function pressUntilItWorks(): void {
  const state = window as unknown as { firstClick?: number };
  const press = () => {
    const button = document.getElementById('count');
    if (button !== null && /[1-9]/.test(button.textContent ?? '')) {
      state.firstClick = performance.timeOrigin + performance.now();
      return;
    }
    button?.click();
    setTimeout(press, 0);
  };
  press();
}

/** When the button first worked, by the clock. */
export async function firstClickOf(page: Page, timeout = 60_000): Promise<number> {
  const handle = await page.waitForFunction(() => (window as unknown as { firstClick?: number }).firstClick, { timeout, polling: 20 });
  return await handle.jsonValue() as number;
}

export async function visit(browser: Browser, proxy: ReturnType<typeof compressing>, onPhone: boolean): Promise<Visit> {
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(String(error)));
    if (onPhone) {
      const session = await page.createCDPSession();
      await session.send('Network.emulateNetworkConditions', {
        offline: false, latency: PHONE.latency, downloadThroughput: PHONE.bytesPerSecond, uploadThroughput: PHONE.bytesPerSecond / 2,
      });
      await session.send('Emulation.setCPUThrottlingRate', { rate: PHONE.slowdown });
    }
    await page.evaluateOnNewDocument(pressUntilItWorks);
    proxy.sent();
    await page.goto(`${proxy.origin}/records/one`, { waitUntil: 'networkidle0', timeout: 60_000 });
    const firstClick = await firstClickOf(page) - await page.evaluate(() => performance.timeOrigin);
    const bytes = proxy.sent();
    const shown = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0);

    // The link goes to the other record without loading a new document.
    const nextPage = await page.evaluate(async () => {
      const serial = document.getElementById('serial')!.textContent;
      const started = performance.now();
      document.getElementById('next')!.click();
      while (document.getElementById('serial')?.textContent === serial || !document.querySelector('p')?.textContent?.includes('two')) {
        if (performance.now() - started > 20_000) throw new Error('The next record never came');
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      return performance.now() - started;
    });
    if (failures.length > 0) throw new Error(`The page failed: ${failures[0]}`);
    return { shown, firstClick, nextPage, ...bytes };
  } finally {
    await context.close();
  }
}
