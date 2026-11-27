/**
 * Images, fonts and site files in a built full-stack app, as `docs-next/assets.md` shows them
 * (FINALIZE G1.27): an image a component imports keeps one URL in the server's HTML and the
 * browser's files, a font the stylesheet names is served, `public/` files are served at the root,
 * and a sitemap is an ordinary route.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { createBuilder } from 'vite';
import auwla from '../src';

// Large enough that Vite emits a file rather than inlining it as a data URL.
const SVG = '<svg xmlns="http://www.w3.org/2000/svg">' + '<rect width="1" height="1"/>'.repeat(300) + '</svg>';
const FONT = 'wOF2' + 'x'.repeat(8000);

const FILES: Record<string, string> = {
  'index.html': '<!doctype html><html><head><title>Assets</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import './style.css'; import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
  'src/style.css': `@font-face { font-family: Brand; src: url('./fonts/brand.woff2') format('woff2'); } body { font-family: Brand, sans-serif; }`,
  'src/fonts/brand.woff2': FONT,
  'src/logo.svg': SVG,
  'src/App.tsx': `import logo from './logo.svg';
export function App() {
  return <main>
    <head><meta property="og:image" content={'https://example.com' + logo} /></head>
    <img src={logo} alt="Logo" width="40" height="40" />
  </main>;
}`,
  'public/robots.txt': 'User-agent: *\nSitemap: https://example.com/sitemap.xml\n',
  'server/define.ts': `import { createDefine } from '@auwla/server'; export const define = createDefine();`,
  'server.ts': `import { serve } from '@auwla/server';
import { define } from './server/define'; import { App } from './src/App';
const app = serve({ define });
app.get('/sitemap.xml', () => new Response(
  '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc></url></urlset>',
  { headers: { 'content-type': 'application/xml' } },
));
app.ssr(App);
export default app;`,
};

let fixture = '';
let fetchPage: (path: string) => Promise<Response>;

beforeAll(async () => {
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  fixture = await mkdtemp(join(parent, 'assets-built-'));
  for (const [name, text] of Object.entries(FILES)) {
    await mkdir(join(fixture, name, '..'), { recursive: true });
    await writeFile(join(fixture, name), text);
  }
  await (await createBuilder({ root: fixture, configFile: false, logLevel: 'silent', resolve: { preserveSymlinks: true },
    plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })] })).buildApp();
  const backend = await import(pathToFileURL(join(fixture, 'dist/server.js')).href);
  fetchPage = (path) => backend.default.fetch(new Request('http://localhost' + path));
}, 120_000);

afterAll(async () => {
  if (fixture !== '') await rm(fixture, { recursive: true, force: true });
});

it('serves an image a component imports, at the URL the server rendered', async () => {
  const html = await (await fetchPage('/')).text();
  const src = html.match(/<img[^>]*src="([^"]+)"/)?.[1];
  expect(src).toMatch(/^\/assets\/logo-.*\.svg$/);
  // The same URL in the head, for link previews.
  expect(html).toContain(`content="https://example.com${src}"`);
  const image = await fetchPage(src!);
  expect(image.status).toBe(200);
  expect(await image.text()).toBe(SVG);
});

it('serves a font the stylesheet names', async () => {
  const html = await (await fetchPage('/')).text();
  const stylesheet = html.match(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/)?.[1]
    ?? html.match(/<link[^>]*href="([^"]+\.css)"/)?.[1];
  expect(stylesheet).toBeDefined();
  const css = await (await fetchPage(stylesheet!)).text();
  const font = css.match(/url\(["']?([^"')]+\.woff2)["']?\)/)?.[1];
  expect(font).toMatch(/^\/assets\/brand-.*\.woff2$/);
  const response = await fetchPage(font!);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(FONT);
});

it('serves public files at the root, and a sitemap from a route', async () => {
  const robots = await fetchPage('/robots.txt');
  expect(robots.status).toBe(200);
  expect(await robots.text()).toContain('Sitemap: https://example.com/sitemap.xml');
  const sitemap = await fetchPage('/sitemap.xml');
  expect(sitemap.headers.get('content-type')).toContain('application/xml');
  expect(await sitemap.text()).toContain('<loc>https://example.com/</loc>');
});
