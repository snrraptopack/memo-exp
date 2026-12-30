/**
 * What a function gets when the app gives it a request (`reach.ts`, `#given`). By name it gets the data, once that has
 * loaded, so nothing in it waits. Where the request is made in the call it gets the request itself, and reads through
 * it. To the person who writes the app they are the same thing, so each page here is written both ways, and has to show
 * the same at every step. A form is itself its data, so a function given one gets the form, and what it shows follows it.
 */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { closePages, openPage, settled, startPages } from '../../../tests/harness/page';
import { fetchForCase, rejectRequest, requestedUrls, respond } from '../../../tests/harness/requests';

beforeEach(startPages);
afterEach(closePages);

const open = (app: string, helper = '') => openPage('given', { './App.tsx': app, './helper.tsx': helper });

const FORMS = [
  ['by name', 'const user = $fetch("/user");', 'user'],
  ['by another name', 'const first = $fetch("/user"); const user = first;', 'user'],
  ['made in the call', '', '$fetch("/user")'],
] as const;

const HELPERS = [
  ['reads a field', 'export function shown(value) { return value.name + "!"; }', 'Ada!', 'Bob!'],
  ['makes rows', 'export function shown(value) { return value.tags.map((tag, at) => { const last = value.tags[at - 1]; return (last ?? value.name) + tag; }).join(); }', 'Adax,xy', 'Bobz'],
  ['gives it on', 'const name = (from) => from.name; export function shown(value) { const got = name(value); return got.length > 2 ? got : ""; }', 'Ada', 'Bob'],
] as const;

for (const [form, declared, given] of FORMS) {
  for (const [does, helper, shown] of HELPERS) {
    it(`shows the data of a request given ${form} to a function that ${does}`, async () => {
      const host = await open(`
        import { $fetch, Group } from '@auwla/data';
        import { shown } from './helper';
        export function App() {
          ${declared}
          return <Group pending={() => <i>loading</i>} error={() => <i>failed</i>}><p>{shown(${given})}</p></Group>;
        }`, helper);
      expect(host.textContent).toBe('loading');
      respond('/user', { name: 'Ada', tags: ['x', 'y'] });
      await settled();
      expect(host.textContent).toBe(shown);
      expect(requestedUrls()).toEqual(['/user']);
    });

    it(`shows the failure of a request given ${form} to a function that ${does}`, async () => {
      const host = await open(`
        import { $fetch, Group } from '@auwla/data';
        import { shown } from './helper';
        export function App() {
          ${declared}
          return <Group pending={() => <i>loading</i>} error={() => <i>failed</i>}><p>{shown(${given})}</p></Group>;
        }`, helper);
      rejectRequest('/user', 'no');
      await settled();
      expect(host.textContent).toBe('failed');
    });
  }
}

it('follows a request that is asked for anew, in what a function made of its data', async () => {
  const [, helper, first, second] = HELPERS[1];
  const host = await open(`
    import { $fetch, Group } from '@auwla/data';
    import { shown } from './helper';
    export function App() {
      let id = 1;
      const user = $fetch('/user', { query: { id } });
      const rows = shown(user);
      return <main><button onClick={() => id++} /><Group pending={() => <i>loading</i>}><p>{rows}</p></Group></main>;
    }`, helper);
  respond('/user?id=1', { name: 'Ada', tags: ['x', 'y'] });
  await settled();
  expect(host.textContent).toBe(first);
  host.querySelector('button')!.click();
  respond('/user?id=2', { name: 'Bob', tags: ['z'] });
  await settled();
  expect(host.textContent).toBe(second);
});

it('follows an edit of the data that a function was given', async () => {
  const host = await open(`
    import { $fetch, Group } from '@auwla/data';
    import { shown } from './helper';
    export function App() {
      const user = $fetch('/user');
      return <main>
        <button onClick={() => { user.tags.push('new'); user.name = 'Eve'; }} />
        <Group pending={() => <i>loading</i>}><p>{shown(user)}</p></Group>
      </main>;
    }`, HELPERS[1][1]);
  respond('/user', { name: 'Ada', tags: ['x'] });
  await settled();
  expect(host.textContent).toBe('Adax');
  host.querySelector('button')!.click();
  await settled();
  expect(host.textContent).toBe('Evex,xnew');
});

for (const [form, given] of [['by name', 'form'], ['by another name', 'same'], ['in an object', '{ form }']] as const) {
  it(`follows a form given ${form} to a function whose markup shows it`, async () => {
    const taken = given === '{ form }' ? '{ form }' : 'form';
    const host = await open(`
      import { $forms } from '@auwla/data';
      import { view } from './helper';
      export function App() {
        const form = $forms(() => globalThis.__givenSave.promise);
        const same = form;
        return <main><button onClick={() => form.submit(new FormData())} />{view(${given})}</main>;
      }`, `
      function Status({ form }) { return <i>{form.pending ? 'saving' : form.hasResult ? form.result : 'idle'}</i>; }
      export function view(${taken}) { return <p><Status form={form} /></p>; }`);
    const save = Promise.withResolvers<string>();
    (globalThis as unknown as { __givenSave: typeof save }).__givenSave = save;
    expect(host.textContent).toBe('idle');
    host.querySelector('button')!.click();
    await settled();
    expect(host.textContent).toBe('saving');
    save.resolve('saved');
    await settled();
    expect(host.textContent).toBe('saved');
  });
}

/**
 * This one belongs with the functions in the props of `tests/cases/sources.parts.test.ts`. The test reference can't show it: it
 * decides a condition before the function that its test calls has its data.
 */
it('waits for the test of a condition that calls a function in the props, which reads a request', async () => {
  const host = await open(`
    import { $fetch, Group } from '@auwla/data';
    function Card({ text }) { return <>{text() === 'A' ? 'yes' : 'no'}</>; }
    export function App() {
      const user = $fetch('/user');
      return <Group pending={() => <i>loading</i>}><p><Card text={() => user.name} /></p></Group>;
    }`);
  expect(host.textContent).toBe('loading');
  respond('/user', { name: 'A' });
  await settled();
  expect(host.textContent).toBe('yes');
});

for (const [form, given] of [['by name', 'users'], ['made in the call', 'data.$fetch("/users")']] as const) {
  it(`follows a request of a runtime the author holds, given ${form} to a function`, async () => {
    const host = await open(`
      import { createDataRuntime } from '@auwla/data';
      import { state } from './helper';
      const data = createDataRuntime({ fetch: globalThis.__givenFetch });
      export function App() {
        const users = data.$fetch('/users');
        return <p>{state(${given})}</p>;
      }`, 'export function state(value) { return value.status + (value.data?.name ?? ""); }');
    expect(host.textContent).toBe('pending');
    respond('/users', { name: 'Ada' });
    await settled();
    expect(host.textContent).toBe('successAda');
  });
}

(globalThis as unknown as { __givenFetch: typeof fetch }).__givenFetch = fetchForCase;
