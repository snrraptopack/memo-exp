/**
 * The server of the network check, and what a browser gives for each of its steps. The check's page
 * (`network-page.ts`) makes its requests here, and hands in what it saw the same way (`/report`), so any host can be
 * checked: the desktop's (`network-smoke.js`) and the iPhone's (`network-phone.js`).
 */
import { createServer } from 'node:http';
import { isDeepStrictEqual } from 'node:util';

/** Whether the server saw the endless response's request end, as an abort should make it. */
let endlessClosed = false;

/** The cookies that came with each request for a picture, by the server's name in it. */
const picturesSeen = {};

/** A PNG of one pixel. */
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');

/** The page's report has come. */
let handIn;
const report = new Promise((resolve) => {
  handIn = resolve;
});

/** One that scripts may not read, one with a comma in it, and one that is over, with its date written the old way. */
const COOKIES = [
  'session=abc; Path=/; HttpOnly',
  'theme=dark, light; Path=/',
  'gone=1; Path=/; Expires=Thursday, 01-Jan-70 00:00:00 GMT',
];

/** The answers, by path. */
const ROUTES = {
  'POST /report': async (request, response) => {
    handIn(JSON.parse((await readBody(request)).toString('utf8')));
    response.writeHead(204);
    response.end();
  },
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
    // The iPhone keeps the first 512 bytes of plain text back, to see whether it is that, unless the server says it is.
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' });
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
    response.setHeader('set-cookie', COOKIES);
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
  'GET /picture': (request, response) => {
    picturesSeen[request.headers.host.replace(/:\d+$/, '')] = request.headers.cookie ?? 'nobody';
    response.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    response.end(PICTURE);
  },
  'GET /picture-moved': (request, response) => {
    // Another server, by its name.
    response.writeHead(302, { location: `http://${request.headers.host.replace('127.0.0.1', 'localhost')}/picture` });
    response.end();
  },
  'GET /pictures-seen': (request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(picturesSeen));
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
function expectedReport(origin, hasPictures) {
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
      cookies: COOKIES,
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
    pictures: hasPictures ? { '127.0.0.1': 'session=abc; theme=dark, light; user=ama', localhost: 'nobody' } : 'not here',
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

/** Start the server, on a port of its own unless one is given. */
export async function startNetworkServer(port = 0) {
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
    server.listen(port, '127.0.0.1', resolve);
  });

  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.close();
    },
  };
}

/**
 * Wait for the page's report, and compare it with what a browser gives. The words for the person who runs the check, and
 * whether all is well. `hasPictures` for a host whose own code loads the pictures of a page.
 */
export async function networkOutcome(origin, seconds, hasPictures = false) {
  let timer;
  const none = new Promise((resolve) => {
    timer = setTimeout(resolve, seconds * 1000);
  });
  const received = await Promise.race([report, none]);
  clearTimeout(timer);
  if (received === undefined) {
    return { passed: false, words: `The network check sent no report within ${seconds} seconds.` };
  }

  const expected = expectedReport(origin, hasPictures);
  const steps = Object.keys(expected);
  const differences = steps.filter((step) => !isDeepStrictEqual(received[step], expected[step]));
  if (differences.length > 0) {
    return {
      passed: false,
      words: [
        `The network check differs from a browser in: ${differences.join(', ')}.`,
        ...differences.map((step) => `${step}: got ${JSON.stringify(received[step])}, expected ${JSON.stringify(expected[step])}`),
      ].join('\n'),
    };
  }
  return { passed: true, words: `Network check passed: ${steps.length} steps.` };
}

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
