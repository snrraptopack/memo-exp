/**
 * The background thread's part of the network: it takes the main thread's requests and passes
 * them to a network that can make them, then sends each part of the response back
 * (`messages.ts`).
 *
 * Which network depends on the host:
 *
 * - The desktop host (Lynxtron) says it makes requests itself, in the page's start data
 *   (`network: 'host'`). Its network is Node's, which Lynxtron's own `fetch` lacks (it fails with
 *   "request_func is unimplemented"). Requests go to it over Lynxtron's bridge, and the parts come
 *   back as global events (`hostNetwork`, and `host-network.js` on the host's side).
 * - Any other Lynx host, such as the Android app or Lynx Explorer, makes requests with Lynx's own `fetch`
 *   (`lynxNetwork`): the global one Lynx documents, or `lynx.fetch` where only that is present.
 * - A host with neither fails each request with a message saying so (`noNetwork`).
 */
import type { BTSPageRuntime } from '@lynx-js/lynx-runtime';
import { hostBridgeSend } from '../bridge';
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

/** The page's start data that says the host makes the page's requests. */
export interface HostNetworkData {
  readonly network?: 'host';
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

/** The desktop host's network when it offers one, then Lynx's own, then none. */
function chooseNetwork(page: BTSPageRuntime): NetworkChannel {
  const send = hostBridgeSend();
  if (page.getInitData<HostNetworkData>().network === 'host' && send !== undefined) {
    return hostNetwork(send, page);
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
 * Requests made by the desktop host: each goes over Lynxtron's bridge, and the host sends the
 * parts of its response back as global events.
 */
export function hostNetwork(send: (channel: string, value: unknown) => void, page: BTSPageRuntime): NetworkChannel {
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

/** Lynx's `lynx.fetch`, as far as this file uses it. */
export type LynxFetch = (url: string, init: LynxRequestInit) => Promise<LynxResponse>;

interface LynxRequestInit {
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body?: string | ArrayBuffer;
  /** Absent where the thread has no `AbortController`. */
  readonly signal?: AbortSignal;
  /**
   * Ask for the body as a stream, which Lynx gives only when asked (and when the bundle is built
   * with `enableFetchAPIStandardStreaming`, `src/native-build.ts`).
   */
  readonly lynxExtension: { readonly useStreaming: boolean };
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
 * Requests made with Lynx's own `fetch`, as on a phone. The body is read as a stream when Lynx
 * gives one, so each chunk goes to the main thread as it arrives; otherwise it is read whole and
 * sent as one chunk.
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

    const response = await fetch(request.url, {
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body: request.body === null || request.body === undefined
        ? undefined
        : 'text' in request.body
          ? request.body.text
          : base64Buffer(request.body.base64),
      ...(cancel.signal === undefined ? {} : { signal: cancel.signal }),
      lynxExtension: { useStreaming: true },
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
