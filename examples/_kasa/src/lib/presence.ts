import { joinPresence } from '#server-functions';

// Who is online, shared by every screen. `Shell` connects once the person is signed in.

export const presence = {
  online: new Set<string>(),
  /** Last seen times heard over the socket, newer than what the people list holds. */
  lastSeen: new Map<string, number>(),
  status: 'connecting' as string,
};

export function isOnline(userId: string | null) {
  return userId !== null && presence.online.has(userId);
}

export function lastSeenOf(userId: string, fallback: number) {
  return Math.max(presence.lastSeen.get(userId) ?? 0, fallback);
}

/** Joins the presence room. Returns a function that leaves it. */
export function connectPresence(myId: string) {
  const room = joinPresence();

  room.onMessage((event) => {
    if ('online' in event) {
      // The snapshot on join and after each reconnect.
      presence.online.clear();
      for (const id of event.online) presence.online.add(id);
      presence.online.add(myId);
      // Announce ourselves on every (re)join, so the others mark us online again.
      void room.send('hello').catch(() => {});
      return;
    }
    if (event.type === 'online') {
      presence.online.add(event.userId);
    } else if (event.type === 'offline') {
      presence.online.delete(event.userId);
      presence.lastSeen.set(event.userId, event.lastSeen);
    }
  });

  // Keeps `last seen` fresh, so a tab that vanished without saying goodbye drops off in time.
  const pinger = setInterval(() => {
    // Asked here and not above: `connectPresence` runs in an effect, which would then start over, with a new
    // connection, each time this one opens.
    if ($track(room).status === 'open') void room.send('ping').catch(() => {});
  }, 30_000);

  return () => {
    clearInterval(pinger);
    room.close();
  };
}
