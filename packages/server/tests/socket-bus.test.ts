import { describe, expect, it } from 'bun:test';
import { waitFor } from '../../../test-support/helpers';
import { LiveBusConnection, memoryBus } from '../src/live-bus';
import { replyToSocket } from '../src/websocket/definition';
import { createSocketRooms } from '../src/websocket/room';

function peer() {
  const frames: unknown[] = [];
  return {
    frames,
    send(text: string) {
      frames.push(JSON.parse(text));
    },
    close() {},
  };
}

describe('shared WebSocket rooms', () => {
  it('relays broadcasts and the last local peer’s departure, with room isolation and private replies', async () => {
    const bus = memoryBus();
    const busA = new LiveBusConnection(bus);
    const busB = new LiveBusConnection(bus);
    const a = createSocketRooms();
    const b = createSocketRooms();
    const alice = peer();
    const bob = peer();
    const other = peer();
    const session = {
      initial: () => 'ready',
      message(value: unknown) {
        if (value === 'private') {
          return replyToSocket('only you');
        }
        return value;
      },
      close: () => 'left the room',
    };

    const sender = a.open({ room: 'same', session }, alice, busA);
    const receiver = b.open({ room: 'same', session }, bob, busB);
    const isolated = b.open({ room: 'other', session }, other, busB);
    await waitFor(() => expect([sender.state, receiver.state, isolated.state]).toEqual(['open', 'open', 'open']));

    a.message(sender, JSON.stringify({ id: 1, value: 'private' }));
    a.message(sender, JSON.stringify({ id: 2, value: 'hello' }));
    await waitFor(() => expect(bob.frames).toHaveLength(2));
    expect(alice.frames).toEqual([
      { type: 'ready', value: 'ready' },
      { type: 'result', id: 1, value: 'only you' },
      { type: 'message', value: 'hello' },
      { type: 'result', id: 2, value: 'hello' },
    ]);

    a.close(sender);
    await waitFor(() => expect(bob.frames).toEqual([
      { type: 'ready', value: 'ready' },
      { type: 'message', value: 'hello' },
      { type: 'message', value: 'left the room' },
    ]));
    expect(other.frames).toEqual([{ type: 'ready', value: 'ready' }]);

    b.close(receiver);
    b.close(isolated);
  });

  it('waits for the bus and sends a remote frame received during an initial read after the snapshot', async () => {
    const subscribed = Promise.withResolvers<void>();
    const underlying = memoryBus();
    const remote = new LiveBusConnection({
      publish: underlying.publish,
      async subscribe(receive) {
        underlying.subscribe(receive);
        await subscribed.promise;
      },
    });
    const source = new LiveBusConnection(underlying);
    const host = createSocketRooms();
    const listener = peer();
    const read = Promise.withResolvers<string>();
    let reading = false;

    const connection = host.open({ room: 'same', session: {
      initial() {
        reading = true;
        return read.promise;
      },
      message: () => undefined,
    } }, listener, remote);

    expect(reading).toBe(false);
    subscribed.resolve();
    await waitFor(() => expect(reading).toBe(true));
    await source.publishRoom('same', '{"type":"message","value":"change"}');
    expect(listener.frames).toEqual([]);
    read.resolve('snapshot');

    await waitFor(() => expect(listener.frames).toEqual([
      { type: 'ready', value: 'snapshot' },
      { type: 'message', value: 'change' },
    ]));
    host.close(connection);
  });
});
