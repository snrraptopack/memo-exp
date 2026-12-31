import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'bun:test';
import { createAssetHandler as bunAssets } from '../src/bun';
import { createAssetHandler as nodeAssets } from '../src/node';

describe.each([['bun', bunAssets], ['node', nodeAssets]] as const)('%s production assets', (_runtime, createAssets) => {
  it('serves only build assets, respects base paths and HEAD, and rejects missing chunks', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'memoized-assets-'));
    try {
      await mkdir(join(directory, 'chunks'));
      await writeFile(join(directory, 'chunks/app-12345678.js'), 'export const ready = true;');
      await writeFile(join(directory, 'robots.txt'), 'User-agent: *');
      await writeFile(join(directory, 'index.html'), '<main>private document template</main>');
      await writeFile(join(directory, '.env'), 'private');
      const assets = createAssets(pathToFileURL(directory + '/'), {
        base: '/site/', assetsDir: 'chunks',
        files: ['chunks/app-12345678.js', 'chunks/deleted.js', 'robots.txt', 'index.html', '.env'],
      });
      const request = (path: string, method = 'GET') => assets(new Request('http://localhost' + path, { method }));
      const response = (await request('/site/chunks/app-12345678.js'))!;
      expect(await response.text()).toBe('export const ready = true;');
      expect(response.headers.get('content-type')).toContain('javascript');
      expect(response.headers.get('cache-control')).toContain('immutable');
      const head = (await request('/site/chunks/app-12345678.js', 'HEAD'))!;
      expect(await head.text()).toBe('');
      expect(Number(head.headers.get('content-length'))).toBe(26);
      expect((await request('/site/chunks/deleted.js'))!.status).toBe(404);
      expect((await request('/site/chunks/unknown.js'))!.status).toBe(404);
      expect((await request('/site/robots.txt'))!.headers.get('cache-control')).toBe('no-cache');
      expect((await request('/site/chunks/%2e%2e%2f.env'))!.status).toBe(404);
      for (const path of ['/site/index.html', '/site/.env', '/chunks/app-12345678.js', '/site/page']) {
        expect(await request(path)).toBeUndefined();
      }
      expect(await request('/site/robots.txt', 'POST')).toBeUndefined();
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('serves /.well-known/, which others look for by that name, and nothing hidden in it', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'auwla-assets-'));
    try {
      const files = ['.well-known/assetlinks.json', '.well-known/apple-app-site-association', '.well-known/.env', '.well-known/a/.git/config', '.git/.well-known/x.txt', 'a/.well-known/x.txt'];
      for (const file of files) {
        await mkdir(join(directory, file, '..'), { recursive: true });
        await writeFile(join(directory, file), '[]');
      }
      const assets = createAssets(pathToFileURL(directory + '/'), { files });
      const served = await Promise.all(files.map(async (file) => (await assets(new Request(`http://localhost/${file}`)))?.headers.get('content-type')));
      expect(served).toEqual(['application/json; charset=utf-8', 'application/json; charset=utf-8', undefined, undefined, undefined, undefined]);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  // FINALIZE P2: validation, ranges, precompressed copies and the types a site serves.
  it('answers 304 to a copy the browser has, by ETag', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'auwla-assets-'));
    try {
      await writeFile(join(directory, 'robots.txt'), 'User-agent: *');
      const assets = createAssets(pathToFileURL(directory + '/'), { files: ['robots.txt'] });
      const first = (await assets(new Request('http://localhost/robots.txt')))!;
      const etag = first.headers.get('etag')!;
      expect(etag).toMatch(/^W\/".+"$/);
      expect(first.headers.get('last-modified')).not.toBeNull();
      const again = (await assets(new Request('http://localhost/robots.txt', { headers: { 'if-none-match': etag } })))!;
      expect(again.status).toBe(304);
      expect(await again.text()).toBe('');
      await writeFile(join(directory, 'robots.txt'), 'User-agent: *\nDisallow: /admin');
      const changed = (await assets(new Request('http://localhost/robots.txt', { headers: { 'if-none-match': etag } })))!;
      expect(changed.status).toBe(200);
      expect(await changed.text()).toContain('Disallow');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('serves one byte range, and 416 outside the file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'auwla-assets-'));
    try {
      await writeFile(join(directory, 'clip.mp4'), '0123456789');
      const assets = createAssets(pathToFileURL(directory + '/'), { files: ['clip.mp4'] });
      const range = async (value: string) => (await assets(new Request('http://localhost/clip.mp4', { headers: { range: value } })))!;
      const middle = await range('bytes=2-5');
      expect(middle.status).toBe(206);
      expect(middle.headers.get('content-range')).toBe('bytes 2-5/10');
      expect(middle.headers.get('content-length')).toBe('4');
      expect(middle.headers.get('content-type')).toBe('video/mp4');
      expect(await middle.text()).toBe('2345');
      expect(await (await range('bytes=7-')).text()).toBe('789');
      expect(await (await range('bytes=-3')).text()).toBe('789');
      const outside = await range('bytes=20-30');
      expect(outside.status).toBe(416);
      expect(outside.headers.get('content-range')).toBe('bytes */10');
      // Several ranges, or one we don't read: the whole file.
      const whole = await range('bytes=0-1,4-5');
      expect(whole.status).toBe(200);
      expect(whole.headers.get('accept-ranges')).toBe('bytes');
      expect(await whole.text()).toBe('0123456789');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('serves a precompressed copy the browser accepts, and the file itself otherwise', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'auwla-assets-'));
    try {
      await mkdir(join(directory, 'assets'));
      await writeFile(join(directory, 'assets/app-12345678.js'), 'plain');
      await writeFile(join(directory, 'assets/app-12345678.js.br'), 'brotli');
      await writeFile(join(directory, 'assets/app-12345678.js.gz'), 'gzip');
      const assets = createAssets(pathToFileURL(directory + '/'), {
        files: ['assets/app-12345678.js', 'assets/app-12345678.js.br', 'assets/app-12345678.js.gz'],
      });
      const get = async (headers: Record<string, string>) => (await assets(new Request('http://localhost/assets/app-12345678.js', { headers })))!;
      const brotli = await get({ 'accept-encoding': 'gzip, deflate, br' });
      expect(brotli.headers.get('content-encoding')).toBe('br');
      expect(brotli.headers.get('content-type')).toContain('javascript');
      expect(brotli.headers.get('vary')).toBe('accept-encoding');
      expect(await brotli.arrayBuffer().then((bytes) => new TextDecoder().decode(bytes))).toBe('brotli');
      const gzip = await get({ 'accept-encoding': 'gzip, br;q=0' });
      expect(gzip.headers.get('content-encoding')).toBe('gzip');
      const plain = await get({});
      expect(plain.headers.get('content-encoding')).toBeNull();
      expect(await plain.text()).toBe('plain');
      // A range is of the file itself.
      const range = await get({ 'accept-encoding': 'br', range: 'bytes=0-1' });
      expect(range.headers.get('content-encoding')).toBeNull();
      expect(await range.text()).toBe('pl');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('knows the types a site serves', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'auwla-assets-'));
    try {
      const types: Record<string, string> = {
        'site.webmanifest': 'application/manifest+json', 'sitemap.xml': 'application/xml', 'guide.pdf': 'application/pdf',
        'song.mp3': 'audio/mpeg', 'font.ttf': 'font/ttf', 'clip.webm': 'video/webm',
      };
      for (const name of Object.keys(types)) await writeFile(join(directory, name), 'x');
      const assets = createAssets(pathToFileURL(directory + '/'), { files: Object.keys(types) });
      for (const [name, type] of Object.entries(types)) {
        expect((await assets(new Request('http://localhost/' + name)))!.headers.get('content-type')).toStartWith(type);
      }
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('evicts deleted unhashed files from cache, isolates repeated buffer reads, and streams files > 2 MiB', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'auwla-assets-cache-'));
    try {
      await writeFile(join(directory, 'poster.svg'), '<svg>v1</svg>');
      const large = new Uint8Array(2 * 1024 * 1024 + 64);
      large.fill(65); // 'A'
      large[0] = 66; // 'B'
      large[large.length - 1] = 90; // 'Z'
      await writeFile(join(directory, 'big.bin'), large);

      const assets = createAssets(pathToFileURL(directory + '/'), { files: ['poster.svg', 'big.bin'] });

      // Repeated reads of cached small file must not mutate or detach the cached buffer.
      const r1 = (await assets(new Request('http://localhost/poster.svg')))!;
      const b1 = new Uint8Array(await r1.arrayBuffer());
      b1[0] = 0;
      const r2 = (await assets(new Request('http://localhost/poster.svg')))!;
      expect(await r2.text()).toBe('<svg>v1</svg>');

      // Deleting an unhashed file on disk must return 404 (not stale cached bytes).
      await rm(join(directory, 'poster.svg'));
      const gone = (await assets(new Request('http://localhost/poster.svg')))!;
      expect(gone.status).toBe(404);
      const goneHead = (await assets(new Request('http://localhost/poster.svg', { method: 'HEAD' })))!;
      expect(goneHead.status).toBe(404);
      expect(await goneHead.text()).toBe('');

      // Large file (> 2 MiB) streams cleanly for whole and range requests.
      const big = (await assets(new Request('http://localhost/big.bin')))!;
      expect(big.status).toBe(200);
      expect(Number(big.headers.get('content-length'))).toBe(large.length);
      const bigBytes = new Uint8Array(await big.arrayBuffer());
      expect(bigBytes[0]).toBe(66);
      expect(bigBytes[bigBytes.length - 1]).toBe(90);

      const slice = (await assets(new Request('http://localhost/big.bin', { headers: { range: 'bytes=0-3' } })))!;
      expect(slice.status).toBe(206);
      expect(await slice.text()).toBe('BAAA');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
