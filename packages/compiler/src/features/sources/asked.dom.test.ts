/**
 * A request made where it is used, `{$fetch('/user').name}`, against the same request given a name first (`askSource`,
 * `data/src/source-scope.ts`). What it is written in runs again after every answer, and must not ask again by itself: not
 * after a failure, which would go on without end, and not for anything else that changes. Who does ask again is a click, a
 * `retry`, and a component that was not there before. And a component that leaves lets go of what it asked for.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { click, closePages, openPage, settled, startPages } from '../../../tests/harness/page';
import { rejectRequest, requestedUrls, requestSignals, respond } from '../../../tests/harness/requests';

beforeEach(startPages);
afterEach(closePages);

const FORMS: readonly (readonly [form: string, declared: string, shown: string])[] = [
  ['named first', 'const user = $fetch("/user");', '{user.name}'],
  ['read in place', '', '{$fetch("/user").name}'],
  ['given to a function', '', '{nameOf($fetch("/user"))}'],
  ['made by a function', '', '{load().name}'],
  ['read for another value', 'const name = $fetch("/user").name;', '{name}'],
  ['named by a function that makes it', 'const user = load();', '{user.name}'],
  ['made in a row', 'const ids = [1];', '{ids.map((id) => <b key={id}>{$fetch("/user").name}</b>)}'],
  ['named in a row', 'const ids = [1];', '{ids.map((id) => { const user = $fetch("/user"); return <b key={id}>{user.name}</b>; })}'],
];

/** A user shown as `shown` says, which can leave the page and come back, beside a counter it shows too. */
const page = (declared: string, shown: string, request = '$fetch("/user")') => openPage('asked', {
  './App.tsx': `
    import { $fetch, $read, Group } from '@auwla/data';
    const load = () => ${request};
    const nameOf = (user) => user.name;
    function User({ count }) {
      ${declared}
      return <Group pending={() => <i>loading</i>} error={({ retry }) => <i id="retry" onClick={() => retry()}>failed</i>}><p>${shown}, {count}</p></Group>;
    }
    export function App() {
      let here = true;
      let count = 0;
      return <main><nav><a id="here" onClick={() => here = !here} /><a id="count" onClick={() => count++} /></nav>{here ? <User count={count} /> : null}</main>;
    }`,
});

for (const [form, declared, shown] of FORMS) {
  describe(`a request ${form}`, () => {
    it('is made once, whatever else changes', async () => {
      const host = await page(declared, shown);
      expect(host.textContent).toBe('loading, 0');
      respond('/user', { name: 'Ada' });
      await settled();
      expect(host.textContent).toBe('Ada, 0');
      await click(host, '#count');
      expect(host.textContent).toBe('Ada, 1');
      expect(requestedUrls()).toEqual(['/user']);
    });

    it('fails once, and is asked for again by retry', async () => {
      const host = await page(declared, shown);
      rejectRequest('/user', 'no');
      await settled();
      expect(host.textContent).toBe('failed, 0');
      await click(host, '#count');
      expect(host.textContent).toBe('failed, 1');
      expect(requestedUrls()).toEqual(['/user']);

      await click(host, '#retry');
      expect(host.textContent).toBe('loading, 1');
      respond('/user', { name: 'Ada' });
      await settled();
      expect(host.textContent).toBe('Ada, 1');
      expect(requestedUrls()).toEqual(['/user', '/user']);
    });

    it('leaves with its component', async () => {
      const host = await page(declared, shown);
      await click(host, '#here');
      expect(requestSignals()[0]!.aborted).toBe(true);
      await click(host, '#here');
      respond('/user', { name: 'Late' });
      respond('/user', { name: 'Eve' });
      await settled();
      expect(host.textContent).toBe('Eve, 0');
      expect(requestedUrls()).toEqual(['/user', '/user']);
    });

    it('is made once of a promise too', async () => {
      // Read again, an answered promise is waited for again, and its answer runs the render again. That had no end.
      const { promise, resolve } = Promise.withResolvers<{ name: string }>();
      const then = promise.then.bind(promise);
      let reads = 0;
      promise.then = ((...given: Parameters<typeof then>) => {
        if (reads++ === 20) throw new Error('read without end');
        return then(...given);
      }) as typeof promise.then;
      Object.assign(globalThis, { __answer: promise });

      const request = '$read(globalThis.__answer)';
      const reading = (code: string) => code.replaceAll('$fetch("/user")', request);
      const host = await page(reading(declared), reading(shown), request);
      expect(host.textContent).toBe('loading, 0');
      resolve({ name: 'Ada' });
      await settled();
      expect(host.textContent).toBe('Ada, 0');
      await click(host, '#count');
      expect(host.textContent).toBe('Ada, 1');
      expect(reads).toBe(1);
    });
  });
}

it('gives the request of each address, and one made before for an address that comes back', async () => {
  const host = await openPage('asked', {
    './App.tsx': `
      import { $fetch, Group } from '@auwla/data';
      export function App() {
        let id = 1;
        return <main><a id="one" onClick={() => id = 1} /><a id="two" onClick={() => id = 2} />
          <Group pending={() => <i>loading</i>}><p>{$fetch('/user', { query: { id } }).name}</p></Group></main>;
      }`,
  });
  respond('/user?id=1', { name: 'Ada' });
  await settled();
  await click(host, '#two');
  respond('/user?id=2', { name: 'Eve' });
  await settled();
  expect(host.textContent).toBe('Eve');
  await click(host, '#one');
  expect(host.textContent).toBe('Ada');
  expect(requestedUrls()).toEqual(['/user?id=1', '/user?id=2']);
});

for (const [where, app] of [
  ['a declaration', 'function me() { return $fetch("/me"); } export function App() { const user = $fetch("/user/" + me().id); return SHOWN; }'],
  ['what a function makes', 'function me() { return $fetch("/me"); } const load = () => $fetch("/user/" + me().id); export function App() { const user = load(); return SHOWN; }'],
  ['a declaration of the module', 'function me() { return $fetch("/me"); } const user = $fetch("/user/" + me().id); export function App() { return SHOWN; }'],
] as const) {
  it(`asks once for a request that ${where} needs, and that fails`, async () => {
    const host = await openPage('asked', {
      './App.tsx': `import { $fetch, Group } from '@auwla/data';
        ${app.replace('SHOWN', '<Group pending={() => <i>loading</i>} error={({ retry }) => <i id="retry" onClick={() => retry()}>failed</i>}><p>{user.name}</p></Group>')}`,
    });
    rejectRequest('/me', 'no');
    await settled();
    expect(host.textContent).toBe('failed');
    expect(requestedUrls()).toEqual(['/me']);

    await click(host, '#retry');
    respond('/me', { id: 7 });
    await settled();
    respond('/user/7', { name: 'Ada' });
    await settled();
    expect(host.textContent).toBe('Ada');
    expect(requestedUrls()).toEqual(['/me', '/me', '/user/7']);
  });
}

it('keeps two declarations of one address apart when one of them moves on', async () => {
  const host = await openPage('asked', {
    './App.tsx': `
      import { $fetch, Group } from '@auwla/data';
      const load = (id) => $fetch('/user/' + id);
      export function App() {
        let id = 1;
        const first = load(id);
        const second = load(1);
        return <main><a id="move" onClick={() => id = 2} />
          <Group pending={() => <i>loading</i>}><p>{first.name} {second.name} {load(1).name}</p></Group></main>;
      }`,
  });
  respond('/user/1', { name: 'Ada' });
  await settled();
  expect(host.textContent).toBe('Ada Ada Ada');
  await click(host, '#move');
  respond('/user/2', { name: 'Eve' });
  await settled();
  expect(host.textContent).toBe('Eve Ada Ada');
  expect(requestedUrls()).toEqual(['/user/1', '/user/2']);
});

it('asks again for a click, and for a component that was not there', async () => {
  const host = await openPage('asked', {
    './App.tsx': `
      import { $fetch, Group } from '@auwla/data';
      function Other() { return <Group pending={() => <u>loading</u>} error={() => <u>failed</u>}><b>{$fetch('/user').name}</b></Group>; }
      export function App() {
        let other = false;
        let user = $fetch('/user');
        return <main><a id="again" onClick={() => { user = $fetch('/user'); }} /><a id="other" onClick={() => other = true} />
          <Group pending={() => <i>loading</i>} error={() => <i>failed</i>}><p>{user.name}</p></Group>{other ? <Other /> : null}</main>;
      }`,
  });
  rejectRequest('/user', 'no');
  await settled();
  expect(host.textContent).toBe('failed');
  await click(host, '#again');
  expect(requestedUrls()).toHaveLength(2);
  rejectRequest('/user', 'no');
  await settled();
  expect(host.textContent).toBe('failed');
  await click(host, '#other');
  expect(requestedUrls()).toHaveLength(3);
  respond('/user', { name: 'Ada' });
  await settled();
  expect(host.textContent).toBe('AdaAda');
  expect(requestedUrls()).toHaveLength(3);
});

for (const [form, declared, shown] of [['named', 'const feed = readFeed();', '{feed.length}'], ['read in place', '', '{readFeed().length}']] as const) {
  it(`ends the stream of a live server function ${form} when its component leaves`, async () => {
    const host = await openPage('asked', {
      // As `server/generate.ts` writes it.
      './feed.ts': `import { createStreamingSource as __aw_stream } from '@auwla/data/internal';
        export function readFeed() { return __aw_stream('/_aw/feed', {}, 'generator'); }`,
      './App.tsx': `
        import { Group } from '@auwla/data';
        import { readFeed } from './feed';
        function Feed() { ${declared} return <Group pending={() => <i>loading</i>}><p>${shown}</p></Group>; }
        export function App() { let here = true; return <main><a id="here" onClick={() => here = false} />{here ? <Feed /> : null}</main>; }`,
    });
    expect(requestedUrls()).toEqual(['/_aw/feed']);
    expect(requestSignals()[0]!.aborted).toBe(false);
    await click(host, '#here');
    expect(requestSignals()[0]!.aborted).toBe(true);
  });
}

for (const [gives, held, shown] of [
  ['text', '{ $fetch: (url) => "text of " + url }', 'text of /user'],
  ['nothing, on an object that is not there', 'undefined', 'none'],
] as const) {
  it(`leaves a method named $fetch that gives ${gives} as it is`, async () => {
    const host = await openPage('asked', {
      './App.tsx': `
        import { $fetch } from '@auwla/data';
        const api = ${held};
        export function App() { const got = api?.$fetch('/user') ?? 'none'; return <p>{got}</p>; }`,
    });
    expect(host.textContent).toBe(shown);
  });
}
