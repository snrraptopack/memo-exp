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
 * - Any other Lynx host, such as Lynx Explorer on a phone, makes requests with Lynx's own
 *   `lynx.fetch` (`lynxNetwork`).
 * - A host with neither fails each request with a message saying so (`noNetwork`).
 */
import type { BTSPageRuntime } from '@lynx-js/lynx-runtime';
import { desktopBridgeSend } from '../bridge';
import { base64ToBytes, bytesToBase64 } from '../web-platform/bytes';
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

/** Serve the main thread's requests with the network this host offers. */
export function serveNetwork(page: BTSPageRuntime): void {
  const network = chooseNetwork(page);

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
  const send = desktopBridgeSend();
  if (page.getInitData<HostNetworkData>().network === 'host' && send !== undefined) {
    return hostNetwork(send, page);
  }

  if (typeof lynx !== 'undefined' && typeof lynx.fetch === 'function') {
    return lynxNetwork(lynx.fetch as LynxFetch);
  }

  return noNetwork();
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
  readonly signal: AbortSignal;
  /**
   * Ask for the body as a stream, which Lynx gives only when asked (and when the bundle is built
   * with `enableFetchAPIStandardStreaming`, `rsbuild.config.ts`).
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
export function lynxNetwork(fetch: LynxFetch): NetworkChannel {
  const controllers = new Map<number, AbortController>();
  const receivers: ((part: NetworkResponsePart) => void)[] = [];
  const deliver = (part: NetworkResponsePart) => {
    for (const receive of receivers) {
      receive(part);
    }
  };

  async function run(request: NetworkRequest, controller: AbortController): Promise<void> {
    const response = await fetch(request.url, {
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body: request.body === null || request.body === undefined
        ? undefined
        : 'text' in request.body
          ? request.body.text
          : base64Buffer(request.body.base64),
      signal: controller.signal,
      lynxExtension: { useStreaming: true },
    });

    const headers: [string, string][] = [];
    response.headers.forEach((value, name) => {
      headers.push([name.toLowerCase(), value]);
    });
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
    if (reader === undefined) {
      deliver({ id: request.id, kind: 'chunk', base64: bytesToBase64(new Uint8Array(await response.arrayBuffer())) });
    } else {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value !== undefined) {
          deliver({ id: request.id, kind: 'chunk', base64: bytesToBase64(value instanceof Uint8Array ? value : new Uint8Array(value)) });
        }
      }
    }

    deliver({ id: request.id, kind: 'end' });
  }

  return {
    send(request) {
      const controller = new AbortController();
      controllers.set(request.id, controller);

      run(request, controller)
        .catch((error: unknown) => {
          // A request called off sends nothing more: the main thread has already stopped waiting.
          if (!controller.signal.aborted) {
            deliver({ id: request.id, kind: 'error', message: messageOf(error) });
          }
        })
        .finally(() => {
          controllers.delete(request.id);
        });
    },
    abort(id) {
      controllers.get(id)?.abort();
      controllers.delete(id);
    },
    onResponse(receive) {
      receivers.push(receive);
      return () => {
        receivers.splice(receivers.indexOf(receive), 1);
      };
    },
  };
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
