/**
 * The main thread's end of the network: `fetch`'s requests, and `WebSocket`'s sockets, go to the
 * background thread as messages, and what comes back comes the same way (`messages.ts`).
 */
import { isDestroyed, onMessage, sendMessage as sendToBackground } from '@lynx-js/lynx-runtime/mts';
import { installNetworkPlatform } from '../web-platform/network';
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

/** The channel to the background thread, for `createFetch`. */
export function backgroundChannel(): NetworkChannel {
  return {
    send(request) {
      sendMessage<NetworkRequest>(NETWORK_REQUEST, request);
    },
    abort(id) {
      sendMessage<NetworkAbort>(NETWORK_ABORT, { id });
    },
    onResponse(receive) {
      return onMessage<NetworkResponsePart>(NETWORK_RESPONSE, receive);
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
export function backgroundSockets(): SocketChannel {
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
      return onMessage<SocketEvent>(SOCKET_EVENT, receive);
    },
  };
}
