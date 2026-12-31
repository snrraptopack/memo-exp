/**
 * The desktop host's network: it makes the page's requests with Node's `fetch`, and opens its
 * sockets with Node's `WebSocket` (`serveSockets`).
 *
 * Lynxtron's own `fetch`, on the page's background thread, is not implemented yet (it fails with
 * "request_func is unimplemented"), so the page sends each request here instead, over
 * Lynxtron's bridge (`lynx/network/background.ts`). The response goes back in parts, as global
 * events: the head as soon as it arrives, each chunk of the body as it comes, then the end, or an
 * error (`lynx/network/messages.ts` describes each message).
 *
 * Each window serves its own page's requests, so a response always reaches the page that asked.
 *
 * https://lynxjs.org/lynxtron/learn/communication-between-node-and-lynx
 */

import { readPicked } from '../apis/files/picked-files.js';
import { textChunks } from './text-chunks.js';

/** The channels of `lynx/network/messages.ts`. */
const NETWORK_REQUEST = 'network-request';
const NETWORK_ABORT = 'network-abort';
const NETWORK_RESPONSE = 'network-response';

/** The channels of `lynx/network/messages.ts` for sockets. */
const SOCKET_OPEN = 'socket-open';
const SOCKET_SEND = 'socket-send';
const SOCKET_CLOSE = 'socket-close';
const SOCKET_EVENT = 'socket-event';

/** The most redirects a request follows, as in a browser. */
const MOST_REDIRECTS = 20;

/** The answers that send a request elsewhere. */
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * Make the requests, and open the sockets, the page in `window` asks for, until the window closes.
 * `cookies` is the app's jar (`cookies.js`).
 */
export function serveNetwork(window, cookies) {
  serveSockets(window, cookies);

  // The requests still in progress, by their number, with the controller that stops each.
  const inProgress = new Map();
  let closed = false;

  // One part of a response, sent to the page unless its window has closed.
  const reply = (part) => {
    if (!closed) {
      window.sendGlobalEvent(NETWORK_RESPONSE, part);
    }
  };

  // A message the page's background thread sent with `bridge.send`, for this window only.
  window.on('-lynx-message', (channel, message) => {
    if (channel === NETWORK_REQUEST) {
      const controller = new AbortController();
      inProgress.set(message.id, controller);

      makeRequest(message, cookies, controller.signal, reply)
        .catch((error) => {
          // A request called off sends nothing more: the page has stopped waiting for it.
          if (!controller.signal.aborted) {
            reply({ id: message.id, kind: 'error', message: messageOf(error) });
          }
        })
        .finally(() => {
          inProgress.delete(message.id);
        });
    } else if (channel === NETWORK_ABORT) {
      inProgress.get(message.id)?.abort();
      inProgress.delete(message.id);
    }
  });

  // A closed window wants no more responses.
  window.once('closed', () => {
    closed = true;
    for (const controller of inProgress.values()) {
      controller.abort();
    }
    inProgress.clear();
  });
}

/** Make `request`, sending each part of its response to `send` as it arrives. */
async function makeRequest(request, cookies, signal, send) {
  const { response, redirected } = await fetchWithCookies(request, cookies, signal);

  send({
    id: request.id,
    kind: 'head',
    status: response.status,
    statusText: response.statusText,
    headers: headerPairs(response.headers),
    url: response.url,
    redirected,
  });

  if (response.body !== null) {
    const chunks = textChunks((bytes) => send({ id: request.id, kind: 'chunk', ...bytes }));
    for await (const chunk of response.body) {
      chunks.add(chunk);
    }
    chunks.end();
  }

  send({ id: request.id, kind: 'end' });
}

/**
 * Node's `fetch`, with the app's cookies. It follows redirects here, one at a time: a server that
 * signs a person in often sets the cookie on the redirect itself, which Node would follow without
 * showing it, and the next request needs it.
 */
export async function fetchWithCookies(request, cookies, signal) {
  const origin = new URL(request.url).origin;
  const redirect = request.redirect ?? 'follow';
  const headers = new Headers(request.headers);
  let url = request.url;
  let method = request.method;
  // The bridge delivers a null as undefined: a request without a body.
  let body = await bodyOf(request.body);

  for (let redirects = 0; ; redirects++) {
    // A request for its own origin's cookies has none where it is redirected to another.
    const useCookies = request.cookies === 'include'
      || (request.cookies === 'same-origin' && new URL(url).origin === origin);
    const cookie = useCookies ? cookies.headerFor(url) : undefined;
    if (cookie === undefined) {
      headers.delete('cookie');
    } else {
      headers.set('cookie', cookie);
    }

    const response = await fetch(url, { method, headers, body, redirect: 'manual', signal });
    if (useCookies) {
      cookies.keep(url, response.headers.getSetCookie());
    }

    const location = REDIRECTS.has(response.status) ? response.headers.get('location') : null;
    if (location === null || redirect === 'manual') {
      return { response, redirected: redirects > 0 };
    }

    // Its body is not wanted, and would hold the connection.
    await response.body?.cancel();
    if (redirect === 'error') {
      throw new Error('the server answered with a redirect, which this request does not allow.');
    }
    if (redirects === MOST_REDIRECTS) {
      throw new Error('too many redirects.');
    }

    const next = new URL(location, url);
    if (next.protocol !== 'http:' && next.protocol !== 'https:') {
      throw new Error(`a redirect to ${next.protocol}, which is no web address.`);
    }
    // What a browser does: a form that was posted is followed by a page that is read.
    const reads = (response.status === 303 && method !== 'HEAD')
      || ((response.status === 301 || response.status === 302) && method === 'POST');
    if (reads) {
      method = 'GET';
      body = undefined;
      for (const name of ['content-type', 'content-length', 'content-encoding', 'content-language', 'content-location']) {
        headers.delete(name);
      }
    }
    // Another server must not get what was meant for this one.
    if (next.origin !== new URL(url).origin) {
      headers.delete('authorization');
    }
    url = next.href;
  }
}

/** A request body from its message: text as it is, base64 as the bytes it stands for, and its parts joined. */
async function bodyOf(body) {
  if (body === undefined || body === null) {
    return undefined;
  }
  if (body.parts !== undefined) {
    const parts = await Promise.all(body.parts.map(async (part) => (part.file === undefined ? Buffer.from(await bodyOf(part)) : readPicked(part))));
    return Buffer.concat(parts);
  }
  return typeof body.text === 'string' ? body.text : Buffer.from(body.base64, 'base64');
}

/**
 * The response's headers as pairs of lower-case name and value. Each `set-cookie` is a pair of its
 * own: a cookie's text can hold a comma, so cookies joined into one value could not be split again.
 */
function headerPairs(headers) {
  const pairs = [];
  for (const [name, value] of headers) {
    if (name !== 'set-cookie') {
      pairs.push([name, value]);
    }
  }
  for (const cookie of headers.getSetCookie()) {
    pairs.push(['set-cookie', cookie]);
  }
  return pairs;
}

/**
 * What went wrong, in words. Node's `fetch` reports a failed connection as "fetch failed", with
 * the reason (such as ECONNREFUSED) in the error's cause.
 */
function messageOf(error) {
  const cause = error?.cause;
  if (cause instanceof Error) {
    return `${error.message}: ${cause.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Open the sockets the page in `window` asks for with Node's `WebSocket`, pass on what it sends,
 * and send back what happens to each socket, until the window closes. A socket carries the cookies
 * of the server it goes to, as in a browser, so a live connection is signed in too.
 */
function serveSockets(window, cookies) {
  // The page's sockets still open or opening, by their number.
  const sockets = new Map();
  let closed = false;

  // What happened to a socket, sent to the page unless its window has closed.
  const reply = (event) => {
    if (!closed) {
      window.sendGlobalEvent(SOCKET_EVENT, event);
    }
  };

  window.on('-lynx-message', (channel, message) => {
    if (channel === SOCKET_OPEN) {
      openSocket(message, cookies, sockets, reply);
    } else if (channel === SOCKET_SEND) {
      const socket = sockets.get(message.id);
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(typeof message.data.text === 'string' ? message.data.text : Buffer.from(message.data.base64, 'base64'));
      }
    } else if (channel === SOCKET_CLOSE) {
      // The bridge delivers a missing code or reason as undefined, which `close` takes as none.
      sockets.get(message.id)?.close(message.code, message.reason);
    }
  });

  // A closed window's sockets close with it.
  window.once('closed', () => {
    closed = true;
    for (const socket of sockets.values()) {
      socket.close();
    }
    sockets.clear();
  });
}

/** Open socket `request.id`, telling the page through `reply` what happens to it. */
function openSocket(request, cookies, sockets, reply) {
  const { id } = request;
  let socket;
  try {
    const cookie = cookies.headerFor(request.url);
    // Node's own addition to `WebSocket`: headers for the request that opens it.
    socket = new WebSocket(request.url, {
      protocols: request.protocols,
      headers: cookie === undefined ? {} : { cookie },
    });
  } catch (error) {
    const message = messageOf(error);
    reply({ id, kind: 'error', message });
    reply({ id, kind: 'close', code: 1006, reason: message, wasClean: false });
    return;
  }

  // Bytes arrive as one buffer each, to send on as base64.
  socket.binaryType = 'arraybuffer';
  sockets.set(id, socket);

  socket.addEventListener('open', () => {
    reply({ id, kind: 'open', protocol: socket.protocol, extensions: socket.extensions });
  });
  socket.addEventListener('message', (event) => {
    const data = typeof event.data === 'string'
      ? { text: event.data }
      : { base64: Buffer.from(event.data).toString('base64') };
    reply({ id, kind: 'message', data });
  });
  /** Say once that it is closed, which is what the page waits for before it connects again. */
  const closed = (code, reason, wasClean) => {
    if (sockets.delete(id)) {
      reply({ id, kind: 'close', code, reason, wasClean });
    }
  };
  socket.addEventListener('error', (event) => {
    const message = event.message ?? 'the connection failed';
    reply({ id, kind: 'error', message });
    // A browser follows every error with a close. Node leaves it out when the socket never opened.
    if (socket.readyState === WebSocket.CONNECTING) {
      closed(1006, message, false);
    }
  });
  socket.addEventListener('close', (event) => {
    closed(event.code, event.reason, event.wasClean);
  });
}
