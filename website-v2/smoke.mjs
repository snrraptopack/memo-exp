import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const origin = process.env.SITE_URL ?? 'http://127.0.0.1:4176';
const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(path => path && existsSync(path));
assert.ok(executablePath, 'Set CHROME_PATH to Chrome, Chromium or Edge.');

const home = await fetch(origin);
assert.equal(home.status, 200);
assert.match(await home.text(), /<h1>JavaScript,/);
assert.equal((await fetch(origin + '/docs/missing-guide')).status, 404);

await using browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(10000);
await page.setViewport({ width: 1280, height: 900 });
await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
await page.goto(origin, { waitUntil: 'networkidle2' });
const text = selector => page.$eval(selector, node => node.textContent);
await page.waitForSelector('canvas[data-ready="true"][data-playing="false"]');
await page.click('.motion');
await page.waitForSelector('canvas[data-playing="true"]');
await page.focus('canvas');
await page.keyboard.press('ArrowRight');
await page.keyboard.press('Enter');
await page.waitForSelector('canvas[data-pulse="1"]');
await page.click('.motion');
await page.waitForSelector('canvas[data-playing="false"]');
await page.click('.theme');
assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
await page.click('.theme');

await page.click('#navigation a[href="/#examples"]');
await page.waitForFunction(() => location.hash === '#examples');

async function expectSource(name) {
  const file = await readFile(new URL('./src/samples/' + name + '.auwla', import.meta.url), 'utf8');
  assert.equal(await text('.source code'), file.trimEnd().replaceAll('\r\n', '\n'));
}

await expectSource('Counter');
const button = await page.$('.stage button');
await button.click();
await button.click();
assert.equal(await text('.report'), '2 text nodes updated · 2 / 4');
assert.ok(await button.evaluate(node => node.isConnected), 'The original button should survive both writes');
await page.click('.preview-pane button');
assert.equal(await text('.stage strong'), '0');

await page.click('.choices button:nth-child(2)');
await expectSource('Greeting');
await page.type('.stage input', 'Ama');
assert.equal(await text('.stage h3'), 'Hello, Ama!');
assert.match(await text('.report'), /^1 text node updated/);
await page.click('.choices button:nth-child(3)');
await expectSource('Cart');
await page.click('.stage button');
assert.equal(await text('.report'), '2 text nodes updated · 2 / $24');

await page.keyboard.down('Control');
await page.keyboard.press('k');
await page.keyboard.up('Control');
await page.type('.query input', 'server functions');
await page.waitForSelector('.finder a[href="/docs/server-functions"]');
await Promise.all([
  page.waitForNavigation({ waitUntil: 'networkidle2' }),
  page.click('.finder a[href="/docs/server-functions"]'),
]);
assert.equal(await text('article h1'), 'Server functions');
await page.waitForSelector('.index[open]');

// Follow a guide far down the sidebar while the current article is scrolled.
// Record the first incoming frame too. A settled screenshot misses the jump.
await page.goto(origin + '/docs/getting-started', { waitUntil: 'networkidle2' });
const sidebar = await page.waitForSelector('.index[open]');
const middleware = await page.waitForSelector('.index a[href="/docs/server-middleware"]');
await middleware.evaluate(link => {
  window.scrollTo(0, 1400);
  const menu = link.closest('.index');
  menu.scrollTop += link.getBoundingClientRect().top - 300;
});
const offset = await sidebar.evaluate(node => node.scrollTop);
assert.ok(offset > 0);
const firstFrame = page.evaluate(() => new Promise(resolve => {
  function sample() {
    if (document.querySelector('article h1')?.textContent === 'Middleware') {
      resolve(window.scrollY);
    } else {
      requestAnimationFrame(sample);
    }
  }
  sample();
}));
await middleware.click();
await page.waitForFunction(() => document.querySelector('article h1')?.textContent === 'Middleware');
assert.deepEqual(await sidebar.evaluate(node => [node.isConnected, node.scrollTop]), [true, offset]);
assert.equal(await firstFrame, 0, 'The next guide should open at the top on its first frame');
assert.equal(await text('.index [aria-current="page"]'), 'Middleware');
await page.goBack();
await page.waitForFunction(() => location.pathname === '/docs/getting-started' && window.scrollY === 1400);
await page.click('.outline a[href$="#add-the-files"]');
await page.waitForFunction(() => {
  const target = document.getElementById('add-the-files');
  const y = target.getBoundingClientRect().top;
  return location.hash === '#add-the-files' && y >= document.querySelector('header').offsetHeight && y < 180;
});

await page.setViewport({ width: 390, height: 844 });
await page.waitForSelector('.index:not([open])');
await page.click('.index summary');
await page.waitForSelector('.index[open]');
await page.click('.index a[href="/docs/effects"]');
await page.waitForFunction(() => location.pathname === '/docs/effects' && !document.querySelector('.index').open);
assert.equal(await text('article h1'), 'Effects');
assert.equal(await page.evaluate(() => window.scrollY), 0);
await page.click('.menu');
await page.waitForFunction(() => document.activeElement?.matches('#navigation a'));
await page.keyboard.press('Escape');
assert.equal(await page.$eval('.menu', node => node.getAttribute('aria-expanded')), 'false');

await page.evaluateOnNewDocument(() => {
  HTMLCanvasElement.prototype.getContext = () => null;
});
await page.goto(origin, { waitUntil: 'networkidle2' });
await page.waitForSelector('.still', { visible: true });
await page.waitForSelector('.motion', { hidden: true });
for (const width of [320, 390, 768, 820, 1024, 1440]) {
  await page.setViewport({ width, height: 830 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth), width, 'Overflow at ' + width);
}
assert.deepEqual(errors, []);
console.log('Worker SSR, motion, examples, docs, keyboard, fallback and responsive layouts passed.');
