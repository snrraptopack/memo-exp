/**
 * The main thread's `WebSocket` (`lynx/web-platform/websocket.ts`), tested in Bun against a real
 * socket server.
 *
 * The socket channel it uses is played two ways: by Bun's own `WebSocket`, as the desktop host's
 * Node one would be (`bunSockets`), and by the phone's network (`lynxSockets`) over a stand-in for
 * Lynx's native WebSocket module that is itself backed by Bun's `WebSocket` (`fakeLynxModule`).
 * The messages between them are the ones the two threads exchange.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { lynxSockets, noSockets, type LynxEventEmitter, type LynxSocketModule } from '../../lynx/network/background-sockets';
import type { SocketChannel, SocketEvent } from '../../lynx/network/messages';
import { Blob } from '../../lynx/web-platform/blob';
import type { Event, EventTarget } from '../../lynx/web-platform/events';
import { createWebSocketClass, type CloseEvent, type MessageEvent } from '../../lynx/web-platform/websocket';

let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(request, bunServer) {
      const protocol = request.headers.get('sec-websocket-protocol')?.split(',')[0]?.trim();
      const upgraded = bunServer.upgrade(request, {
        data: undefined,
        ...(protocol === undefined ? {} : { headers: { 'sec-websocket-protocol': protocol } }),
      });
      return upgraded ? undefined : new globalThis.Response('not a socket', { status: 400 });
    },
    websocket: {
      // Echo every message; "close please" makes the server close with a code of its own.
      message(socket, message) {
        if (message === 'close please') {
          socket.close(4001, 'asked to');
          return;
        }
        socket.send(message);
      },
    },
  });
});

afterAll(() => {
  server.stop(true);
});

/** The server's address, as a ws URL. */
function socketURL(): string {
  return `ws://127.0.0.1:${server.port}/`;
}

/** A socket channel over Bun's `WebSocket`, as the desktop host's channel is over Node's. */
function bunSockets(): SocketChannel {
  const receivers: ((event: SocketEvent) => void)[] = [];
  const sockets = new Map<number, globalThis.WebSocket>();
  const deliver = (event: SocketEvent) => receivers.forEach((receive) => receive(event));

  return {
    open({ id, url, protocols }) {
      const socket = new globalThis.WebSocket(url, [...protocols]);
      socket.binaryType = 'arraybuffer';
      sockets.set(id, socket);
      socket.onopen = () => deliver({ id, kind: 'open', protocol: socket.protocol, extensions: socket.extensions });
      socket.onmessage = (event) => deliver({
        id,
        kind: 'message',
        data: typeof event.data === 'string' ? { text: event.data } : { base64: Buffer.from(event.data as ArrayBuffer).toString('base64') },
      });
      socket.onerror = () => deliver({ id, kind: 'error', message: 'the connection failed' });
      socket.onclose = (event) => deliver({ id, kind: 'close', code: event.code, reason: event.reason, wasClean: event.wasClean });
    },
    send({ id, data }) {
      sockets.get(id)?.send('text' in data ? data.text : Buffer.from(data.base64, 'base64'));
    },
    close({ id, code, reason }) {
      sockets.get(id)?.close(code, reason);
    },
    onEvent(receive) {
      receivers.push(receive);
      return () => receivers.splice(receivers.indexOf(receive), 1);
    },
  };
}

/** Wait for `socket`'s next `type` event. */
function next<T extends Event = Event>(socket: EventTarget, type: string): Promise<T> {
  return new Promise((resolve) => socket.addEventListener(type, (event) => resolve(event as T), { once: true }));
}

it('opens, sends and receives text, and closes cleanly with a code and reason', async () => {
  const WebSocket = createWebSocketClass(bunSockets);
  const socket = new WebSocket(socketURL());
  expect(socket.readyState).toBe(WebSocket.CONNECTING);
  expect(() => socket.send('too soon')).toThrow('before it is open');

  await next(socket, 'open');
  expect(socket.readyState).toBe(WebSocket.OPEN);

  const received: string[] = [];
  socket.onmessage = (event) => received.push((event as MessageEvent).data as string);
  socket.send('hello');
  await next(socket, 'message');
  expect(received).toEqual(['hello']);

  socket.close(1000, 'done');
  expect(socket.readyState).toBe(WebSocket.CLOSING);
  const closed = await next<CloseEvent>(socket, 'close');
  expect(socket.readyState).toBe(WebSocket.CLOSED);
  expect({ code: closed.code, reason: closed.reason, wasClean: closed.wasClean }).toEqual({ code: 1000, reason: 'done', wasClean: true });
});

it('sends bytes, and receives them as an ArrayBuffer or a Blob', async () => {
  const WebSocket = createWebSocketClass(bunSockets);
  const socket = new WebSocket(socketURL());
  await next(socket, 'open');

  socket.binaryType = 'arraybuffer';
  socket.send(new Uint8Array([1, 2, 255]));
  const asBuffer = await next<MessageEvent>(socket, 'message');
  expect([...new Uint8Array(asBuffer.data as ArrayBuffer)]).toEqual([1, 2, 255]);

  socket.binaryType = 'blob';
  socket.send(new Blob([new Uint8Array([7, 8])]));
  const asBlob = await next<MessageEvent>(socket, 'message');
  expect(asBlob.data).toBeInstanceOf(Blob);
  expect([...new Uint8Array(await (asBlob.data as Blob).arrayBuffer())]).toEqual([7, 8]);

  socket.close();
  await next(socket, 'close');
});

it('reports the close code and reason the server gives', async () => {
  const WebSocket = createWebSocketClass(bunSockets);
  const socket = new WebSocket(socketURL());
  await next(socket, 'open');
  socket.send('close please');
  const closed = await next<CloseEvent>(socket, 'close');
  expect({ code: closed.code, reason: closed.reason }).toEqual({ code: 4001, reason: 'asked to' });
});

it('agrees on a subprotocol', async () => {
  const WebSocket = createWebSocketClass(bunSockets);
  const socket = new WebSocket(socketURL(), ['chat', 'other']);
  await next(socket, 'open');
  expect(socket.protocol).toBe('chat');
  socket.close();
  await next(socket, 'close');
});

it('fails a socket the server refuses, with an error and then an unclean close', async () => {
  const WebSocket = createWebSocketClass(bunSockets);
  const socket = new WebSocket('ws://127.0.0.1:9/');
  const order: string[] = [];
  socket.onerror = () => order.push('error');
  const closed = await new Promise<CloseEvent>((resolve) => {
    socket.onclose = (event) => {
      order.push('close');
      resolve(event as CloseEvent);
    };
  });
  expect(order).toEqual(['error', 'close']);
  expect(closed.wasClean).toBe(false);
});

it('works out its URL as a browser does, and refuses the ones a browser refuses', () => {
  const opened: string[] = [];
  const WebSocket = createWebSocketClass(() => ({
    open: ({ url }) => opened.push(url),
    send() {},
    close() {},
    onEvent: () => () => {},
  }));
  // The page's location, put in place as the web platform puts it (a property of the global
  // object) and taken out again after: plain assignment does nothing where the runtime already
  // has a `location` it will not let go of.
  const before = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', {
    value: { href: 'https://chat.example/channels/general' },
    configurable: true,
    writable: true,
  });
  try {
    new WebSocket('/_aw/live');
    new WebSocket('http://localhost:3001/socket');
  } finally {
    if (before === undefined) {
      delete (globalThis as { location?: unknown }).location;
    } else {
      Object.defineProperty(globalThis, 'location', before);
    }
  }
  expect(opened).toEqual(['wss://chat.example/_aw/live', 'ws://localhost:3001/socket']);

  expect(() => new WebSocket('ftp://example.com/')).toThrow('ws or wss');
  expect(() => new WebSocket('ws://example.com/#part')).toThrow('fragment');
  expect(() => new WebSocket('ws://example.com/', ['a', 'a'])).toThrow('twice');
  expect(() => new WebSocket('ws://example.com/', ['not ok'])).toThrow('subprotocol');
});

it('checks close codes and reasons as a browser does', () => {
  const WebSocket = createWebSocketClass(() => ({ open() {}, send() {}, close() {}, onEvent: () => () => {} }));
  const socket = new WebSocket('ws://example.com/');
  expect(() => socket.close(1001)).toThrow('1000 or 3000 to 4999');
  expect(() => socket.close(1000, 'x'.repeat(124))).toThrow('123 bytes');
});

it('fails every socket on a host with none', async () => {
  const WebSocket = createWebSocketClass(noSockets);
  const socket = new WebSocket('ws://example.com/');
  const closed = await next<CloseEvent>(socket, 'close');
  expect(closed.code).toBe(1006);
});

/**
 * A stand-in for Lynx's native WebSocket module and its `GlobalEventEmitter`, each socket backed
 * by Bun's `WebSocket`. It sends the events `@lynx-js/websocket` documents: `websocketOpen`,
 * `websocketMessage`, `websocketClosed` and `websocketFailed`, each carrying the socket's number.
 */
function fakeLynxModule() {
  const listeners = new Map<string, ((event: never) => void)[]>();
  const emit = (name: string, event: object) => listeners.get(name)?.forEach((listener) => listener(event as never));
  const sockets = new Map<number, globalThis.WebSocket>();

  const events: LynxEventEmitter = {
    addListener(name, listener) {
      listeners.set(name, [...(listeners.get(name) ?? []), listener]);
    },
  };
  const module: LynxSocketModule = {
    connect(url, protocols, _options, id) {
      const socket = new globalThis.WebSocket(url, [...protocols]);
      sockets.set(id, socket);
      socket.onopen = () => emit('websocketOpen', { id, protocol: socket.protocol });
      socket.onmessage = (event) => emit('websocketMessage', { id, type: 'text', data: event.data });
      socket.onerror = () => emit('websocketFailed', { id, message: 'connection refused' });
      socket.onclose = (event) => {
        if (event.wasClean) {
          emit('websocketClosed', { id, code: event.code, reason: event.reason });
        }
      };
    },
    send(data, id) {
      sockets.get(id)?.send(data);
    },
    close(code, reason, id) {
      sockets.get(id)?.close(code, reason);
    },
  };
  return { module, events, emit };
}

it("opens, sends and closes over Lynx's native WebSocket module", async () => {
  const lynx = fakeLynxModule();
  const WebSocket = createWebSocketClass(() => lynxSockets(lynx.module, lynx.events));
  const socket = new WebSocket(socketURL());
  await next(socket, 'open');

  socket.send('from the phone');
  const echoed = await next<MessageEvent>(socket, 'message');
  expect(echoed.data).toBe('from the phone');

  socket.close(1000, 'bye');
  const closed = await next<CloseEvent>(socket, 'close');
  expect({ code: closed.code, reason: closed.reason, wasClean: closed.wasClean }).toEqual({ code: 1000, reason: 'bye', wasClean: true });
});

it("fails a byte message on Lynx's module, which sends only text", async () => {
  const lynx = fakeLynxModule();
  const WebSocket = createWebSocketClass(() => lynxSockets(lynx.module, lynx.events));
  const socket = new WebSocket(socketURL());
  await next(socket, 'open');

  socket.send(new Uint8Array([1]));
  const closed = await next<CloseEvent>(socket, 'close');
  expect(closed.wasClean).toBe(false);
  expect(closed.reason).toContain('only text');
});

it("reports a socket Lynx's module fails, and ignores events for sockets that are not the page's", async () => {
  const lynx = fakeLynxModule();
  const WebSocket = createWebSocketClass(() => lynxSockets(lynx.module, lynx.events));
  const socket = new WebSocket('ws://127.0.0.1:9/');
  const order: string[] = [];
  socket.addEventListener('error', () => order.push('error'));

  // A socket of someone else's, such as a dev server's hot reload, numbered as the page's first.
  lynx.emit('websocketOpen', { id: 1, protocol: '' });

  const closed = await next<CloseEvent>(socket, 'close');
  expect(order).toEqual(['error']);
  expect(socket.readyState).toBe(WebSocket.CLOSED);
  expect(closed.wasClean).toBe(false);
});
