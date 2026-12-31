/**
 * The background thread's part of the network: it takes the main thread's requests and passes
 * them to a network that can make them, then sends each part of the response back
 * (`messages.ts`).
 *
 * Which network depends on the host:
 *
 * - The desktop host (Lynxtron) and the Android app say they make requests themselves, in the
 *   page's start data (`network: 'host'`). Requests go to the host over its bridge, and the parts
 *   come back as global events (`hostNetwork`; on the host's side, `desktop/host-network.js` and
 *   `PageNetwork.java`). Lynx's own `fetch` would not do on either: Lynxtron's fails with
 *   "request_func is unimplemented", and Android's never stops a request the page called off, and
 *   ends a live stream that stays quiet for 10 seconds.
 * - Any other Lynx host, such as Lynx Explorer, makes requests with Lynx's own `fetch`
 *   (`lynxNetwork`): the global one Lynx documents, or `lynx.fetch` where only that is present.
 * - A host with neither fails each request with a message saying so (`noNetwork`).
 */
import type { BTSPageRuntime } from '@lynx-js/lynx-runtime';
import { hostBridgeSend } from '../host/bridge';
import { base64ToBytes, bytesToBase64 } from '../web-platform/bytes';
import { serveSockets } from './background-sockets';
import {
  NETWORK_ABORT,
  NETWORK_REQUEST,
  NETWORK_RESPONSE,
  type NetworkAbort,
  type NetworkChannel,
  type NetworkRequest,
  type NetworkResponsePart,
} from './messages';

/** The page's start data that says what the host does for the page's network. */
export interface HostNetworkData {
  /** The host makes the page's requests. */
  readonly network?: 'host';
  /** The host opens the page's sockets (`background-sockets.ts`). */
  readonly sockets?: 'host';
}

/** Serve the main thread's requests, and its sockets, with the network this host offers. */
export function serveNetwork(page: BTSPageRuntime): void {
  const network = chooseNetwork(page);
  serveSockets(page, __AUWLA_NETWORK_LOG__ ? logNetwork : undefined);

  page.onMessage<NetworkRequest>(NETWORK_REQUEST, (request) => {
    network.send(request);
  });
  page.onMessage<NetworkAbort>(NETWORK_ABORT, ({ id }) => {
    network.abort(id);
  });
  network.onResponse((part) => {
    page.sendMessage<NetworkResponsePart>(NETWORK_RESPONSE, part);
  });
}

/** The host's own network when it offers one, then Lynx's own, then none. */
function chooseNetwork(page: BTSPageRuntime): NetworkChannel {
  const send = hostBridgeSend();
  if (page.getInitData<HostNetworkData>().network === 'host' && send !== undefined) {
    const network = hostNetwork(send, page);
    return __AUWLA_NETWORK_LOG__ ? withLog(network, logNetwork) : network;
  }

  const lynxFetch = lynxOwnFetch();
  if (lynxFetch !== undefined) {
    return lynxNetwork(lynxFetch, __AUWLA_NETWORK_LOG__ ? logNetwork : undefined);
  }

  console.error('auwla network: this Lynx host has no fetch, so the page cannot make requests.');
  return noNetwork();
}

/**
 * Lynx's `fetch` on the background thread. Lynx documents it as the global `fetch`
 * (https://lynxjs.org/api/lynx-api/global/fetch); Lynxtron also has it as `lynx.fetch`.
 */
function lynxOwnFetch(): LynxFetch | undefined {
  if (typeof fetch === 'function') {
    return fetch as unknown as LynxFetch;
  }
  if (typeof lynx !== 'undefined' && typeof lynx.fetch === 'function') {
    return lynx.fetch as LynxFetch;
  }
  return undefined;
}

/**
 * Requests made by the host: each goes over its bridge, and the host sends the parts of its
 * response back as global events.
 */
function hostNetwork(send: (channel: string, value: unknown) => void, page: BTSPageRuntime): NetworkChannel {
  return {
    send(request) {
      send(NETWORK_REQUEST, request);
    },
    abort(id) {
      send(NETWORK_ABORT, { id });
    },
    onResponse(receive) {
      return page.onGlobalEvent<[NetworkResponsePart]>(NETWORK_RESPONSE, (part) => {
        receive(part);
      });
    },
  };
}

/** `network`, with a line in the log for each request, and for each part of its response. */
export function withLog(network: NetworkChannel, log: (line: string) => void): NetworkChannel {
  /** Each request still running, as its lines name it: `#1 GET https://…`. */
  const names = new Map<number, string>();

  return {
    send(request) {
      const name = `#${request.id} ${request.method} ${request.url}`;
      names.set(request.id, name);
      log(`${name}: sent`);
      network.send(request);
    },
    abort(id) {
      log(`${names.get(id) ?? `#${id}`}: called off`);
      names.delete(id);
      network.abort(id);
    },
    onResponse(receive) {
      return network.onResponse((part) => {
        log(`${names.get(part.id) ?? `#${part.id}`}: ${describe(part)}`);
        if (part.kind === 'end' || part.kind === 'error') {
          names.delete(part.id);
        }
        receive(part);
      });
    },
  };
}

/** One part of a response, in the log's words. */
function describe(part: NetworkResponsePart): string {
  switch (part.kind) {
    case 'head':
      return `head ${part.status} ${part.headers.find(([name]) => name === 'content-type')?.[1] ?? ''}`;
    case 'chunk':
      return 'text' in part ? `chunk of ${part.text.length} characters` : `chunk of ${base64ToBytes(part.base64).length} bytes`;
    case 'end':
      return 'end';
    case 'error':
      return `failed: ${part.message}`;
  }
}

/** Lynx's `lynx.fetch`, as far as this file uses it. */
export type LynxFetch = (url: string, init: LynxRequestInit) => Promise<LynxResponse>;

interface LynxRequestInit {
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body?: string | ArrayBuffer;
  /** Absent where the thread has no `AbortController`. */
  readonly signal?: AbortSignal;
}

interface LynxResponse {
  readonly status: number;
  readonly statusText?: string;
  readonly url?: string;
  readonly redirected?: boolean;
  readonly headers: { forEach(callback: (value: string, name: string) => void): void };
  readonly body?: { getReader(): { read(): Promise<{ done: boolean; value?: ArrayBuffer | Uint8Array }> } } | null;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * Requests made with Lynx's own `fetch`, as in Lynx Explorer. The body is read as a stream when
 * Lynx gives one, so each chunk goes to the main thread as it arrives; otherwise it is read whole
 * and sent as one chunk.
 *
 * Lynx streams bodies because the bundle is built to ask for it (`enableFetchAPIStandardStreaming`,
 * `src/build/native-build.ts`). A request must not ask again with Lynx's older `useStreaming`: on
 * Android that selects a reader which takes only a body with its transfer's chunk lengths still
 * in it, and fails every ordinary one, so a JSON answer never arrives.
 */
export function lynxNetwork(fetch: LynxFetch, log?: (line: string) => void): NetworkChannel {
  /** The requests still running, by id, each with how to call it off. */
  const running = new Map<number, Cancel>();
  const receivers: ((part: NetworkResponsePart) => void)[] = [];

  const deliver = (part: NetworkResponsePart) => {
    for (const receive of receivers) {
      receive(part);
    }
  };

  async function run(request: NetworkRequest, cancel: Cancel): Promise<void> {
    const name = `#${request.id} ${request.method} ${request.url}`;
    log?.(`${name}: sent`);
    if (request.body !== null && request.body !== undefined && 'parts' in request.body) {
      // Only a host with files of its own has the page send parts of them, and that host makes the requests itself.
      throw new TypeError('this host keeps no files to send.');
    }

    const response = await fetch(request.url, {
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body: request.body === null || request.body === undefined
        ? undefined
        : 'text' in request.body
          ? request.body.text
          : base64Buffer(request.body.base64),
      ...(cancel.signal === undefined ? {} : { signal: cancel.signal }),
    });
    if (cancel.cancelled) {
      return;
    }

    const headers: [string, string][] = [];
    response.headers.forEach((value, name) => {
      headers.push([name.toLowerCase(), value]);
    });
    log?.(`${name}: head ${response.status} ${headers.find(([header]) => header === 'content-type')?.[1] ?? ''}`);
    deliver({
      id: request.id,
      kind: 'head',
      status: response.status,
      statusText: response.statusText ?? '',
      headers,
      url: response.url || request.url,
      redirected: response.redirected === true,
    });

    const reader = response.body?.getReader();
    log?.(`${name}: body ${reader === undefined ? 'read whole (no stream)' : 'read as a stream'}`);
    if (reader === undefined) {
      const whole = new Uint8Array(await response.arrayBuffer());
      if (!cancel.cancelled) {
        deliver({ id: request.id, kind: 'chunk', base64: bytesToBase64(whole) });
      }
    } else {
      while (!cancel.cancelled) {
        const { done, value } = await reader.read();
        if (done || cancel.cancelled) {
          break;
        }
        if (value !== undefined) {
          log?.(`${name}: chunk of ${value.byteLength} bytes`);
          deliver({ id: request.id, kind: 'chunk', base64: bytesToBase64(value instanceof Uint8Array ? value : new Uint8Array(value)) });
        }
      }
    }

    if (!cancel.cancelled) {
      log?.(`${name}: end`);
      deliver({ id: request.id, kind: 'end' });
    }
  }

  /** Report a request that failed: in the log, and to the main thread as its error. */
  function fail(request: NetworkRequest, error: unknown): void {
    const message = messageOf(error);
    console.error(`auwla network: ${request.method} ${request.url} failed: ${message}`);
    deliver({ id: request.id, kind: 'error', message });
  }

  return {
    send(request) {
      // Everything in a try: anything thrown here would otherwise leave the main thread waiting
      // for a response that never comes.
      try {
        const cancel = createCancel();
        running.set(request.id, cancel);
        run(request, cancel)
          .catch((error: unknown) => {
            // A request called off sends nothing more: the main thread has already stopped waiting.
            if (!cancel.cancelled) {
              fail(request, error);
            }
          })
          .finally(() => {
            running.delete(request.id);
          });
      } catch (error) {
        running.delete(request.id);
        fail(request, error);
      }
    },
    abort(id) {
      running.get(id)?.cancel();
      running.delete(id);
    },
    onResponse(receive) {
      receivers.push(receive);
      return () => {
        receivers.splice(receivers.indexOf(receive), 1);
      };
    },
  };
}

/**
 * How one request is called off. Lynx stops the request itself when the thread has an
 * `AbortController` to make its signal with; either way, `cancelled` stops this file sending
 * more of its response.
 */
interface Cancel {
  readonly signal: AbortSignal | undefined;
  readonly cancelled: boolean;
  cancel(): void;
}

function createCancel(): Cancel {
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
  let cancelled = false;
  return {
    signal: controller?.signal,
    get cancelled() {
      return cancelled;
    },
    cancel() {
      cancelled = true;
      controller?.abort();
    },
  };
}

/**
 * A line of the network log (`__AUWLA_NETWORK_LOG__`). Written as a warning, so it stands out
 * beside Lynx's own lines in the phone's system log (`adb logcat`).
 */
function logNetwork(line: string): void {
  console.warn(`auwla network: ${line}`);
}

/** A network that fails every request, for a host that offers none. */
export function noNetwork(): NetworkChannel {
  const receivers: ((part: NetworkResponsePart) => void)[] = [];

  return {
    send(request) {
      for (const receive of receivers) {
        receive({ id: request.id, kind: 'error', message: 'this Lynx host has no network for the page to use.' });
      }
    },
    abort() {},
    onResponse(receive) {
      receivers.push(receive);
      return () => {
        receivers.splice(receivers.indexOf(receive), 1);
      };
    },
  };
}

/** Base64 text's bytes, as the buffer Lynx's `fetch` takes for a binary body. */
function base64Buffer(base64: string): ArrayBuffer {
  return base64ToBytes(base64).buffer as ArrayBuffer;
}

/** The message of a thrown value, for an error part. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
