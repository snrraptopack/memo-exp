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
assert.match(await home.text(), /<h1\b[^>]*>JavaScript,/);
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
async function expectSourceLines(selector) {
  const lines = await page.$$eval(selector, nodes => nodes.map(node => getComputedStyle(node).whiteSpace));
  assert.ok(lines.length > 0, 'Expected code at ' + selector);
  for (const whiteSpace of lines) {
    assert.equal(whiteSpace, 'pre', selector + ' should preserve line breaks without wrapping');
  }
  assert.equal(await page.evaluate(() => document.body.scrollWidth), page.viewport().width);
}
await page.waitForSelector('canvas[data-ready="true"][data-playing="false"]');
assert.equal(await page.$eval('.spread', node => getComputedStyle(node).display), 'grid');
assert.equal(await page.$eval('.hero', node => node.querySelectorAll('output').length), 0);
assert.equal(await page.$eval('.stage section', node => getComputedStyle(node).display), 'grid');
const scrollHero = fraction => page.$eval('.sculpture', (figure, amount) => {
  window.scrollBy(0, figure.getBoundingClientRect().top + figure.clientHeight * amount - document.querySelector('header').offsetHeight);
}, fraction);
await scrollHero(.15);
assert.equal(await page.$('canvas[data-form="code"]'), null);
await page.click('.motion');
await page.waitForSelector('canvas[data-playing="true"]');
await page.waitForSelector('canvas[data-form="code"]');
await scrollHero(.29);
await page.waitForSelector('canvas[data-form="bolt"]');
await scrollHero(.41);
await page.waitForSelector('canvas[data-form="mark"]');
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForSelector('canvas[data-form="knot"]');
await page.focus('canvas');
await page.keyboard.press('ArrowRight');
await page.keyboard.press('Enter');
await page.waitForSelector('canvas[data-pulse="1"]');
await page.click('.motion');
await page.waitForSelector('canvas[data-playing="false"]');
await page.click('.forms button:nth-child(3)');
await page.waitForSelector('canvas[data-form="bolt"][data-playing="false"]');
await page.click('.forms button:first-child');
await page.waitForSelector('canvas[data-form="knot"]');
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
const burst = await button.evaluate(async node => {
  for (let i = 0; i < 40; i++) {
    node.click();
    // Let the counter and its text observer flush between clicks.
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  return Array.from(node.parentElement.querySelectorAll('strong'), number => ({
    text: number.textContent, highlights: number.getAnimations().length,
  }));
});
assert.deepEqual(burst, [{ text: '42', highlights: 1 }, { text: '84', highlights: 1 }]);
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

const snippets = () => page.$$eval('article pre code', nodes => nodes.map(node => node.textContent));
const desktopSource = await snippets();
const codeSize = () => page.$eval('article pre code', code => parseFloat(getComputedStyle(code).fontSize));
const desktopSize = await codeSize();
for (const width of [320, 375, 430, 768]) {
  await page.setViewport({ width, height: 844 });
  await expectSourceLines('article pre code');
  assert.ok(await codeSize() < desktopSize);
  assert.ok(await page.$$eval('.docs-code-bar', bars => bars.every(bar => bar.scrollWidth <= bar.clientWidth)));
  assert.deepEqual(await snippets(), desktopSource);
  if (width === 375) {
    const blocks = await page.$$eval('article pre', nodes => nodes.map(pre => ({
      columns: Math.max(...pre.textContent.split('\n').map(line => line.length)),
      fits: pre.scrollWidth <= pre.clientWidth,
      overflow: getComputedStyle(pre).overflowX,
    })));
    assert.ok(blocks.some(block => block.columns >= 40 && block.fits), 'A medium line should fit naturally');
    assert.ok(blocks.some(block => !block.fits && block.overflow === 'auto'), 'Long lines scroll inside the block');
  }
}
await page.setViewport({ width: 390, height: 844 });
await page.waitForSelector('.index:not([open])');
const nextGuide = '.article nav a[rel="next"]';
const previousGuide = '.article nav a[rel="prev"]';
const nextPath = await page.$eval(nextGuide, link => link.pathname);
const previousBox = await (await page.$(previousGuide)).boundingBox();
const nextBox = await (await page.$(nextGuide)).boundingBox();
assert.ok(previousBox.height >= 44 && nextBox.height >= 44);
assert.ok(nextBox.y >= previousBox.y + previousBox.height, 'Phone reading links should stack');
await page.click(nextGuide);
await page.waitForFunction(path => location.pathname === path && window.scrollY === 0, {}, nextPath);
await page.click(previousGuide);
await page.waitForFunction(() => location.pathname === '/docs/getting-started' && window.scrollY === 0);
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

assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
  .some(entry => /\/(compiler\.worker|host)-/.test(entry.name))), false);
await page.setViewport({ width: 1489, height: 844 });
await page.click('#navigation a[href="/compiler"]');
const ready = () => page.waitForSelector('.lc-run [data-status="Ready"]');
const preview = async () => (await page.waitForSelector('.lc-output iframe')).contentFrame();
const values = () => page.$$eval('.lc-grid strong', nodes => nodes.map(node => node.textContent));
async function clickPreview(report) {
  await (await preview()).click('button');
  await page.waitForFunction(next => document.querySelector('.lc-live span').textContent === next, {}, report);
}
await ready();
assert.equal(await page.$eval('iframe', frame => frame.sandbox.value), 'allow-scripts');
assert.deepEqual(await values(), ['2', '4', '4', '8']);
await clickPreview('4 outputs updated');
assert.deepEqual(await values(), ['3', '6', '9', '15']);
const size = selector => page.$eval(selector, node => [node.clientWidth, node.clientHeight]);
const [editorWidth, editorHeight] = await size('.lc-code');
assert.ok(editorWidth >= 720 && editorHeight >= 650);
assert.deepEqual(await size('body'), [1489, 844]);
const originalFrame = await page.$('.lc-output iframe');
for (const [bar, content] of [['tabs', 'code'], ['deps', 'map'], ['live', 'output']]) {
  const toggle = '.lc-' + bar + ' .lc-expand';
  await page.click(toggle);
  assert.deepEqual(await size('.lc-' + content), [1489, editorHeight]);
  await page.click(toggle);
}
assert.ok(await originalFrame.evaluate(frame => frame.isConnected));
assert.deepEqual(await values(), ['3', '6', '9', '15']);
const divider = await (await page.$('.lc-columns')).boundingBox();
await page.mouse.move(divider.x + 3, divider.y + 100);
await page.mouse.down();
await page.mouse.move(divider.x + 150, divider.y + 100, { steps: 6 });
await page.mouse.up();
assert.ok((await size('.lc-code'))[0] > editorWidth + 130);
await page.focus('.lc-columns');
await page.keyboard.press('Enter');
assert.equal((await size('.lc-code'))[0], editorWidth);
const previewHeight = (await size('.lc-output'))[1];
await page.focus('.lc-rows');
await page.keyboard.press('ArrowUp');
assert.ok((await size('.lc-output'))[1] > previewHeight);
await page.keyboard.press('Enter');
assert.equal((await size('.lc-output'))[1], previewHeight);
await page.click('.lc-tabs button:nth-child(2)');
assert.match(await text('.cm-content'), /@auwla\/runtime/);
await page.click('.lc-grid button[data-kind="State"]');
await page.waitForFunction(() => window.getSelection().toString() === 'count');

async function replaceSource(source) {
  await page.focus('.cm-content');
  await page.keyboard.down('Control');
  await page.keyboard.press('a');
  await page.keyboard.up('Control');
  await page.keyboard.sendCharacter(source);
  await page.waitForSelector('[data-status="Edited"]');
  assert.equal(await page.$('iframe'), null);
  await page.keyboard.down('Control');
  await page.keyboard.press('Enter');
  await page.keyboard.up('Control');
}
await replaceSource('export function App( {');
await page.waitForSelector('.lc-error');
assert.ok((await text('.lc-error')).length > 0);
await replaceSource(`export function App() {
  let a = 3;
  const b = a * 3;
  return <section><output id="a">{a}</output><output id="b">{b}</output>
    <button onClick={() => a++}>Next</button></section>;
}`);
await ready();
assert.equal(await page.$$eval('.lc-grid path', paths => paths.length), 1);
assert.deepEqual(await values(), ['3', '9']);
await clickPreview('2 outputs updated');
assert.deepEqual(await values(), ['4', '12']);
await page.click('.lc-reset');
await ready();
assert.deepEqual(await values(), ['2', '4', '4', '8']);
// Once the compiler is running, every bundled example works without a server.
const compiler = page.workers().find(worker => worker.url().includes('compiler.worker'));
assert.ok(compiler);
await page.setOfflineMode(true);
async function createFile(kind, name) {
  await page.click(`[aria-label="New ${kind}"]`);
  await page.type('#lc-name', name);
  await page.keyboard.press('Enter');
  await page.waitForSelector('.lc-dialog', { hidden: true });
}
const file = name => page.click(`.lc-documents [title="${name}"]`);
await createFile('component', 'ui/Card');
assert.match(await text('.cm-content'), /export function Card/);
await page.click('.lc-play');
await ready();
const card = await preview();
assert.equal(await card.$eval('button:last-child', button => getComputedStyle(button).borderRadius), '24px');
await card.click('button:last-child');
assert.match(await card.$eval('button:last-child', button => button.textContent), /Card · 1/);
await page.click('.lc-tabs button:nth-child(2)');
assert.match(await text('.cm-content'), /Card\.auwla#Card/);
await file('App.tsx');
assert.match(await text('.cm-content'), /App\.tsx#App/);
await page.click('.lc-grid button[title^="ui/Card.auwla"]');
await page.waitForFunction(() => window.getSelection().toString() === 'clicks');
await createFile('file', 'steps.ts');
await replaceSource('export const step: number = 3;');
await ready();
await file('ui/Card.auwla');
await replaceSource(`import { step } from "../steps";
export function Card() {
  let clicks = 1;
  return <button onClick={() => clicks += step}>"Card · {clicks}"</button>;
}`);
await ready();
const editedCard = await preview();
await editedCard.click('button:last-child');
assert.match(await editedCard.$eval('button:last-child', button => button.textContent), /Card · 4/);
await file('steps.ts');
await replaceSource('export const step = ;');
await page.waitForSelector('.lc-error');
assert.match(await text('.lc-error'), /steps.ts/);
await file('App.tsx');
await page.click('.lc-play');
await page.waitForSelector('.lc-error');
assert.equal(await text('.lc-documents [aria-pressed=true]'), 'steps.ts');
await page.focus('.cm-content');
await page.keyboard.down('Control');
await page.keyboard.press('z');
await page.keyboard.up('Control');
await page.click('.lc-play');
await ready();
assert.match(await text('.cm-content'), /number = 3/);
await page.setViewport({ width: 320, height: 844 });
await page.click('.choices button:nth-child(2)');
await ready();
assert.ok(page.workers().includes(compiler));
await expectSourceLines('.cm-content');
await page.click('.lc-play');
await ready();
await clickPreview('4 outputs updated');
assert.deepEqual(await values(), ['12', '3', '36', '5', '31']);
await page.click('.lc-grid button[data-kind="State"]');
await page.waitForFunction(() => window.getSelection().toString() === 'quantity');
await page.click('.lc-results');
assert.deepEqual(await values(), ['12', '3', '36', '5', '31']);
for (const width of [320, 390, 768, 1024, 1440]) {
  await page.setViewport({ width, height: 844 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth), width);
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), 844);
  assert.ok(await page.$eval('.lc-map', map => map.scrollWidth <= map.clientWidth && map.scrollHeight <= map.clientHeight));
}
await page.click('.choices button:last-child');
await ready();
await clickPreview('1 output updated');
assert.deepEqual(await values(), ['9', '10', 'false', 'Keep going']);
await clickPreview('3 outputs updated');
assert.deepEqual(await values(), ['10', '10', 'true', 'Done']);
assert.equal(await (await preview()).$eval('#label', node => getComputedStyle(node).borderStyle), 'dashed');
await page.click('.lc-grid button[data-kind="State"]');
await page.waitForFunction(() => window.getSelection().toString() === 'score');
assert.equal(await text('.lc-documents [aria-pressed=true]'), 'Score.auwla');
await page.click('.choices button:first-child');
await page.waitForSelector('[data-status="Edited"]');
assert.equal(await page.$('.lc-output iframe'), null);
assert.match(await text('.cm-content'), /number = 3/);
await file('ui/Card.auwla');
assert.match(await text('.cm-content'), /clicks \+= step/);
page.once('dialog', dialog => dialog.accept());
await page.click('.lc-delete');
await page.waitForSelector('.lc-documents [title="ui/Card.auwla"]', { hidden: true });
await page.click('.lc-play');
await ready();
assert.deepEqual(await values(), ['2', '4', '4', '8']);
assert.ok(page.workers().includes(compiler));
await page.setOfflineMode(false);
await page.click('.lc-docs');
await page.waitForSelector('.lc-workspace', { hidden: true });
await page.waitForSelector('#navigation a[href="/compiler"]');
assert.equal(await page.$('iframe'), null);
assert.ok(!page.workers().includes(compiler));

await page.evaluateOnNewDocument(() => {
  HTMLCanvasElement.prototype.getContext = () => null;
});
await page.goto(origin, { waitUntil: 'networkidle2' });
await page.waitForSelector('.still', { visible: true });
await page.waitForSelector('.motion', { hidden: true });
for (const width of [320, 390, 768, 820, 1024, 1440]) {
  await page.setViewport({ width, height: 830 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth), width, 'Overflow at ' + width);
  if (width <= 800) await expectSourceLines('.source pre code');
}
assert.deepEqual(errors, []);
console.log('Worker SSR, motion, examples, docs, Living Compiler, keyboard, fallback and responsive layouts passed.');
