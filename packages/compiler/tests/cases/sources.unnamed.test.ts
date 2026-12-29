/**
 * A source reached in a way the compiler cannot name: a computed key, a class instance, a `Map`, a
 * call. Each read waits while the source loads, as a named one does (rule 8), where it threw
 * `UnresolvedDataReadError` before. The runtime treats only that error, or the failure of a source
 * it read, as waiting (`wiki/decisions.md`, 2026-11-11, "one runtime catch"; `compiler/sources.md`,
 * "Reads the compiler cannot name").
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const shown = (container: HTMLElement, observation: number) => {
  expect(container.querySelector('p')?.textContent).toBe(['loading', 'Ada'][observation]);
};

behaves('unnamed reads: a computed key waits for the source it reaches', {
  source: `
    import { $fetch, Group } from '@auwla/data';
    export function App() {
      const queries = { user: $fetch('/unnamed/key') };
      let tab = 'user';
      return <Group pending={() => <p>loading</p>}><p>{queries[tab].name}</p></Group>;
    }`,
  steps: [{ respond: '/unnamed/key', value: { name: 'Ada' } }],
  check: shown,
});

behaves('unnamed reads: a field of a class instance waits for its source', {
  source: `
    import { $fetch, Group } from '@auwla/data';
    class Store { constructor() { this.user = $fetch('/unnamed/class'); } }
    export function App() {
      const store = new Store();
      return <Group pending={() => <p>loading</p>}><p>{store.user.name}</p></Group>;
    }`,
  steps: [{ respond: '/unnamed/class', value: { name: 'Ada' } }],
  check: shown,
});

behaves('unnamed reads: a Map entry waits for its source', {
  source: `
    import { $fetch, Group } from '@auwla/data';
    export function App() {
      const sources = new Map([['user', $fetch('/unnamed/map')]]);
      return <Group pending={() => <p>loading</p>}><p>{sources.get('user').name}</p></Group>;
    }`,
  steps: [{ respond: '/unnamed/map', value: { name: 'Ada' } }],
  check: shown,
});

behaves('unnamed reads: a call returning a source waits for it', {
  source: `
    import { $fetch, Group } from '@auwla/data';
    const user = $fetch('/unnamed/call');
    const sources = [() => user];
    export function App() {
      return <Group pending={() => <p>loading</p>}><p>{sources[0]().name}</p></Group>;
    }`,
  steps: [{ respond: '/unnamed/call', value: { name: 'Ada' } }],
  check: shown,
});

behaves('unnamed reads: a failed source reached through a Map shows the error view', {
  source: `
    import { $fetch, Group } from '@auwla/data';
    export function App() {
      const sources = new Map([['user', $fetch('/unnamed/failed')]]);
      return <Group pending={() => <p>loading</p>} error={() => <p>failed</p>}><p>{sources.get('user').name}</p></Group>;
    }`,
  steps: [{ respond: '/unnamed/failed', status: 500, value: { message: 'no' } }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(['loading', 'failed'][observation]);
  },
});

// The read starts only when a later write chooses its branch, through a helper the compiler sees.
behaves('unnamed reads: a read that starts after mount waits too', {
  source: `
    import { $fetch, Group } from '@auwla/data';
    const sources = new Map([['user', $fetch('/unnamed/later')]]);
    function name(user) { return user.name; }
    export function App() {
      let shown = true;
      return <Group pending={() => <p>loading</p>}><p>{shown ? 'ok' : name(sources.get('user'))}</p>
        <button onClick={() => { shown = false; }}>show</button></Group>;
    }`,
  steps: [{ click: 'button' }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(['ok', 'loading'][observation]);
  },
});

// The same reads in a statement that builds a value. In Kasa, "last seen today at 14:05" is worked out in an `if`, by a
// helper that reads the person's time zone, which was still on its way: the chat showed its error view.
const ZONE = `
    import { $fetch, Group } from '@auwla/data';
    const settings = new Map([['zone', $fetch('/unnamed/zone')]]);
    const timeIn = (at) => at + ' ' + settings.get('zone').name;`;

behaves('unnamed reads: a value built in an `if` waits for what a helper reads', {
  source: `${ZONE}
    export function App() {
      const user = $fetch('/unnamed/user');
      let status = '';
      if (user.online) status = 'online';
      else status = 'last seen ' + timeIn(user.seen);
      return <Group pending={() => <p>loading</p>} error={() => <p>failed</p>}><p>{status}</p></Group>;
    }`,
  steps: [
    { respond: '/unnamed/user', value: { name: 'Ada', online: false, seen: 5 } },
    { respond: '/unnamed/zone', value: { name: 'UTC' } },
  ],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(['loading', 'loading', 'last seen 5 UTC'][observation]);
  },
});

behaves('unnamed reads: a value built in an `if` that names no source waits too', {
  source: `${ZONE}
    export function App() {
      let late = true;
      let status = 'none';
      if (late) status = timeIn(3);
      return <Group pending={() => <p>loading</p>}><p>{status}</p>
        <button onClick={() => { late = !late; }}>late</button></Group>;
    }`,
  steps: [{ respond: '/unnamed/zone', value: { name: 'UTC' } }, { click: 'button' }, { click: 'button' }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(['loading', '3 UTC', 'none', '3 UTC'][observation]);
  },
});

behaves('unnamed reads: a loop that had to wait part of the way starts over', {
  source: `${ZONE}
    export function App() {
      const lines = [];
      for (const at of [1, 2, 3]) {
        lines.push(at === 1 ? 'first' : timeIn(at));
      }
      return <Group pending={() => <p>loading</p>}><p>{lines.join(', ')}</p></Group>;
    }`,
  steps: [{ respond: '/unnamed/zone', value: { name: 'UTC' } }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(['loading', 'first, 2 UTC, 3 UTC'][observation]);
  },
});

behaves('unnamed reads: a `switch` with a `break`, and what is built from its value', {
  source: `${ZONE}
    export function App() {
      let kind = 'late';
      let status = '';
      switch (kind) {
        case 'late': {
          const words = timeIn(4);
          status = words;
          break;
        }
        default: status = 'none';
      }
      let shout = '';
      if (status !== '') shout = status + '!';
      return <Group pending={() => <p>loading</p>}><p>{shout}</p>
        <button onClick={() => { kind = 'never'; }}>never</button></Group>;
    }`,
  steps: [{ respond: '/unnamed/zone', value: { name: 'UTC' } }, { click: 'button' }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(['loading', '4 UTC!', 'none!'][observation]);
  },
});

// The helper's own file loads the source, and this one only calls the helper.
behaves('unnamed reads: a value built in an `if` waits for what a helper of another file reads', {
  modules: {
    './time.ts': `
      import { $fetch } from '@auwla/data';
      export const preferences = $fetch('/unnamed/preferences');
      export function seenText(time, now) {
        if (time === 0) return 'offline';
        return now - time < 1 ? 'just now' : 'at ' + time + ' ' + preferences.zone;
      }`,
  },
  source: `
    import { $fetch, Group } from '@auwla/data';
    import { seenText } from './time.ts';
    function View() {
      const chat = $fetch('/unnamed/chat');
      const peer = chat.kind === 'direct' ? chat.members.find((member) => member.id === chat.peer) ?? null : null;
      let status = '';
      if (peer !== null) status = peer.online ? 'online' : seenText(peer.seen, 9);
      else status = chat.members.length + ' members';
      return <p>{chat.title}: {status}</p>;
    }
    export function App() {
      return <Group pending={() => <p>loading</p>} error={({ error }) => <p>{error.message}</p>}><View suspend /></Group>;
    }`,
  steps: [
    { respond: '/unnamed/chat', value: { title: 'Ama', kind: 'direct', peer: 2, members: [{ id: 2, online: false, seen: 5 }] } },
    { respond: '/unnamed/preferences', value: { zone: 'UTC' } },
  ],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(['loading', 'loading', 'Ama: at 5 UTC'][observation]);
  },
});
