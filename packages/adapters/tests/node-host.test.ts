/**
 * The Node host a build writes gives handlers a request that isn't made until it is needed, and takes
 * answers that are no more than their text. Neither may be noticed: the same handlers, run by Node with
 * real ones and with these (`fixtures/node-parity.ts`), must see and answer the same.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';

interface Served { readonly port: number; readonly child: Bun.Subprocess }

let folder: string;
let real: Served;
let host: Served;

async function serve(entry: string, mode: string): Promise<Served> {
  const child = Bun.spawn(['node', entry], { stdout: 'pipe', stderr: 'inherit', env: { ...process.env, MODE: mode } });
  const reader = child.stdout.getReader();
  let line = '';
  while (!/port:\d+/.test(line)) {
    const next = await reader.read();
    if (next.done) throw new Error(`${mode} did not start`);
    line += new TextDecoder().decode(next.value);
  }
  return { port: Number(/port:(\d+)/.exec(line)![1]), child };
}

beforeAll(async () => {
  const parent = join(import.meta.dirname, 'out');
  mkdirSync(parent, { recursive: true });
  folder = mkdtempSync(join(parent, 'node-host-'));
  const built = await Bun.build({ entrypoints: [join(import.meta.dirname, 'fixtures/node-parity.ts')], target: 'node', format: 'esm', outdir: folder, naming: 'parity.mjs' });
  if (!built.success) throw new AggregateError(built.logs);
  [real, host] = await Promise.all([serve(join(folder, 'parity.mjs'), 'real'), serve(join(folder, 'parity.mjs'), 'host')]);
}, 30_000);

afterAll(() => {
  real?.child.kill();
  host?.child.kill();
  rmSync(folder, { recursive: true, force: true });
});

/** What a server answers to these bytes, until it closes the connection. Its port and the date are left out. */
function raw({ port }: Served, bytes: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => { socket.write(bytes.replaceAll('PORT', String(port)), 'latin1'); });
    let received = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => { received += chunk; });
    socket.on('end', () => resolve(received.replace(/^date: .*\r\n/im, '').replaceAll(String(port), 'PORT')));
    socket.on('error', reject);
  });
}

interface Ask { readonly method?: string; readonly headers?: readonly string[]; readonly body?: string; readonly host?: string }

/** A request's bytes, one for each character. */
const request = (target: string, { method = 'GET', headers = [], body, host: name = '127.0.0.1:PORT' }: Ask = {}): string => [
  `${method} ${target} HTTP/1.1`, `Host: ${name}`, 'Connection: close', ...headers,
  ...(body === undefined ? [] : [`Content-Length: ${body.length}`]), '', body ?? '',
].join('\r\n');

/** Status, headers and body, whatever way the body was sent: a known text has its length, a stream has none. */
function answerOf(text: string): { readonly status: string; readonly headers: readonly string[]; readonly body: string } {
  const [head = '', ...rest] = text.split('\r\n\r\n');
  const [status = '', ...headers] = head.split('\r\n');
  let body = rest.join('\r\n\r\n');
  if (/transfer-encoding: chunked/i.test(head)) body = body.replace(/(^|\r\n)[0-9a-f]+\r\n/g, '').replace(/\r\n$/, '');
  return { status, headers: headers.map(header => header.toLowerCase()).filter(header => !/^(transfer-encoding|content-length|connection|keep-alive):/.test(header)).sort(), body };
}

/** More than a connection hands over at once. */
const LARGE = 'x'.repeat(300_000);

const both = async (bytes: string) => (await Promise.all([raw(real, bytes), raw(host, bytes)])).map(answerOf);

describe('a handler sees the request a real one gives it', () => {
  it.each([
    '/address', '/address?a=1&b=%20c', '/a/b/../address', '/a/%2e%2E/address', '/address/.', '/address?up=/../x', '/addr"ess<>', "/address?q='x'",
    '/address|{}^`', '/address?a=[1]|2', '/address#part', '//elsewhere.test/address', '/\\address', '/%zz', '/caf\xe9', 'http://elsewhere.test/address?x',
  ])('at the address %s', async (target) => {
    const [expected, answered] = await both(request(target));
    expect(answered).toEqual(expected!);
  });

  it.each(['EXAMPLE.com', 'example.com:80', 'example.com:8080', '[::1]:3000', 'user@example.com:1', 'm\xfcnchen.test'])('from the host %p', async (name) => {
    const [expected, answered] = await both(request('/address', { host: name }));
    // Credentials in a `Host` make no request at all otherwise. Here they are left out of the address.
    if (name.includes('@')) expect(answered!.body).toBe('{"url":"http://example.com:1/address","method":"GET"}');
    else expect(answered).toEqual(expected!);
  });

  it.each([
    ['/kind', {}], ['/kind', { method: 'POST', body: 'x' }], ['/address', { method: 'OPTIONS' }], ['/address', { method: 'PROPFIND' }],
    ['/headers', { headers: ['X-One: 1', 'X-Twice: a', 'x-twice: b', 'X-Empty:', 'Cookie: a=1', 'cookie: b=2', 'Accept: */*', 'Set-Cookie: q=1', 'Set-Cookie: w=2'] }],
    ['/text', {}], ['/text', { method: 'POST', body: 'hello ünï' }], ['/text', { method: 'POST', body: '' }], ['/text', { method: 'POST' }], ['/text', { method: 'DELETE', body: '\u00ef\u00bb\u00bfmarked' }],
    ['/json', { method: 'POST', body: '{"a":[1,"b"]}' }], ['/json', { method: 'POST', body: '{"a":' }], ['/json', { method: 'POST', body: '' }], ['/json', { method: 'PUT', body: '\u00ef\u00bb\u00bf{"b":1}' }],
    ['/bytes', { method: 'POST', body: LARGE }],
    ['/form', { method: 'POST', headers: ['Content-Type: application/x-www-form-urlencoded'], body: 'a=1&b=%C3%A9&a=2' }],
    ['/form', { method: 'POST', headers: ['Content-Type: multipart/form-data; boundary=x'], body: '--x\r\nContent-Disposition: form-data; name="f"; filename="n.txt"\r\n\r\nfile\r\n--x--\r\n' }],
    ['/form', { method: 'POST', body: 'a=1' }],
    ['/clone', { method: 'POST', body: 'twice' }], ['/clone', {}], ['/copy', { method: 'POST', headers: ['X-One: 1'], body: 'copied' }],
    ['/as-init', { method: 'POST', headers: ['X-One: 1'], body: 'given' }], ['/part', { method: 'POST', body: LARGE }], ['/unread', { method: 'POST', body: LARGE }],
    ['/proxied', { method: 'POST', headers: ['X-One: 1'], body: 'passed on' }], ['/fetch-itself', { method: 'POST', body: 'itself' }],
  ].map(([target, ask]) => {
    const { method = 'GET', body } = ask as Ask;
    return [`${method} ${target as string} ${body === undefined ? '' : JSON.stringify(body.slice(0, 30))}`, target, ask] as [string, string, Ask];
  }))('%s', async (_name, target, ask) => {
    const [expected, answered] = await both(request(target, ask));
    expect(answered).toEqual(expected!);
    expect(answered!.status).toMatch(/ (200|413) /);
  });

  it('with a body that comes in pieces, and one whose length isn\'t said', async () => {
    const chunked = 'POST /json HTTP/1.1\r\nHost: a.test\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{"a"\r\n3\r\n:1}\r\n0\r\n\r\n';
    const [expected, answered] = await both(chunked);
    expect(answered).toEqual(expected!);
    expect(answered!.body).toBe('{"a":1}');
  });

  it('that ends when its client leaves, asked for before or after', async () => {
    const leave = (port: number, target: string, body: string) => new Promise<void>((resolve) => {
      const socket = connect(port, '127.0.0.1', () => {
        socket.write(`POST ${target} HTTP/1.1\r\nHost: a.test\r\nContent-Length: 100\r\n\r\n${body}`);
        setTimeout(() => { socket.destroy(); resolve(); }, 40);
      });
    });
    const seen = await Promise.all([real, host].map(async (server) => {
      await leave(server.port, '/leaves', 'part');
      await leave(server.port, '/leaves-unasked', 'part');
      await Bun.sleep(300);
      return JSON.parse(answerOf(await raw(server, request('/left'))).body) as Record<string, unknown>;
    }));
    expect(seen[1]).toEqual(seen[0]!);
    expect(seen[1]).toMatchObject({ early: 'Error true', late: true });
    expect(seen[1]!.settled).toStartWith('threw');
  });
});

describe('a browser gets what a real response gives it', () => {
  const paths = [
    'text', 'nothing', 'json', 'status-text', 'pairs', 'headers', 'cookies', 'one-cookie', 'injected', 'injected-init', 'bad-status', 'no-body-status',
    'copy', 'clone', 'looks', 'read', 'stream', 'fails', 'fails-later',
  ];
  it.each(paths)('from %s', async (path) => {
    const [expected, answered] = await both(request(`/answer/${path}`));
    expect(answered).toEqual(expected!);
    expect(answered!.headers.join()).not.toContain('x-b');
  });

  it('without the cookies of an answer that failed on its way', async () => {
    const answer = await raw(host, request('/answer/read-with-cookie'));
    expect(answer).toStartWith('HTTP/1.1 500 Internal Server Error\r\n');
    expect(answer.toLowerCase()).not.toContain('set-cookie');
  });

  it('with the length of a text, in one piece', async () => {
    const answer = await raw(host, request('/answer/text'));
    expect(answer).toContain(`\r\ncontent-length: ${Buffer.byteLength('plain ünïcode')}\r\n`);
    expect(answer).not.toContain('chunked');
  });

  it('and its next answer on the same connection, after a body nobody read', async () => {
    const large = 'x'.repeat(2_000_000);
    const first = request('/unread', { method: 'POST', body: large }).replace('Connection: close\r\n', '');
    for (const server of [real, host]) {
      const answer = await raw(server, first + request('/answer/text'));
      expect(answer.match(/HTTP\/1\.1 \d+/g)).toEqual(['HTTP/1.1 413', 'HTTP/1.1 200']);
    }
  });
});
