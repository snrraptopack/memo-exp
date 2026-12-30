/** Which components run after an edit, where each reads some fields of what it is handed (`read-fields.ts`). */
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../tests/harness/compilers';
import { compileModules } from '../pipeline';

let sequence = 0;
const mounted: HTMLElement[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) root.remove();
  clearCompiledApps();
});

function codeOf(source: string, optimize = true): string {
  return compileModules({ './App.tsx': source }, { runtimePath: '@auwla/runtime/testing', optimize })['./App.tsx']!;
}

/**
 * The app on a page. `ran` are the components that ran since it was last asked: each calls `note(name)` in its body. The
 * list is the test's, so that emptying it is no edit of anything the app reads.
 */
async function open(source: string, optimize = true) {
  const log: string[] = [];
  Object.assign(globalThis, { noteRun: (name: string) => { log.push(name); } });
  const code = codeOf(`function note(name) { globalThis.noteRun(name); return ''; }\n${source}`, optimize);
  const directory = join(import.meta.dirname, '../../tests/out/read-fields');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `case-${process.pid}-${sequence++}.js`);
  writeFileSync(path, code);
  const module = await import(pathToFileURL(path).href);
  setScheduler((run) => run());
  const root = document.createElement('div');
  root.append(module.App('fields', null));
  document.body.append(root);
  mounted.push(root);
  return {
    root,
    click: (id: string) => root.querySelector<HTMLButtonElement>(`#${id}`)!.click(),
    text: (selector: string) => [...root.querySelectorAll(selector)].map((node) => node.textContent).join(' '),
    ran: () => log.splice(0),
  };
}

/** A chat whose messages are each handed the whole chat, with a new function for each on every pass. */
const CHAT = (bubble: string) => `
  ${bubble}
  export function App() {
    const chat = {
      title: 'Ama', kind: 'group', draft: '',
      members: [{ id: 1, name: 'Ama' }, { id: 2, name: 'Kofi' }],
      messages: [{ id: 1, from: 1, text: 'one' }, { id: 2, from: 2, text: 'two' }, { id: 3, from: 1, text: 'three' }],
    };
    let viewing = '';
    return <main>
      <button id="send" onClick={() => chat.messages.push({ id: chat.messages.length + 1, from: 2, text: 'new' })}>Send</button>
      <button id="edit" onClick={() => { chat.messages[1].text = 'TWO'; }}>Edit</button>
      <button id="name" onClick={() => { chat.members[0].name = 'Esi'; }}>Name</button>
      <button id="title" onClick={() => { chat.title = 'Esi'; }}>Title</button>
      <button id="replace" onClick={() => { chat.members = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }]; }}>Replace</button>
      <section>{chat.messages.map((message) => (
        <Bubble key={message.id} message={message} chat={chat} onView={(shown) => { viewing = shown.text; }} />
      ))}</section>
      <output>{viewing}</output>
    </main>;
  }
`;

const READS_MEMBERS = CHAT(`
  function Bubble(props) {
    const { message, chat } = props;
    const sender = chat.members.find((member) => member.id === message.from);
    const mark = note('b' + message.id + sender.name);
    return <p class={mark} onClick={() => props.onView(message)}>{sender.name + ':' + message.text}</p>;
  }
`);

describe('a component that reads some fields of what it is handed', () => {
  it('does not run for an edit to the others', async () => {
    const app = await open(READS_MEMBERS);
    expect(app.text('p')).toBe('Ama:one Kofi:two Ama:three');
    app.ran();

    app.click('send');
    expect(app.text('p')).toBe('Ama:one Kofi:two Ama:three Kofi:new');
    expect(app.ran()).toEqual(['b4Kofi']);

    app.click('title');
    expect(app.ran()).toEqual([]);
  });

  it.each([true, false])('shows an edit to those it reads (optimize=%s)', async (optimize) => {
    const app = await open(READS_MEMBERS, optimize);
    app.click('send');
    app.click('edit');
    expect(app.text('p')).toBe('Ama:one Kofi:TWO Ama:three Kofi:new');
    app.click('name');
    expect(app.text('p')).toBe('Esi:one Kofi:TWO Esi:three Kofi:new');
    app.click('replace');
    expect(app.text('p')).toBe('A:one B:TWO A:three B:new');
  });

  it('does the same where the data was loaded', async () => {
    const app = await open(`
      import { $read, Group } from '@auwla/data';
      function Bubble(props) {
        const { message, chat } = props;
        const sender = chat.members.find((member) => member.id === message.from);
        const mark = note('b' + message.id + sender.name);
        return <p class={mark} onClick={() => props.onView(message)}>{sender.name + ':' + message.text}</p>;
      }
      export function App() {
        const chat = $read(Promise.resolve({
          title: 'Ama', members: [{ id: 1, name: 'Ama' }, { id: 2, name: 'Kofi' }],
          messages: [{ id: 1, from: 1, text: 'one' }, { id: 2, from: 2, text: 'two' }],
        }));
        let viewing = '';
        return <main>
          <button id="send" onClick={() => chat.messages.push({ id: chat.messages.length + 1, from: 2, text: 'new' })}>Send</button>
          <button id="edit" onClick={() => { chat.messages[1].text = 'TWO'; }}>Edit</button>
          <button id="name" onClick={() => { chat.members[0].name = 'Esi'; }}>Name</button>
          <Group pending={() => <i>loading</i>}><section>{chat.messages.map((message) => (
            <Bubble key={message.id} message={message} chat={chat} onView={(shown) => { viewing = shown.text; }} />
          ))}</section></Group>
          <output>{viewing}</output>
        </main>;
      }
    `);
    await Bun.sleep(0);
    expect(app.text('p')).toBe('Ama:one Kofi:two');
    app.ran();

    app.click('send');
    expect(app.text('p')).toBe('Ama:one Kofi:two Kofi:new');
    expect(app.ran()).toEqual(['b3Kofi']);
    app.click('edit');
    expect(app.text('p')).toBe('Ama:one Kofi:TWO Kofi:new');
    app.click('name');
    expect(app.text('p')).toBe('Esi:one Kofi:TWO Kofi:new');
  });

  it('has its handlers call the function it was handed last', async () => {
    const app = await open(`
      function Row(props) {
        const mark = note('row');
        return <p class={mark} onClick={() => props.onPick()}>{props.name}</p>;
      }
      export function App() {
        let count = 0;
        let picked = '';
        const at = count;
        return <main>
          <button id="add" onClick={() => count++}>{count}</button>
          <Row name="a" onPick={pick(at)} />
          <output>{picked}</output>
        </main>;
        function pick(value) { return () => { picked = 'picked ' + value; }; }
      }
    `);
    app.ran();
    app.click('add');
    app.click('add');
    expect(app.ran()).toEqual([]);
    app.root.querySelector('p')!.click();
    expect(app.text('output')).toBe('picked 2');
  });

  it('runs where a handler it shows is another one', async () => {
    const app = await open(`
      function Row(props) {
        return <p onClick={props.onPick}>{props.name}</p>;
      }
      export function App() {
        let count = 0;
        let picked = '';
        return <main>
          <button id="add" onClick={() => count++}>{count}</button>
          <Row name="a" onPick={pick(count)} />
          <output>{picked}</output>
        </main>;
        function pick(value) { return () => { picked = 'picked ' + value; }; }
      }
    `);
    app.click('add');
    app.root.querySelector('p')!.click();
    expect(app.text('output')).toBe('picked 1');
  });

  it('sees a field that was not there at first', async () => {
    const app = await open(`
      function Card(props) {
        const { user } = props;
        return <p>{user.name + (user.badge ?? '')}</p>;
      }
      export function App() {
        const user = { name: 'Ama', note: '' };
        return <main><button id="add" onClick={() => { user.badge = '!'; }}>Add</button><Card user={user} /></main>;
      }
    `);
    app.click('add');
    expect(app.text('p')).toBe('Ama!');
  });

  it.each([
    ['handed to a function', `const size = sizeOf(chat);`, 'size', `function sizeOf(chat) { return chat.messages.length; }`],
    ['read by a computed name', `const key = message.key ?? 'messages'; const size = chat[key].length;`, 'size', ''],
    ['copied', `const all = { ...chat }; const size = all.messages.length;`, 'size', ''],
    ['taken apart with a rest', `const { title, ...others } = chat; const size = others.messages.length;`, 'size', ''],
    ['asked by a method', `const size = [chat].map((one) => one.messages.length)[0];`, 'size', ''],
  ])('counts a value as a whole that is %s', async (_how, body, shown, more) => {
    const app = await open(CHAT(`
      ${more}
      function Bubble(props) {
        const { message, chat } = props;
        ${body}
        return <p>{${shown}}</p>;
      }
    `));
    expect(app.text('p')).toBe('3 3 3');
    app.click('send');
    expect(app.text('p')).toBe('4 4 4 4');
  });

  it('counts an object as a whole whose method reads its fields, or whose getter does', async () => {
    const app = await open(`
      function Total(props) {
        const { cart, basket } = props;
        return <p>{cart.total() + ' ' + basket.total}</p>;
      }
      export function App() {
        const cart = { prices: [1], total() { return this.prices.length; } };
        const basket = { prices: [1], get total() { return this.prices.length; } };
        return <main>
          <button id="add" onClick={() => { cart.prices.push(2); basket.prices.push(2); }}>Add</button>
          <Total cart={cart} basket={basket} />
        </main>;
      }
    `);
    app.click('add');
    expect(app.text('p')).toBe('2 2');
  });

  it('follows what a child of it is given', async () => {
    const app = await open(`
      function Names(props) { return <i>{props.chat.messages.length}</i>; }
      function Head(props) { return <p>{props.chat.title}<Names chat={props.chat} /></p>; }
      export function App() {
        const chat = { title: 'Ama', messages: [1] };
        return <main><button id="add" onClick={() => chat.messages.push(2)}>Add</button><Head chat={chat} /></main>;
      }
    `);
    app.click('add');
    expect(app.text('i')).toBe('2');
  });

  it('runs an effect again for what the effect reads', async () => {
    const app = await open(`
      function Watch(props) {
        const { chat } = props;
        $effect(() => { note('saw ' + chat.messages.length); });
        return <p>{chat.title}</p>;
      }
      export function App() {
        const chat = { title: 'Ama', other: 0, messages: [1] };
        return <main>
          <button id="add" onClick={() => chat.messages.push(2)}>Add</button>
          <button id="other" onClick={() => chat.other++}>Other</button>
          <Watch chat={chat} />
        </main>;
      }
    `);
    expect(app.ran()).toEqual(['saw 1']);
    app.click('add');
    expect(app.ran()).toEqual(['saw 2']);
    app.click('other');
    expect(app.ran()).toEqual([]);
  });
});

describe('the fields in the code', () => {
  const fieldsIn = (source: string) => [...codeOf(source).matchAll(/const _fields\d* = (.*);/g)].map(([, fields]) => JSON.parse(fields!) as unknown);
  const app = '\nexport function App() { const chat = { a: { b: 1 }, c: [] }; return <main><Row chat={chat} onPick={() => {}} /></main>; }';

  it('leaves out what handlers read alone, and joins what several places read', () => {
    expect(fieldsIn(`function Row(props) {
      const { chat } = props;
      return <p title={chat.a.b} onClick={() => props.onPick(chat.c)}>{chat.a.d}{props.chat.e}</p>;
    }${app}`)).toContainEqual({ chat: { a: { b: 1, d: 1 }, e: 1 } });
  });

  it('says nothing where the whole is read, or `arguments` is', () => {
    expect(fieldsIn(`function Row(props) { return <p>{JSON.stringify(props)}</p>; }${app}`)).toEqual([]);
    expect(fieldsIn(`function Row(props) { return <p>{props.chat.a.b}{arguments[0].chat.c.length}</p>; }${app}`)).toEqual([]);
  });

  it('keeps a field with a name that a template of the compiler would take for its own', () => {
    expect(fieldsIn(`function Row(props) {
      const { chat } = props;
      return <p onClick={() => props.onPick()}>{chat.$$name}</p>;
    }${app}`)).toContainEqual({ chat: { $$name: 1 } });
  });
});
