import crossws from 'crossws/adapters/node';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { matchesSocket, socketHost } from './host';
import { MAX_MESSAGE_BYTES } from './room';
import { isLiveSocketUpgrade } from '../live-session';

interface Application {
  fetch(request: Request, options?: { platform?: unknown }): Promise<Response>;
}

/** The generated listener passes its normal Web Request and the native upgrade socket. */
export function attachNodeSockets<T extends Application>(application: T, endpoints: readonly string[]) {
  const host = socketHost((request, platform) => application.fetch(request, { platform }));
  const adapter = crossws({ hooks: host.hooks, serverOptions: { maxPayload: MAX_MESSAGE_BYTES } });
  const paths = new Set(endpoints);

  async function handleUpgrade(request: Request, incoming: IncomingMessage, socket: Duplex, head: Buffer, platform: unknown = { incoming, socket }): Promise<void> {
    if (!matchesSocket(request, paths) && !isLiveSocketUpgrade(request)) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    if (socket.destroyed || !socket.writable) {
      return;
    }

    const onEarlyClose = () => {
      void host.cancelPending(request);
    };
    socket.once('close', onEarlyClose);
    host.platform(request, platform);
    try {
      await adapter.handleUpgrade(incoming, socket, head, request);
    } finally {
      socket.off('close', onEarlyClose);
      // If the client disconnected or handshake failed before `hooks.open(peer)` ran, release any
      // reserved live-session slot or prepared room session immediately.
      await host.cancelPending(request);
    }
  }

  return Object.assign(application, {
    handleUpgrade,
    closeSockets() {
      host.invalidateUpgrades();
      return adapter.close(1012, 'Server reloaded');
    },
  });
}
