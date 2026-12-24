/**
 * Desktop media proxy (`desktop/media-proxy.js`) and `mediaAddress` (`lynx/tree/media-address.ts`):
 * forwarding Lynxtron's image/media requests through loopback with the host's cookie jar.
 */
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../test-support/helpers';
import { openCookies } from '../desktop/cookies.js';
import { startMediaProxy } from '../desktop/media-proxy.js';
import { mediaAddress, setMediaBase } from '../lynx/tree/media-address';

describe('desktop media proxy', () => {
  let folder: string | undefined;

  afterEach(() => {
    setMediaBase(undefined);
    unstubAllGlobals();
    if (folder !== undefined) {
      rmSync(folder, { recursive: true, force: true });
      folder = undefined;
    }
  });

  it('forwards same-origin media requests with session cookies and rejects missing tokens', async () => {
    const upstream = createServer((req, res) => {
      if (req.url === '/media/avatar.png') {
        if (req.headers.cookie !== 'session=secret123') {
          res.writeHead(401);
          res.end('unauthorized');
          return;
        }
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=60' });
        res.end(Buffer.from([137, 80, 78, 71]));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const port = (upstream.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;

    folder = mkdtempSync(join(tmpdir(), 'auwla-media-proxy-'));
    const cookies = openCookies(join(folder, 'cookies.json'));
    const proxy = await startMediaProxy(origin, cookies);

    try {
      // Missing token is rejected with 404.
      const baseOrigin = new URL(proxy.base).origin;
      expect((await fetch(`${baseOrigin}/media/avatar.png`)).status).toBe(404);

      // Without a session cookie in the jar, upstream replies 401.
      expect((await fetch(`${proxy.base}/media/avatar.png`)).status).toBe(401);

      // Once signed in (cookie stored in jar), the proxy attaches it and streams the image.
      cookies.keep(`${origin}/login`, ['session=secret123; Path=/; HttpOnly']);
      const ok = await fetch(`${proxy.base}/media/avatar.png`);
      expect(ok.status).toBe(200);
      expect(ok.headers.get('content-type')).toBe('image/png');
      expect(new Uint8Array(await ok.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));
    } finally {
      await proxy.close();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });

  it('rewrites relative and same-origin media URLs through mediaBase while keeping data: and external URLs', () => {
    stubGlobal('location', { origin: 'https://app.example', href: 'https://app.example/chat/1' });
    setMediaBase('http://127.0.0.1:45678/tok');

    expect(mediaAddress('/media/pic.jpg')).toBe('http://127.0.0.1:45678/tok/media/pic.jpg');
    expect(mediaAddress('https://app.example/media/pic.jpg?v=2')).toBe('http://127.0.0.1:45678/tok/media/pic.jpg?v=2');
    expect(mediaAddress('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(mediaAddress('https://cdn.other.example/img.png')).toBe('https://cdn.other.example/img.png');
    expect(mediaAddress('file:///tmp/picked.jpg')).toBe('file:///tmp/picked.jpg');
  });
});
