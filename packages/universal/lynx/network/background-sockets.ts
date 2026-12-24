/**
 * The background thread's part of `WebSocket`: it opens the main thread's sockets on a network
 * that has sockets, passes on what the main thread sends, and sends back what happens to each
 * socket (`messages.ts`).
 *
 * Which network, as for requests (`background.ts`):
 *
 * - The desktop host's (Node's `WebSocket`), over Lynxtron's bridge, when the page's start data
 *   says the host opens the page's sockets (`sockets: 'host'`, `host-network.js`).
 * - Lynx's own on a phone: the native `LynxWebSocketModule`, which Lynx has from 2.16 and which
 *   Lynx Explorer uses for its own hot reload; the Android app registers it too (`lynxSockets`).
 * - Otherwise none: each socket fails as it opens, and Auwla's data layer falls back to a streamed
 *   response for its live queries.
 */
import type { BTSPageRuntime } from '@lynx-js/lynx-runtime';
import { hostBridgeSend } from '../host/bridge';
import type { HostNetworkData } from './background';
import {
  SOCKET_CLOSE,
  SOCKET_EVENT,
  SOCKET_OPEN,
  SOCKET_SEND,
  type SocketChannel,
  type SocketClose,
  type SocketEvent,
  type SocketOpen,
  type SocketSend,
} from './messages';

/** The close code for a socket that ended without a close from either side (RFC 6455, 7.1.5). */
const ABNORMAL_CLOSE = 1006;

/** Serve the main thread's sockets with the network this host offers. */
export function serveSockets(page: BTSPageRuntime, log?: (line: string) => void): void {
  const sockets = chooseSockets(page, log);

  page.onMessage<SocketOpen>(SOCKET_OPEN, (request) => {
    sockets.open(request);
  });
  page.onMessage<SocketSend>(SOCKET_SEND, (message) => {
    sockets.send(message);
  });
  page.onMessage<SocketClose>(SOCKET_CLOSE, (request) => {
    sockets.close(request);
  });
  sockets.onEvent((event) => {
    page.sendMessage<SocketEvent>(SOCKET_EVENT, event);
  });
}

/** The desktop host's sockets when it offers them, then Lynx's own, then none. */
function chooseSockets(page: BTSPageRuntime, log?: (line: string) => void): SocketChannel {
  const send = hostBridgeSend();
  if (page.getInitData<HostNetworkData>().sockets === 'host' && send !== undefined) {
    return hostSockets(send, page);
  }

  const native = lynxSocketModule();
  if (native !== undefined) {
    return lynxSockets(native.module, native.events, log);
  }

  return noSockets();
}

/**
 * Sockets opened by the desktop host: each request goes over Lynxtron's bridge, and what happens
 * to the socket comes back as a global event.
 */
export function hostSockets(send: (channel: string, value: unknown) => void, page: BTSPageRuntime): SocketChannel {
  return {
    open(request) {
      send(SOCKET_OPEN, request);
    },
    send(message) {
      send(SOCKET_SEND, message);
    },
    close(request) {
      send(SOCKET_CLOSE, request);
    },
    onEvent(receive) {
      return page.onGlobalEvent<[SocketEvent]>(SOCKET_EVENT, (event) => {
        receive(event);
      });
    },
  };
}

/**
 * Lynx's native WebSocket module, as `@lynx-js/websocket` (Lynx's own `WebSocket` for the
 * background thread) uses it: a socket is a number the page picks, and what happens to it comes
 * as global events carrying that number.
 */
export interface LynxSocketModule {
  connect(url: string, protocols: readonly string[], options: object, id: number): void;
  send(data: string, id: number): void;
  close(code: number, reason: string, id: number): void;
}

/** The native module's events, by name, each with what it carries. */
interface LynxSocketEvents {
  websocketOpen: { readonly id: number; readonly protocol?: string };
  websocketMessage: { readonly id: number; readonly type?: string; readonly data: unknown };
  websocketClosed: { readonly id: number; readonly code?: number; readonly reason?: string };
  websocketFailed: { readonly id: number; readonly message?: string };
}

/** Lynx's `GlobalEventEmitter`, which the native module's events come through. */
export interface LynxEventEmitter {
  addListener(name: string, listener: (event: never) => void): void;
}

/** The native WebSocket module and its events, when this Lynx has them. */
function lynxSocketModule(): { module: LynxSocketModule; events: LynxEventEmitter } | undefined {
  const module = (typeof NativeModules === 'undefined' ? undefined : NativeModules.LynxWebSocketModule) as LynxSocketModule | undefined;
  if (module === undefined || typeof lynx === 'undefined' || typeof lynx.getJSModule !== 'function') {
    return undefined;
  }
  const events = lynx.getJSModule('GlobalEventEmitter') as LynxEventEmitter | undefined;
  return events === undefined ? undefined : { module, events };
}

/**
 * The socket numbers the native module gets start here, past any a page's own code could pick
 * (`@lynx-js/websocket` counts from 1), since the module's events reach every listener.
 */
const LYNX_SOCKET_BASE = 1_000_000;

/** Sockets opened by Lynx's native WebSocket module, as on a phone. */
export function lynxSockets(module: LynxSocketModule, events: LynxEventEmitter, log?: (line: string) => void): SocketChannel {
  const receivers: ((event: SocketEvent) => void)[] = [];
  /** The page's sockets still open or opening, from the native module's number to the page's. */
  const open = new Map<number, number>();

  const deliver = (event: SocketEvent) => {
    for (const receive of receivers) {
      receive(event);
    }
  };

  /** Listen for the native module's `name` events about this page's sockets. */
  function listen<Name extends keyof LynxSocketEvents>(name: Name, handle: (id: number, event: LynxSocketEvents[Name]) => void) {
    events.addListener(name, ((event: LynxSocketEvents[Name]) => {
      const id = open.get(event.id);
      if (id !== undefined) {
        handle(id, event);
      }
    }) as (event: never) => void);
  }

  listen('websocketOpen', (id, event) => {
    log?.(`socket #${id}: open`);
    deliver({ id, kind: 'open', protocol: event.protocol ?? '', extensions: '' });
  });
  listen('websocketMessage', (id, event) => {
    // The module passes text messages as strings. `@lynx-js/websocket` does not yet take binary
    // ones either; anything that is not a string is passed on as its text.
    deliver({ id, kind: 'message', data: { text: typeof event.data === 'string' ? event.data : String(event.data) } });
  });
  listen('websocketClosed', (id, event) => {
    log?.(`socket #${id}: closed ${event.code ?? ABNORMAL_CLOSE}`);
    open.delete(LYNX_SOCKET_BASE + id);
    deliver({ id, kind: 'close', code: event.code ?? ABNORMAL_CLOSE, reason: event.reason ?? '', wasClean: true });
  });
  listen('websocketFailed', (id, event) => {
    const message = event.message ?? 'the connection failed';
    console.error(`auwla network: socket #${id} failed: ${message}`);
    open.delete(LYNX_SOCKET_BASE + id);
    deliver({ id, kind: 'error', message });
    deliver({ id, kind: 'close', code: ABNORMAL_CLOSE, reason: message, wasClean: false });
  });

  /** End socket `id` here, as failed: the native module will say nothing more about it. */
  function fail(id: number, message: string) {
    console.error(`auwla network: socket #${id} failed: ${message}`);
    if (open.delete(LYNX_SOCKET_BASE + id)) {
      try {
        module.close(ABNORMAL_CLOSE, message, LYNX_SOCKET_BASE + id);
      } catch {
        // Already gone on the native side.
      }
    }
    deliver({ id, kind: 'error', message });
    deliver({ id, kind: 'close', code: ABNORMAL_CLOSE, reason: message, wasClean: false });
  }

  return {
    open(request) {
      log?.(`socket #${request.id}: opening ${request.url}`);
      open.set(LYNX_SOCKET_BASE + request.id, request.id);
      try {
        module.connect(request.url, request.protocols, {}, LYNX_SOCKET_BASE + request.id);
      } catch (error) {
        fail(request.id, messageOf(error));
      }
    },
    send(message) {
      if (!open.has(LYNX_SOCKET_BASE + message.id)) {
        return;
      }
      if (!('text' in message.data)) {
        fail(message.id, "Lynx's WebSocket sends only text messages, not bytes.");
        return;
      }
      try {
        module.send(message.data.text, LYNX_SOCKET_BASE + message.id);
      } catch (error) {
        fail(message.id, messageOf(error));
      }
    },
    close(request) {
      if (!open.has(LYNX_SOCKET_BASE + request.id)) {
        return;
      }
      try {
        // The close event comes from the native module once the server answers.
        module.close(request.code ?? 1000, request.reason ?? '', LYNX_SOCKET_BASE + request.id);
      } catch (error) {
        fail(request.id, messageOf(error));
      }
    },
    onEvent(receive) {
      receivers.push(receive);
      return () => {
        receivers.splice(receivers.indexOf(receive), 1);
      };
    },
  };
}

/** Sockets for a host that has none: each fails as it opens. */
export function noSockets(): SocketChannel {
  const receivers: ((event: SocketEvent) => void)[] = [];
  return {
    open(request) {
      const message = 'this Lynx host has no WebSocket for the page to use.';
      for (const receive of receivers) {
        receive({ id: request.id, kind: 'error', message });
        receive({ id: request.id, kind: 'close', code: ABNORMAL_CLOSE, reason: message, wasClean: false });
      }
    },
    send() {},
    close() {},
    onEvent(receive) {
      receivers.push(receive);
      return () => {
        receivers.splice(receivers.indexOf(receive), 1);
      };
    },
  };
}

/** The message of a thrown value. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
