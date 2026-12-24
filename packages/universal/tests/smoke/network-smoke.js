/**
 * The network check: a windowless Lynxtron window runs the network check's page
 * (`network-page.ts`), whose main thread makes requests to a test server this script starts, the
 * way a browser page would (`network-probe.ts`). The page reports what it saw; this script
 * compares the report with what a browser gives, and fails with the differences.
 *
 *     lynxtron tests/smoke/network-smoke.js --bundle <file>    (run by `run.ts`: `bun run smoke`)
 *
 * The requests travel as in any app: main thread → background thread → this host's Node `fetch`
 * (`desktop/host-network.js`) → the test server, and back in parts.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { app, lynxBridge, LynxWindow } from '@lynx-js/lynxtron';
import { openCookies } from '../../desktop/cookies.js';
import { serveNetwork } from '../../desktop/host-network.js';

/** Whether the server saw the endless response's request end, as an abort should make it. */
let endlessClosed = false;

/** The test server's answers, by path. */
const ROUTES = {
  'GET /text': (request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('hello ✓');
  },
  'POST /echo': async (request, response) => {
    const body = await readBody(request);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({
      method: request.method,
      contentType: request.headers['content-type'],
      check: request.headers['x-check'],
      body: JSON.parse(body.toString('utf8')),
    }));
  },
  'POST /reverse': async (request, response) => {
    const body = await readBody(request);
    response.writeHead(200, { 'content-type': 'application/octet-stream' });
    response.end(Buffer.from(body).reverse());
  },
  'GET /stream': async (request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    for (const part of ['one\n', 'two\n', 'three\n']) {
      response.write(part);
      await delay(400);
    }
    response.end();
  },
  'GET /endless': (request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain' });
    const timer = setInterval(() => {
      response.write('tick\n');
    }, 100);
    response.write('tick\n');
    response.on('close', () => {
      clearInterval(timer);
      endlessClosed = true;
    });
  },
  'GET /endless-closed': (request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(endlessClosed));
  },
  'GET /slow': async (request, response) => {
    await delay(2000);
    response.writeHead(200);
    response.end('late');
  },
  'GET /cookies': (request, response) => {
    response.setHeader('set-cookie', ['session=abc; Path=/; HttpOnly', 'theme=dark, light; Path=/']);
    response.setHeader('x-many', ['a', 'b']);
    response.writeHead(200);
    response.end();
  },
  'GET /redirect': (request, response) => {
    response.writeHead(302, { location: '/text' });
    response.end();
  },
  // Signing in, as many servers do it: the cookie comes on the redirect to the next page.
  'POST /sign-in': (request, response) => {
    response.writeHead(302, { location: '/me', 'set-cookie': 'user=ama; Path=/; Max-Age=3600; Secure' });
    response.end();
  },
  'GET /me': (request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end(request.headers.cookie ?? 'nobody');
  },
  'POST /form': async (request, response) => {
    // Node's own Request reads the multipart body, as a server framework would.
    const body = await readBody(request);
    const form = await new Request('http://server/form', {
      method: 'POST',
      headers: { 'content-type': request.headers['content-type'] },
      body,
    }).formData();

    const fields = [];
    for (const [name, value] of form) {
      fields.push(typeof value === 'string'
        ? [name, value]
        : [name, value.name, value.type, [...new Uint8Array(await value.arrayBuffer())]]);
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(fields));
  },
  'GET /form-response': async (request, response) => {
    const form = new FormData();
    form.append('name', 'Kofi');
    form.append('file', new File(['notes'], 'notes.txt', { type: 'text/plain' }));
    const encoded = new Response(form);
    response.writeHead(200, { 'content-type': encoded.headers.get('content-type') });
    response.end(Buffer.from(await encoded.arrayBuffer()));
  },
  'GET /large': (request, response) => {
    const bytes = Buffer.alloc(1024 * 1024, 7);
    bytes[bytes.length - 1] = 9;
    response.writeHead(200, { 'content-type': 'application/octet-stream' });
    response.end(bytes);
  },
};

/** What the page must report: what a browser's `fetch` gives for each step. */
function expectedReport(origin) {
  return {
    builtins: {
      at: 3,
      hasOwn: true,
      replaceAll: 'a+b+c',
      findLast: 3,
      toSorted: [1, 2, 3],
      cause: 'inner',
      clone: [0, ['a'], [1, { deep: true }]],
      url: 'http://example.com/b?x=1#top',
      search: 'q=two+words',
      toSpliced: [1, 'x', 3],
      with: [1, 2, 9],
      typed: [7, 2, 3],
      grouped: [['odd', [1, 3]], ['even', [2]]],
      mapGrouped: [[false, [1]], [true, [2, 3]]],
      resolved: 'done',
      wellFormed: [false, 'a\ufffd'],
      causeOfSubclass: 7,
      domException: ['AbortError', 20, true],
      base64: ['aGk=', 'hi'],
      timers: ['one', 'two'],
      hosts: ['[::d01:4403]', '127.0.0.1', 'xn--bcher-kva.example'],
    },
    location: { origin, pathname: '/', request: '/notes?page=2' },
    text: {
      status: 200,
      ok: true,
      type: 'basic',
      contentType: 'text/plain; charset=utf-8',
      path: '/text',
      body: 'hello ✓',
      bodyUsed: true,
    },
    json: {
      method: 'POST',
      contentType: 'application/json',
      check: 'yes',
      body: { title: 'Buy milk', done: false },
    },
    bytes: { length: 256, reversed: true },
    stream: { text: 'one\ntwo\nthree\n', arrivedApart: true },
    iterate: 'one\ntwo\nthree\n',
    abortBody: { readError: 'AbortError: This operation was aborted.', serverSawClose: true },
    timeout: 'TimeoutError: The operation timed out.',
    refused: 'TypeError',
    refusedSocket: ['error', 'close 1006'],
    headers: {
      cookies: ['session=abc; Path=/; HttpOnly', 'theme=dark, light; Path=/'],
      joined: 'a, b',
    },
    redirects: {
      followed: [200, true, '/text', 'hello ✓'],
      manual: [302, '/text'],
    },
    signIn: {
      // The two earlier cookies are the `headers` step's.
      signedIn: [200, true, '/me', 'session=abc; theme=dark, light; user=ama'],
      later: 'session=abc; theme=dark, light; user=ama',
      without: 'nobody',
      otherServer: 'nobody',
    },
    formData: [
      ['title', 'Trip notes'],
      ['lines', 'one\r\ntwo'],
      ['photo', 'photo.bin', 'application/octet-stream', [1, 2, 3]],
    ],
    readForm: { name: 'Kofi', file: ['notes.txt', 'text/plain', 'notes'] },
    clone: ['one\ntwo\nthree\n', 'one\ntwo\nthree\n'],
    large: { length: 1024 * 1024, last: 9 },
  };
}

app.whenReady().then(async () => {
  const server = createServer((request, response) => {
    const route = ROUTES[`${request.method} ${new URL(request.url, 'http://server').pathname}`];
    if (route === undefined) {
      response.writeHead(404);
      response.end();
      return;
    }
    void route(request, response);
  });
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;

  const window = new LynxWindow({ width: 320, height: 240, show: false, windowless: true });
  window.once('--lynx-error', (...details) => {
    fail('Lynx failed to load the network check.', ...details);
  });
  const folder = mkdtempSync(join(tmpdir(), 'auwla-network-'));
  serveNetwork(window, openCookies(join(folder, 'cookies.json')));

  const report = new Promise((resolve) => {
    lynxBridge.once('network-probe', resolve);
  });
  // The network check's bundle (`run.ts`).
  const bundle = process.argv[process.argv.indexOf('--bundle') + 1];
  if (!window.loadFile(bundle, { data: { network: 'host', sockets: 'host', server: origin } })) {
    fail('Lynx rejected the network check\'s bundle.');
  }

  const timeout = setTimeout(() => {
    fail('The network check sent no report within 30 seconds.');
  }, 30_000);
  const received = await report;
  clearTimeout(timeout);

  const expected = expectedReport(origin);
  const differences = Object.keys(expected).filter((step) => !isDeepStrictEqual(received[step], expected[step]));
  if (differences.length > 0) {
    fail(
      `The network check differs from a browser in: ${differences.join(', ')}.`,
      ...differences.map((step) => `${step}: got ${JSON.stringify(received[step])}, expected ${JSON.stringify(expected[step])}`),
    );
  }

  console.log(`Network check passed: ${Object.keys(expected).length} steps.`);
  server.close();
  rmSync(folder, { recursive: true, force: true });
  app.quit();
});

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function delay(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function fail(...message) {
  console.error(message.join('\n'));
  app.exit(1);
}
