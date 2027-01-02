/**
 * Lazy route chunks (`wiki/compiler/routes.md`, "Lazy route chunks"). The harness builds as the
 * browser does (`routedEnvironment: 'client'`), so a component imported only for its routes is
 * loaded by `import()` when its route is first chosen, and before mount when the first route
 * shows it. The reference imports every module up front; the page must be the same either way.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const text = (container: HTMLElement, selector: string) => container.querySelector(selector)?.textContent ?? null;

behaves('lazy routes: a page loads when a link first chooses its route', {
  url: '/',
  modules: {
    './pages/profile.tsx': `export function Profile() { return <h1 id="title">Profile</h1>; }`,
  },
  source: `
    import { Profile } from './pages/profile';
    export function App() {
      return <main>
        <p id="home" route="/">Home</p>
        <Profile route="/profile" />
        <a id="go" route-to="/profile">profile</a>
        <a id="back" route-to="/">home</a>
      </main>;
    }`,
  // A route's first page waits for its module, which a busy machine may load slowly.
  steps: [{ click: '#go', until: '#title' }, { click: '#back' }, { click: '#go' }],
  check(container, observation) {
    expect(text(container, '#home')).toBe(['Home', null, 'Home', null][observation]!);
    expect(text(container, '#title')).toBe([null, 'Profile', null, 'Profile'][observation]!);
  },
});

behaves('lazy routes: a page gets its props, children and params', {
  url: '/people/ada',
  modules: {
    './person.tsx': `
      import { route } from '@auwla/router';
      export function Person(props) {
        return <article><h1 id="name">{props.greeting}, {route.params.id}</h1>{props.children}</article>;
      }`,
  },
  source: `
    import { Person } from './person';
    export function App() {
      let greeting = 'Hello';
      return <main>
        <button id="formal" onClick={() => greeting = 'Good day'}>formal</button>
        <Person route="/people/:id" greeting={greeting}><p id="child">child</p></Person>
        <a id="grace" route-to={{ path: '/people/:id', params: { id: 'grace' } }}>grace</a>
      </main>;
    }`,
  steps: [{ click: '#formal' }, { click: '#grace' }],
  check(container, observation) {
    expect(text(container, '#name')).toBe(['Hello, ada', 'Good day, ada', 'Good day, grace'][observation]!);
    expect(text(container, '#child')).toBe('child');
  },
});

behaves('lazy routes: a page\'s module state lasts across visits, and its own state starts afresh', {
  url: '/counter',
  modules: {
    './counter.tsx': `
      let visits = 0;
      export function Counter() {
        visits++;
        let clicks = 0;
        return <section>
          <p id="visits">{visits}</p>
          <button id="click" onClick={() => clicks++}>{clicks}</button>
        </section>;
      }`,
  },
  source: `
    import { Counter } from './counter';
    export function App() {
      return <main>
        <Counter route="/counter" />
        <p id="home" route="/">Home</p>
        <a id="home-link" route-to="/">home</a>
        <a id="counter" route-to="/counter">counter</a>
      </main>;
    }`,
  steps: [{ click: '#click' }, { click: '#home-link' }, { click: '#counter' }],
  check(container, observation) {
    expect(text(container, '#visits')).toBe(['1', '1', null, '2'][observation]!);
    expect(text(container, '#click')).toBe(['0', '1', null, '0'][observation]!);
  },
});

behaves('lazy routes: pages behind a check load with the route, whichever of them it shows', {
  url: '/',
  modules: {
    './inbox.tsx': 'export function Inbox(props) { return <h1 id="title">Inbox of {props.user.name}</h1>; }',
    './sign-in.tsx': 'export function SignIn(props) { return <button id="title" onClick={props.onDone}>Sign in</button>; }',
  },
  source: `
    import { Inbox } from './inbox';
    import { SignIn } from './sign-in';
    function InboxRoute({ user, onDone }) {
      if (user === null) return <SignIn onDone={onDone} />;
      return <Inbox user={user} />;
    }
    export function App() {
      let user = null;
      const signIn = () => user = { name: 'Ada' };
      return <main>
        <p id="home" route="/">Home</p>
        <InboxRoute route="/inbox" user={user} onDone={signIn} />
        <SignIn route="/sign-in" onDone={signIn} />
        <a id="inbox" route-to="/inbox">inbox</a>
        <a id="sign-in" route-to="/sign-in">sign in</a>
        <button id="rename" onClick={() => user = { name: 'Grace' }}>rename</button>
      </main>;
    }`,
  steps: [{ click: '#inbox', until: '#title' }, { click: '#title' }, { click: '#rename' }, { click: '#sign-in', until: 'button#title' }],
  check(container, observation) {
    expect(text(container, '#title')).toBe([null, 'Sign in', 'Inbox of Ada', 'Inbox of Grace', 'Sign in'][observation]!);
    expect(text(container, '#home')).toBe(observation === 0 ? 'Home' : null);
  },
});

behaves('lazy routes: a lazy page with routes of its own loads its lazy pages too', {
  url: '/settings/profile',
  modules: {
    './settings.tsx': `
      import { Profile } from './profile';
      import { Billing } from './billing';
      export function Settings() {
        return <section>
          <h2>Settings</h2>
          <Profile route="/profile" />
          <Billing route="/billing" />
          <a id="billing" route-to="/settings/billing">billing</a>
        </section>;
      }`,
    './profile.tsx': `export function Profile() { return <p id="page">Profile</p>; }`,
    './billing.tsx': `export function Billing() { return <p id="page" class="billing">Billing</p>; }`,
  },
  source: `
    import { Settings } from './settings';
    export function App() {
      return <main><Settings route="/settings" /><p id="page" route="/">Home</p></main>;
    }`,
  steps: [{ click: '#billing', until: '.billing' }],
  check(container, observation) {
    expect(text(container, '#page')).toBe(['Profile', 'Billing'][observation]!);
    expect(text(container, 'h2')).toBe('Settings');
  },
});

behaves('lazy routes: pages listed side by side each show in their place', {
  // Five pages or more side by side show through one call (`core/emit/route-runs.ts`); a page
  // with a prop keeps its own slot and ends the list, two pages keep a slot each, and what follows
  // is still found.
  url: '/',
  modules: {
    './pages.tsx': `
      export function Home() { return <h1>Home</h1>; }
      export function Docs() { return <><h1 class="docs">Docs</h1><p>two roots</p></>; }
      export function Blog() { return <h1 class="blog">Blog</h1>; }
      export function News() { return <h1 class="news">News</h1>; }
      export function Jobs() { return <h1 class="jobs">Jobs</h1>; }
      export function Shop() { return <h1 class="shop">Shop</h1>; }
      export function Help() { return <h1 class="help">Help</h1>; }`,
    './person.tsx': `export function Person(props) { return <h1 class="person">{props.greeting}</h1>; }`,
  },
  source: `
    import { Home, Docs, Blog, News, Jobs, Shop, Help } from './pages';
    import { Person } from './person';
    export function App() {
      let greeting = 'Hi';
      return <main>
        <nav>
          <a id="docs" route-to="/docs">docs</a><a id="blog" route-to="/blog">blog</a>
          <a id="news" route-to="/news">news</a><a id="jobs" route-to="/jobs">jobs</a>
          <a id="person" route-to="/person">person</a><a id="shop" route-to="/shop">shop</a>
          <a id="help" route-to="/help">help</a><a id="home" route-to="/">home</a>
          <button id="greet" onClick={() => greeting = 'Hello'}>greet</button>
        </nav>
        <section id="pages">
          <header>top</header>
          <Home route="/" /><Docs route="/docs" /><Blog route="/blog" /><News route="/news" /><Jobs route="/jobs" />
          <Person route="/person" greeting={greeting} />
          <Shop route="/shop" /><Help route="/help" />
          <footer>end</footer>
        </section>
      </main>;
    }`,
  steps: [
    { click: '#docs', until: '.docs' }, { click: '#blog', until: '.blog' }, { click: '#jobs', until: '.jobs' },
    { click: '#person', until: '.person' }, { click: '#greet' }, { click: '#shop', until: '.shop' },
    { click: '#help', until: '.help' }, { click: '#news', until: '.news' }, { click: '#home' },
  ],
  check(container, observation) {
    expect(text(container, '#pages')).toBe([
      'topHomeend', 'topDocstwo rootsend', 'topBlogend', 'topJobsend', 'topHiend', 'topHelloend',
      'topShopend', 'topHelpend', 'topNewsend', 'topHomeend',
    ][observation]!);
  },
});

behaves('lazy routes: a lazy page\'s preparation runs once its module has loaded', {
  url: '/',
  modules: {
    './story.tsx': `
      export function Story() {
        const story = $routed(async ({ params }) => ({ title: 'Story ' + params.id + ': ' + await defer('story') }));
        return <h1 id="title">{story.title}</h1>;
      }`,
  },
  source: `
    import { Story } from './story';
    export function App() {
      return <main>
        <p id="home" route="/">Home</p>
        <Story route="/story/:id" />
        <a id="one" route-to={{ path: '/story/:id', params: { id: 1 } }}>one</a>
      </main>;
    }`,
  steps: [{ click: '#one' }, { resolve: 'story', value: 'ready' }],
  check(container, observation) {
    expect(text(container, '#home')).toBe(['Home', 'Home', null][observation]!);
    expect(text(container, '#title')).toBe([null, null, 'Story 1: ready'][observation]!);
  },
});

behaves('lazy routes: the first route\'s lazy page is loaded and prepared before mount', {
  url: '/story/7',
  modules: {
    './story.tsx': `
      export function Story() {
        const story = $routed(({ params }) => ({ title: 'Story ' + params.id }));
        return <h1 id="title">{story.title}</h1>;
      }`,
  },
  source: `
    import { Story } from './story';
    export function App() {
      return <main><Story route="/story/:id" /><p id="home" route="/">Home</p><a id="home-link" route-to="/">home</a></main>;
    }`,
  steps: [{ click: '#home-link' }],
  check(container, observation) {
    expect(text(container, '#title')).toBe(['Story 7', null][observation]!);
    expect(text(container, '#home')).toBe([null, 'Home'][observation]!);
  },
});

// A module of several route pages loads each from its own copy (`features/routes/route-modules.ts`).
// Each copy keeps the helper both pages use, its prepared data and its stylesheet-free markup.
behaves('lazy routes: pages of one module each load their own copy of it', {
  url: '/board/3',
  modules: {
    './table.tsx': `export function Table() { return <table id="table"><tbody><tr><td>row</td></tr></tbody></table>; }`,
    './form.tsx': `export function Form() { return <form id="form"><input /></form>; }`,
    './pages.tsx': `
      import { Table } from './table';
      import { Form } from './form';
      const SITE = 'Desk';
      function heading(text) { return SITE + ': ' + text; }
      export function Board() {
        const board = $routed(({ params }) => ({ id: params.id }));
        return <section><h1 id="title">{heading('Board ' + board.id)}</h1><Table /></section>;
      }
      export function Editor() {
        let saved = 0;
        return <section><h1 id="title">{heading('Editor')}</h1><Form /><button id="save" onClick={() => saved++}>{saved}</button></section>;
      }`,
  },
  source: `
    import { Board, Editor } from './pages';
    export function App() {
      return <main>
        <p id="home" route="/">Home</p>
        <Board route="/board/:id" />
        <Editor route="/edit" />
        <a id="edit" route-to="/edit">edit</a>
        <a id="board" route-to={{ path: '/board/:id', params: { id: 4 } }}>board</a>
      </main>;
    }`,
  steps: [{ click: '#edit', until: '#form' }, { click: '#save' }, { click: '#board' }],
  check(container, observation) {
    expect(text(container, '#title')).toBe(['Desk: Board 3', 'Desk: Editor', 'Desk: Editor', 'Desk: Board 4'][observation]!);
    expect(container.querySelector('#table') !== null).toBe([true, false, false, true][observation]!);
    expect(container.querySelector('#form') !== null).toBe([false, true, true, false][observation]!);
    expect(text(container, '#save')).toBe([null, '0', '1', null][observation]!);
  },
});

// Each page's copy behaves as the module did: a module it loaded runs before either page, though
// only one reads it, and a function both pages use is one object (`route-modules.ts`).
behaves('lazy routes: pages of one module keep what loads first and one object per function', {
  url: '/board',
  modules: {
    './init.tsx': `
      globalThis.__awRouteModuleInit = 'ran';
      export function started() { return 'started'; }`,
    './registry.tsx': `
      export const seen = new Set();
      export function register(fn) { seen.add(fn); return seen.size; }`,
    './pages.tsx': `
      import { started } from './init';
      import { register } from './registry';
      function shared() { return 'shared'; }
      export function Board() {
        return <section><p id="init">{String(globalThis.__awRouteModuleInit)}</p><p id="count">{register(shared)}</p></section>;
      }
      export function Editor() {
        return <section id="editor"><p id="init">{started()}</p><p id="count">{register(shared)}</p></section>;
      }`,
  },
  source: `
    import { Board, Editor } from './pages';
    export function App() {
      return <main>
        <Board route="/board" />
        <Editor route="/edit" />
        <a id="edit" route-to="/edit">edit</a>
      </main>;
    }`,
  steps: [{ click: '#edit', until: '#editor' }],
  check(container, observation) {
    expect(text(container, '#init')).toBe(['ran', 'started'][observation]!);
    // Both pages registered the same function.
    expect(text(container, '#count')).toBe('1');
  },
});

// A page that doesn't show `Price` loads only what `Price` makes as it loads, from its load twin,
// which still waits for a module the component's module waited for at its top level (review
// 2026-12-03: beside `./setup` in the copy, the formatter was made while `./setup` waited).
behaves('lazy routes: what a component makes as it loads waits for what its module waited for', {
  url: '/board',
  modules: {
    // \`./setup\` installs a polyfill once it has waited, which records the formatter it makes and
    // steps aside. Set through \`Reflect\`: a global the program assigns is an input, and \`money\`,
    // made from it, would be the module's state, which stays with the module
    // (\`core/resolve/globals.ts\`).
    './setup.tsx': `
      Reflect.set(globalThis, '__awLoadOrder', ['setup started']);
      await Promise.resolve();
      const Native = Intl.NumberFormat;
      Reflect.set(Intl, 'NumberFormat', function (...args) {
        Reflect.set(Intl, 'NumberFormat', Native);
        globalThis.__awLoadOrder.push('formatter');
        return new Native(...args);
      });
      globalThis.__awLoadOrder.push('setup finished');`,
    './price.tsx': `
      import './setup';
      const money = new Intl.NumberFormat('en-GB');
      export function Price() { return <b id="price">{money.format(2)}</b>; }`,
    './pages.tsx': `
      import { Price } from './price';
      export function Board() { return <p id="order">{globalThis.__awLoadOrder.join(', ')}</p>; }
      export function Editor() { return <section id="editor"><Price /></section>; }`,
  },
  source: `
    import { Board, Editor } from './pages';
    export function App() {
      return <main>
        <Board route="/board" />
        <Editor route="/edit" />
      </main>;
    }`,
  check(container) {
    expect(text(container, '#order')).toBe('setup started, setup finished, formatter');
  },
});

behaves('lazy routes: a page printed on its own shows its nested lazy route', {
  url: '/board',
  modules: {
    './child.tsx': `export function Child() { return <p id="child">child</p>; }`,
    './pages.tsx': `
      import { Child } from './child';
      export function Board() { return <section id="board">board</section>; }
      export function Editor() { return <section id="editor">editor<Child route="/nested" /></section>; }`,
  },
  source: `
    import { Board, Editor } from './pages';
    export function App() {
      return <main>
        <Board route="/board" />
        <Editor route="/edit" />
        <a id="edit" route-to="/edit">edit</a>
        <a id="nested" route-to="/edit/nested">nested</a>
      </main>;
    }`,
  // The editor's copy of './pages' reads the child through the router, which loads it with its route.
  steps: [{ click: '#edit', until: '#editor' }, { click: '#nested', until: '#child' }],
  check(container, observation) {
    if (observation === 2) expect(text(container, '#child')).toBe('child');
  },
});
