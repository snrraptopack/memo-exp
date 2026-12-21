/**
 * The desktop host's network: it makes the page's requests with Node's `fetch`.
 *
 * Lynxtron's own `fetch`, on the page's background thread, is not implemented yet (it fails with
 * "request_func is unimplemented"), so the page sends each request here instead, over
 * Lynxtron's bridge (`src/network/background.ts`). The response goes back in parts, as global
 * events: the head as soon as it arrives, each chunk of the body as it comes, then the end, or an
 * error (`src/network/messages.ts` describes each message).
 *
 * Each window serves its own page's requests, so a response always reaches the page that asked.
 *
 * https://lynxjs.org/lynxtron/learn/communication-between-node-and-lynx
 */

/** The channels of `src/network/messages.ts`. */
const NETWORK_REQUEST = 'network-request';
const NETWORK_ABORT = 'network-abort';
const NETWORK_RESPONSE = 'network-response';

/** Make the requests the page in `window` sends, until the window closes. */
export function serveNetwork(window) {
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

      makeRequest(message, controller.signal, reply)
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
async function makeRequest(request, signal, send) {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    // The bridge delivers a null as undefined: a request without a body.
    body: bodyOf(request.body),
    redirect: request.redirect ?? 'follow',
    signal,
  });

  send({
    id: request.id,
    kind: 'head',
    status: response.status,
    statusText: response.statusText,
    headers: headerPairs(response.headers),
    url: response.url,
    redirected: response.redirected,
  });

  if (response.body !== null) {
    for await (const chunk of response.body) {
      send({ id: request.id, kind: 'chunk', base64: Buffer.from(chunk).toString('base64') });
    }
  }

  send({ id: request.id, kind: 'end' });
}

/** A request body from its message: text as it is, base64 as the bytes it stands for. */
function bodyOf(body) {
  if (body === undefined || body === null) {
    return undefined;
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
