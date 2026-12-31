/**
 * The main thread's end of the network: `fetch`'s requests, and `WebSocket`'s sockets, go to the
 * background thread as messages, and what comes back comes the same way (`messages.ts`).
 */
import { isDestroyed, onMessage, sendMessage as sendToBackground } from '@lynx-js/lynx-runtime/mts';
import { installNetworkPlatform } from '../web-platform/network';
import { onceStill } from './arrivals';
import {
  NETWORK_ABORT,
  NETWORK_REQUEST,
  NETWORK_RESPONSE,
  SOCKET_CLOSE,
  SOCKET_EVENT,
  SOCKET_OPEN,
  SOCKET_SEND,
  type NetworkAbort,
  type NetworkChannel,
  type NetworkRequest,
  type NetworkResponsePart,
  type SocketChannel,
  type SocketClose,
  type SocketEvent,
  type SocketOpen,
  type SocketSend,
} from './messages';

/**
 * Send the background thread `message`, unless the page is closing. An app's cleanups run then too,
 * and may close a socket or call off a request, which the closing page does by itself.
 */
function sendMessage<T>(channel: string, message: T): void {
  if (!isDestroyed()) {
    sendToBackground<T>(channel, message);
  }
}

/** Hears of each part of each response, with the request it answers (`saved-data.ts`). */
type ResponseWatcher = (request: NetworkRequest, part: NetworkResponsePart) => void;
let watcher: ResponseWatcher | null = null;

/** Have `watch` hear of the responses, before the app does. */
export function watchResponses(watch: ResponseWatcher | null): void {
  watcher = watch;
}

/** The channel to the background thread, for `createFetch`. */
function backgroundChannel(): NetworkChannel {
  /** The requests under way, by their number. */
  const open = new Map<number, NetworkRequest>();

  return {
    send(request) {
      if (watcher !== null) {
        open.set(request.id, request);
      }
      sendMessage<NetworkRequest>(NETWORK_REQUEST, request);
    },
    abort(id) {
      open.delete(id);
      sendMessage<NetworkAbort>(NETWORK_ABORT, { id });
    },
    onResponse(receive) {
      return onMessage<NetworkResponsePart>(NETWORK_RESPONSE, (part) => onceStill(() => {
        const request = open.get(part.id);
        if (request !== undefined) {
          watcher?.(request, part);
          if (part.kind === 'end' || part.kind === 'error') {
            open.delete(part.id);
          }
        }
        receive(part);
      }));
    },
  };
}

/**
 * The network for a page that asks for it (`renderPage`'s `network`, `page.ts`): `fetch`,
 * `WebSocket` and the rest of the network's web platform, over the channels below.
 */
export function pageNetwork(): void {
  installNetworkPlatform({ network: backgroundChannel, sockets: backgroundSockets });
}

/** The sockets' channel to the background thread, for `WebSocket`. */
function backgroundSockets(): SocketChannel {
  return {
    open(request) {
      sendMessage<SocketOpen>(SOCKET_OPEN, request);
    },
    send(message) {
      sendMessage<SocketSend>(SOCKET_SEND, message);
    },
    close(request) {
      sendMessage<SocketClose>(SOCKET_CLOSE, request);
    },
    onEvent(receive) {
      return onMessage<SocketEvent>(SOCKET_EVENT, (event) => onceStill(() => receive(event)));
    },
  };
}
