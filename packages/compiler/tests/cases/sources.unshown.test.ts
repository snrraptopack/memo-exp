/** A request that failed where no `error` is written (`packages/data/src/unshown-failure.ts`). */
import { expect } from 'bun:test';
import { requestedUrls } from '../harness/requests';
import { behaves } from '../harness/run';

const FAILED = 'Network request failed';

for (const suspend of ['suspend', '']) {
  const where = suspend === '' ? 'a place that reads data' : 'a suspended region';

  // On a phone without its server, a new page slid in with its "Back" and "loading", and the failure took all of it away.
  behaves(`${where} without an error policy still says that it waits, and asks again`, {
    source: `
      import { $fetch, Group } from '@auwla/data';
      function Name() {
        const user = $fetch('/user');
        return <article ${suspend}><h1>Chat</h1><p>{user.name}</p></article>;
      }
      export function App() {
        return <main><a>Back</a><Group pending={() => <i>loading</i>}><Name /></Group></main>;
      }`,
    steps: [
      { rejectRequest: '/user', message: 'offline' },
      { advance: 1000 },
      { rejectRequest: '/user', message: 'offline' },
      { advance: 2000 },
      { respond: '/user', value: { name: 'Ada' } },
    ],
    // Told once, not at each attempt.
    reports: [FAILED],
    check(container, observation) {
      expect(container.querySelector('i')?.textContent).toBe(observation < 5 ? 'loading' : undefined);
      expect(container.querySelector('a')?.textContent).toBe('Back');
      expect(container.querySelector('p')?.textContent).toBe(observation < 5 ? (suspend === '' ? 'loading' : undefined) : 'Ada');
      expect(requestedUrls()).toHaveLength([1, 1, 2, 2, 3, 3][observation]!);
    },
  });

  behaves(`${where} without an error policy does not ask again for what the server refused`, {
    source: `
      import { $fetch, Group } from '@auwla/data';
      function Name() {
        const user = $fetch('/user');
        return <article ${suspend}><p>{user.name}</p></article>;
      }
      export function App() {
        return <main><Group pending={() => <i>loading</i>}><Name /></Group></main>;
      }`,
    steps: [{ respond: '/user', value: { message: 'no such user' }, status: 404 }, { advance: 5000 }],
    reports: ['no such user'],
    check(container) {
      expect(container.textContent).toBe('loading');
      expect(requestedUrls()).toHaveLength(1);
    },
  });

  behaves(`${where} without an error policy keeps its data when a later request fails`, {
    source: `
      import { $fetch, $track, Group } from '@auwla/data';
      function Name() {
        const user = $fetch('/user');
        return <article ${suspend}><button onClick={() => { $track(user).refresh(); }} /><p>{user.name}</p></article>;
      }
      export function App() {
        return <main><Group pending={() => <i>loading</i>}><Name /></Group></main>;
      }`,
    steps: [
      { respond: '/user', value: { name: 'Ada' } },
      { click: 'button' },
      { rejectRequest: '/user', message: 'offline' },
      { advance: 1000 },
      { respond: '/user', value: { name: 'Bo' } },
    ],
    reports: [FAILED],
    check(container, observation) {
      expect(container.textContent).toBe(['loading', 'Ada', 'Ada', 'Ada', 'Ada', 'Bo'][observation]!);
    },
  });
}

behaves('several places of one failed request report it once and ask for it once', {
  source: `
    import { $fetch, Group } from '@auwla/data';
    const user = $fetch('/user');
    export function App() {
      return <main><b>{user.name}</b><Group pending={() => <i>loading</i>}><p>{user.name}</p><p title={user.name}>{user.age}</p></Group></main>;
    }`,
  steps: [
    { rejectRequest: '/user', message: 'offline' },
    { advance: 1000 },
    { respond: '/user', value: { name: 'Ada', age: 9 } },
  ],
  reports: [FAILED],
  check(container, observation) {
    expect(container.textContent).toBe(observation < 3 ? 'loading'.repeat(2) : 'AdaAda9');
    expect(requestedUrls()).toHaveLength(observation < 2 ? 1 : 2);
  },
});

// Only the `error` of the one around the whole app reaches the page, which sets its own `pending` in another file and is
// opened by its address. The sidebar has both of its own.
behaves('a Group around the whole app says what a failure shows wherever nothing nearer does', {
  url: '/',
  source: `
    import { Group } from '@auwla/data';
    import { ChatPage } from './ChatPage';
    import { Sidebar } from './Sidebar';
    export function App() {
      return <Group pending={() => <i>app waits</i>} error={({ retry }) => <button id="retry" onClick={retry}>app failed</button>}>
        <main>
          <a id="open" route-to={{ path: '/chats/:id', params: { id: '7' } }}>open</a>
          <Sidebar />
          <h1 route="/">Home</h1>
          <ChatPage route="/chats/:id" />
        </main>
      </Group>;
    }`,
  modules: {
    './ChatPage.tsx': `
      import { $fetch, Group } from '@auwla/data';
      import { route } from '@auwla/router';
      function Chat({ id }) {
        const chat = $fetch('/chats/' + id);
        return <section id="chat">{chat.title}</section>;
      }
      export function ChatPage() {
        const id = route.params.id;
        return <Group pending={() => <b>page waits</b>}><Chat id={id} suspend /></Group>;
      }`,
    './Sidebar.tsx': `
      import { $fetch, Group } from '@auwla/data';
      export function Sidebar() {
        const people = $fetch('/people');
        return <aside><Group pending={() => <u>list waits</u>} error={() => <u>list failed</u>}><p>{people.count}</p></Group></aside>;
      }`,
  },
  steps: [
    { rejectRequest: '/people', message: 'offline' },
    { click: '#open', until: 'b' },
    { rejectRequest: '/chats/7', message: 'offline' },
    { click: '#retry' },
    { respond: '/chats/7', value: { title: 'Ada' } },
  ],
  check(container, observation) {
    expect(container.querySelector('aside')!.textContent).toBe(observation === 0 ? 'list waits' : 'list failed');
    const page = [...container.querySelectorAll('main > :not(a):not(aside)')].map((element) => element.textContent).join();
    expect(page).toBe(['Home', 'Home', 'page waits', 'app failed', 'page waits', 'Ada'][observation]!);
  },
});
