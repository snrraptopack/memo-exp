/**
 * Request-owned module state in server builds (`request-owned.ts`, `request-dom.ts`;
 * `wiki/compiler/server.md`, "Request isolation"). Each case compiles a server build, loads it,
 * and runs its functions inside two server renders' application runtimes and outside any render:
 * every render starts from the authored values, and none sees another's writes.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createApplicationRuntime, getActiveEnvironment, prepareRequestModuleStates, runWithApplicationRuntime,
  type ApplicationRuntime,
} from '@auwla/runtime/testing';
import { renderToString } from '@auwla/server';
import { compileModules } from '../../pipeline';

const OUT = join(import.meta.dirname, '../../../tests/out/request-state');

// Some cases give the built-in prototypes a hook, as an app could. Each test after them starts
// from the host's own, holding nothing an earlier case made.
const builtIn = { valueOf: Array.prototype.valueOf, toString: Array.prototype.toString };
afterEach(() => {
  delete (Object.prototype as { awChosen?: unknown }).awChosen;
  Array.prototype.valueOf = builtIn.valueOf;
  Array.prototype.toString = builtIn.toString;
  delete (globalThis as { awArmed?: unknown }).awArmed;
});

type Modules = Record<string, string>;
type Exports = Record<string, (...args: unknown[]) => unknown>;

function compileServer(modules: Modules, options: { serverOnly?: string[] } = {}): Modules {
  return compileModules(modules, {
    runtimePath: '@auwla/runtime/testing',
    routedEnvironment: 'server',
    entries: Object.keys(modules),
    ...options,
  });
}

/** Writes every compiled module of the case and imports `entry`. */
async function load(name: string, modules: Modules, entry: string): Promise<Exports> {
  const output = compileServer(modules);
  for (const [path, code] of Object.entries(output)) {
    const file = join(OUT, name, path.replace(/\.tsx?$/, '.js'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, code.replace(/from "(\.\/[^"]+?)(\.tsx?)?"/g, 'from "$1.js"'));
  }
  return await import(pathToFileURL(join(OUT, name, entry.replace(/\.tsx?$/, '.js'))).href) as Exports;
}

/** A server render's application runtime, as `packages/server` creates one per render. */
function serverRender(name: string): ApplicationRuntime {
  return createApplicationRuntime(name, { ...getActiveEnvironment(), mode: 'server-dom' });
}

function inRender<T>(runtime: ApplicationRuntime, run: () => T): T {
  return runWithApplicationRuntime(runtime, run);
}

describe('request-owned module state', () => {
  it('gives each server render the authored values and keeps its writes to itself', async () => {
    const module = await load('counter', {
      './session.ts': `export let visits = 0;
        export const cart = { items: [] as string[] };
        export function visit(item: string) { visits++; cart.items.push(item); return visits + ':' + cart.items.length; }`,
    }, './session.ts');

    const first = serverRender('counter-first');
    const second = serverRender('counter-second');
    expect(inRender(first, () => module.visit!('a'))).toBe('1:1');
    expect(inRender(first, () => module.visit!('b'))).toBe('2:2');
    expect(inRender(second, () => module.visit!('a'))).toBe('1:1');

    // Outside any render the module's own variables answer, as for a backend reading it.
    expect(module.visit!('a')).toBe('1:1');
    expect(inRender(first, () => module.visit!('c'))).toBe('3:3');
    first.dispose();
    second.dispose();
  });

  it('recomputes a derived module value from each render\'s own state', async () => {
    // A server build renders only on the server's document, so each render is a real one; the
    // first writes the module's state as it renders.
    const module = await load('derived', {
      './App.tsx': `let n = 1; const twice = n * 2;
        export function bump() { n++; }
        export function App() { return <p>{n}:{twice}</p>; }
        export function Bumped() { bump(); return <App />; }`,
    }, './App.tsx');

    expect(renderToString(module.Bumped as never)).toContain('<p>2:4</p>');
    expect(renderToString(module.App as never)).toContain('<p>1:2</p>');
  });

  it('follows writes through an import, a namespace and a local alias', async () => {
    const module = await load('imports', {
      './store.ts': 'export const cart = { items: [] as number[] };',
      './use.ts': `import { cart } from './store'; import * as store from './store';
        export function add(x: number) { const list = cart.items; list.push(x); return cart.items.length; }
        export function addThroughNamespace(x: number) { store.cart.items.push(x); return store.cart.items.length; }`,
    }, './use.ts');

    const first = serverRender('imports-first');
    const second = serverRender('imports-second');
    expect(inRender(first, () => module.add!(1))).toBe(1);
    expect(inRender(first, () => module.addThroughNamespace!(2))).toBe(2);
    expect(inRender(second, () => module.add!(1))).toBe(1);
    first.dispose();
    second.dispose();
  });

  it('gives each render its own class, used from another module', async () => {
    const module = await load('class-import', {
      './store.ts': `export class Store {
          static items: string[] = [];
          static insert(v: string) { this.items.push(v); return this.items.length; }
        }`,
      './use.ts': `import { Store } from './store';
        export function add(v: string) { return Store.insert(v); }
        export function same() { return new Store() instanceof Store; }`,
    }, './use.ts');

    const first = serverRender('class-import-first');
    const second = serverRender('class-import-second');
    expect(inRender(first, () => module.add!('a'))).toBe(1);
    expect(inRender(first, () => module.add!('b'))).toBe(2);
    expect(inRender(first, () => module.same!())).toBe(true);
    expect(inRender(second, () => module.add!('c'))).toBe(1);
    // Outside any render the module's own class answers.
    expect(module.add!('d')).toBe(1);
    first.dispose();
    second.dispose();
  });

  it('keeps a class name in scope during static initialization', async () => {
    const module = await load('static-self', {
      './store.ts': `export class Store {
          static items: string[] = [];
          static self = Store;
          static { Store.items.push('start'); }
        }
        export function add(value: string) {
          Store.items.push(value);
          return [Store.items.length, Store.self === Store];
        }`,
    }, './store.ts');
    const first = serverRender('static-self-first');
    const second = serverRender('static-self-second');
    expect(inRender(first, () => module.add!('a'))).toEqual([2, true]);
    expect(inRender(first, () => module.add!('b'))).toEqual([3, true]);
    expect(inRender(second, () => module.add!('c'))).toEqual([2, true]);
    expect(module.add!('d')).toEqual([2, true]);
    first.dispose();
    second.dispose();
  });

  it('owns the list a class static field takes from another binding', async () => {
    const module = await load('class-static-alias', {
      './store.ts': `export const base = { items: [] as string[] };
        export class Store { static items = base.items; }`,
      './use.ts': `import { Store, base } from './store';
        export function add(value: string) { Store.items.push(value); return base.items.length; }`,
    }, './use.ts');
    const first = serverRender('class-static-alias-first');
    const second = serverRender('class-static-alias-second');
    expect(inRender(first, () => module.add!('a'))).toBe(1);
    expect(inRender(first, () => module.add!('b'))).toBe(2);
    expect(inRender(second, () => module.add!('c'))).toBe(1);
    first.dispose();
    second.dispose();
  });

  it('owns a named function whose properties are edited through an alias', async () => {
    const module = await load('function-state-alias', {
      './store.ts': 'export function hold() {}',
      './use.ts': `import { hold } from './store';
        export function add(value: string) {
          const alias = hold as typeof hold & { items?: string[] };
          alias.items = [...(alias.items ?? []), value];
          return alias.items.length;
        }`,
    }, './use.ts');
    const first = serverRender('function-state-alias-first');
    const second = serverRender('function-state-alias-second');
    expect(inRender(first, () => module.add!('a'))).toBe(1);
    expect(inRender(first, () => module.add!('b'))).toBe(2);
    expect(inRender(second, () => module.add!('c'))).toBe(1);
    first.dispose();
    second.dispose();
  });

  // A default with no name of its own: the record holds the value the module captures for it, and
  // importers read it through that capture. Before 2026-12-04 nothing owned it, and the second
  // render saw the first render's entries.
  const anonymousDefaults = {
    'an object': {
      './store.ts': 'export default { items: [] as string[] };',
      './use.ts': `import store from './store';
        export function add(v: string) { store.items.push(v); return store.items.length; }`,
    },
    'a class': {
      './store.ts': `export default class {
          static items: string[] = [];
          static insert(v: string) { this.items.push(v); return this.items.length; }
        }`,
      './use.ts': `import Store from './store';
        export function add(v: string) { return Store.insert(v); }`,
    },
    'a function': {
      './store.ts': 'export default function () { return 0; }',
      './use.ts': `import fn from './store';
        export function add(v: string) {
          const held = fn as unknown as { items?: string[] };
          held.items = [...(held.items ?? []), v];
          return held.items.length;
        }`,
    },
    'an object read through a namespace': {
      './store.ts': 'export default { items: [] as string[] };',
      './use.ts': `import * as store from './store';
        export function add(v: string) { store.default.items.push(v); return store.default.items.length; }`,
    },
    'an object read by a literal namespace key': {
      './store.ts': 'export default { items: [] as string[] };',
      './use.ts': `import * as store from './store';
        export function add(v: string) { store['default'].items.push(v); return store['default'].items.length; }`,
    },
    'a class method reached through a namespace': {
      './store.ts': `export default class {
          static items: string[] = [];
          static insert(v: string) { this.items.push(v); return this.items.length; }
        }`,
      './use.ts': `import * as store from './store';
        export function add(v: string) { return store.default.insert(v); }`,
    },
    'an object holding part of another binding': {
      './store.ts': `const shared = { items: [] as string[] };
        export function size() { return shared.items.length; }
        export default { list: shared.items };`,
      './use.ts': `import store, { size } from './store';
        export function add(v: string) { store.list.push(v); return size(); }`,
    },
  } satisfies Record<string, Modules>;
  for (const [shape, modules] of Object.entries(anonymousDefaults)) {
    it(`gives each render its own copy of an anonymous default: ${shape}`, async () => {
      const name = `anonymous-default-${shape.replace(/\W+/g, '-')}`;
      const module = await load(name, modules, './use.ts');
      const first = serverRender(`${name}-first`);
      const second = serverRender(`${name}-second`);
      expect(inRender(first, () => module.add!('a'))).toBe(1);
      expect(inRender(first, () => module.add!('b'))).toBe(2);
      expect(inRender(second, () => module.add!('c'))).toBe(1);
      first.dispose();
      second.dispose();
    });
  }

  it('preserves the receiver of a request-owned function called through a namespace', async () => {
    const module = await load('namespace-receiver', {
      './store.ts': `export const label = 'namespace';
        export default function (this: { label: string }) { return this.label; }`,
      './use.ts': `import * as store from './store';
        export function add(value: string) {
          (store.default as typeof store.default & { last?: string }).last = value;
          return store.default() + ':' + store['default']?.();
        }`,
    }, './use.ts');
    const first = serverRender('namespace-receiver-first');
    expect(inRender(first, () => module.add!('a'))).toBe('namespace:namespace');
    first.dispose();
  });

  it('keeps the native name and hoisting of an anonymous default function it captures', async () => {
    const module = await load('anonymous-default-native', {
      './store.ts': 'export default function () { return 0; }',
      './use.ts': `import fn from './store';
        export function add(v: string) { const held = fn as unknown as { items?: string[] }; held.items = [v]; return fn.name; }`,
    }, './use.ts');
    const render = serverRender('anonymous-default-native');
    expect(inRender(render, () => module.add!('a'))).toBe('default');
    expect(module.add!('a')).toBe('default');
    render.dispose();
  });

  it('gives each render its own copy of state exported as the default', async () => {
    const module = await load('default-export', {
      './store.ts': 'const store = { n: 0 }; export function bump() { store.n++; return store.n; } export default store;',
      './App.tsx': `import store, { bump } from './store';
        export function bumpAndRead() { bump(); return store.n; }
        export function App() { return <p>{store.n}</p>; }`,
    }, './App.tsx');

    const first = serverRender('default-first');
    const second = serverRender('default-second');
    expect(inRender(first, () => module.bumpAndRead!())).toBe(1);
    expect(inRender(first, () => module.bumpAndRead!())).toBe(2);
    expect(inRender(second, () => module.bumpAndRead!())).toBe(1);
    first.dispose();
    second.dispose();
  });

  it('keeps a parameter or local of the same name as the module binding', async () => {
    const module = await load('shadowing', {
      './state.ts': `let count = 0;
        export function bump() { count++; return count; }
        export function plusOne(count: number) { return count + 1; }
        export function block() { { const count = 5; return count; } }
        export function caught() { try { throw 7; } catch (count) { return count; } }`,
    }, './state.ts');

    const render = serverRender('shadowing');
    expect(inRender(render, () => module.bump!())).toBe(1);
    expect(inRender(render, () => module.plusOne!(10))).toBe(11);
    expect(inRender(render, () => module.block!())).toBe(5);
    expect(inRender(render, () => module.caught!())).toBe(7);
    expect(inRender(render, () => module.bump!())).toBe(2);
    render.dispose();
  });

  it('finds the record in arrows, methods, class fields and default parameters', async () => {
    const module = await load('forms', {
      './state.ts': `let n = 0;
        export const inc = () => ++n;
        export class Box { value = n; read() { return n; } }
        export function withDefault(x = n) { return x; }
        export function box() { const made = new Box(); return made.value + ':' + made.read(); }`,
    }, './state.ts');

    const first = serverRender('forms-first');
    const second = serverRender('forms-second');
    expect(inRender(first, () => module.inc!())).toBe(1);
    expect(inRender(first, () => module.box!())).toBe('1:1');
    expect(inRender(first, () => module.withDefault!())).toBe(1);
    expect(inRender(second, () => module.withDefault!())).toBe(0);
    first.dispose();
    second.dispose();
  });

  it('repeats a destructuring declaration against the record', async () => {
    const module = await load('patterns', {
      './state.ts': `let { a, b: [c] } = { a: 1, b: [2] };
        export function step() { a++; c++; return a + c; }`,
    }, './state.ts');

    const first = serverRender('patterns-first');
    const second = serverRender('patterns-second');
    expect(inRender(first, () => module.step!())).toBe(5);
    expect(inRender(first, () => module.step!())).toBe(7);
    expect(inRender(second, () => module.step!())).toBe(5);
    first.dispose();
    second.dispose();
  });

  it('repeats a top-level write made through the module\'s own function', async () => {
    const module = await load('top-level-call', {
      './state.ts': `const seen: string[] = [];
        export function note(x: string) { seen.push(x); return seen.join(','); }
        note('loaded');`,
    }, './state.ts');

    const render = serverRender('top-level-call');
    expect(inRender(render, () => module.note!('page'))).toBe('loaded,page');
    render.dispose();
  });
});

describe('module state that stays shared', () => {
  const owns = (code: string) => code.includes('requestModuleState');

  it('leaves a binding nothing writes, such as a client a page only calls', () => {
    const output = compileServer({
      './App.tsx': `const client = { query(sql: string) { return sql.length; } };
        export function App() { return <p>{client.query('select 1')}</p>; }`,
    });
    expect(owns(output['./App.tsx']!)).toBe(false);
  });

  it('keeps templates, registrations and module source descriptions out of a render\'s record', () => {
    // A module source is described once per process; each render follows it with its own record's
    // inputs. Describing it again per render would replace the description, as a hot update does.
    const code = compileServer({
      './App.tsx': `import { $fetch } from '@auwla/data';
        export let search = 'Ada';
        export const users = $fetch('/api/users', { query: { search } });
        export function setSearch(next: string) { search = next; }
        export function App() { return <p>{users.name}</p>; }`,
    })['./App.tsx']!;
    expect(owns(code)).toBe(true);
    const setup = /function _initModuleState\([^)]*\) \{[\s\S]*?\n\}/.exec(code)![0];
    expect(setup).toContain('followModuleSource');
    expect(setup).not.toMatch(/describeSourceValue|createTemplateCache|defineComponent/);
  });

  it('leaves a binding written only while the module loads', () => {
    const output = compileServer({
      './seed.ts': 'const seeded: number[] = []; seeded.push(1); export function count() { return seeded.length; }',
    });
    expect(owns(output['./seed.ts']!)).toBe(false);
  });

  it('leaves server-only modules plain, one copy per process', () => {
    const output = compileServer({
      './server/db.ts': 'export const rows: string[] = []; export function insert(row: string) { rows.push(row); }',
    }, { serverOnly: ['./server'] });
    expect(owns(output['./server/db.ts']!)).toBe(false);
  });

  it('follows a value read in another file by what that file does with it', async () => {
    // `check` edits a value made by `isDefault`, which only compares `defaults` with `===`, calling
    // no code: no edit can reach `defaults`, so it stays one copy. `tagsOf` hands over `shared.tags`
    // itself, so `tag`'s edit reaches `shared`, which each render owns. Each read was asked of the
    // editing file, which knows no parent of it, so `defaults` counted as reached too (2026-12-04).
    const modules = {
      './defaults.ts': `export const defaults = { title: 3 };
        export function isDefault(v: object) { return v === defaults; }`,
      './shared.ts': `export const shared = { tags: [] as string[] };
        export function tagsOf() { return shared.tags; }`,
      './form.ts': `import { isDefault } from './defaults'; import { tagsOf } from './shared';
        export function check(v: object) { const result = { ok: isDefault(v), notes: [] as string[] }; result.notes.push('x'); return result.ok; }
        export function tag(v: string) { const tags = tagsOf(); tags.push(v); return tags.length; }`,
    };
    const output = compileServer(modules);
    // A binding a render owns is one of its record's fields, read through the process's record.
    expect(output['./defaults.ts']).not.toContain('get defaults()');
    expect(output['./shared.ts']).toContain('get shared()');

    const module = await load('read-in-another-file', modules, './form.ts');
    const first = serverRender('read-in-another-file-first');
    const second = serverRender('read-in-another-file-second');
    expect(inRender(first, () => module.check!({}))).toBe(false);
    expect(inRender(first, () => module.tag!('a'))).toBe(1);
    expect(inRender(first, () => module.tag!('b'))).toBe(2);
    expect(inRender(second, () => module.tag!('a'))).toBe(1);
    first.dispose();
    second.dispose();
  });

  /** A module whose report reads `settings.limit` in a comparison and edits its own list. */
  const settingsModule = (settings: string, rest = '', use = 'v.length < settings.limit') => `let made = 0;
    ${settings}
    ${rest}
    export function report(v: string) { const result = { ok: ${use}, rows: [] as string[] }; result.rows.push(v); return made; }`;

  it('sets up a private literal only read in a comparison once', async () => {
    // Nothing but `settings.limit` reaches `settings`, an own property holding `3`, so editing
    // `result` cannot edit it (`sealed.ts`). Owning it would set it up again on every render
    // (review, 2026-12-04: `made` counted 2, 2, 3).
    const modules = { './report.ts': settingsModule('const settings = { limit: 3, id: made++ };') };
    expect(compileServer(modules)['./report.ts']).not.toContain('get settings()');

    const module = await load('sealed-settings', modules, './report.ts');
    const first = serverRender('sealed-settings-first');
    const second = serverRender('sealed-settings-second');
    expect(inRender(first, () => module.report!('a'))).toBe(1);
    expect(inRender(first, () => module.report!('b'))).toBe(1);
    expect(inRender(second, () => module.report!('c'))).toBe(1);
    first.dispose();
    second.dispose();
  });

  // Anything else that can reach the object, or a read that is not of an own data property, gives
  // up the proof: each render owns `settings` again.
  const reached = {
    'an export': ['export const settings = { limit: 3, id: made++ };'],
    'an export by name': ['const settings = { limit: 3, id: made++ };', 'export { settings };'],
    'a return': ['const settings = { limit: 3, id: made++ };', 'export function peek() { return settings; }'],
    'an alias': ['const settings = { limit: 3, id: made++ };', 'export const alias = settings;'],
    'a method\'s receiver': ['const settings = { limit: 3, id: made++, self() { return this; } };',
      'export function peek() { return settings.self(); }'],
    'an argument': ['const settings = { limit: 3, id: made++ };',
      "Object.defineProperty(settings, 'limit', { value: 3 });"],
    'a written property': ['const settings = { limit: 3, id: made++ };', 'export function raise() { settings.limit++; }'],
    'a getter': ['const settings = { get limit() { return 3; }, id: made++ };'],
    // `Object.prototype` may give `constructor` a getter, which gets `settings` as `this`.
    'a key it does not have': ['const settings = { limit: 3, id: made++ };',
      'export function kind() { return settings.constructor; }'],
    'a computed key': ['const settings = { limit: 3, id: made++ };', "const key = 'limit' as const;",
      'v.length < settings[key]'],
    'a property holding a call\'s result': ['const settings = { limit: Number.parseInt(\'3\'), id: made++ };'],
  } satisfies Record<string, [string, string?, string?]>;
  for (const [shape, [settings, rest, use]] of Object.entries(reached)) {
    it(`owns a literal reached through ${shape}`, () => {
      const output = compileServer({ './report.ts': settingsModule(settings, rest, use) });
      expect(output['./report.ts']).toContain('get settings()');
    });
  }

  // Edits the program's own code makes for a render: a method the program declares gets its object
  // as `this`, as a function of the program gets an argument, and a value assigned to a binding
  // later is that binding's as much as its first. Before 2026-12-04 each of these carried the
  // first render's writes into the second (`request-owned.ts`; the committed compiler too).
  const edits = {
    'a literal\'s method editing `this`': `export const store = { items: [] as string[], insert(v: string) { this.items.push(v); return this.items.length; } };
      export function add(v: string) { return store.insert(v); }`,
    'a class\'s method editing `this`': `class Store { items: string[] = []; insert(v: string) { this.items.push(v); return this.items.length; } }
      export const store = new Store();
      export function add(v: string) { return store.insert(v); }`,
    'a class field\'s arrow editing `this`': `class Store { items: string[] = []; insert = (v: string) => { this.items.push(v); return this.items.length; }; }
      export const store = new Store();
      export function add(v: string) { return store.insert(v); }`,
    'a factory\'s closure': `function makeStore() { const items: string[] = []; return { insert(v: string) { items.push(v); return items.length; } }; }
      export const store = makeStore();
      export function add(v: string) { return store.insert(v); }`,
    'a method handing on part of `this`': `let selected: string[] = [];
      export const store = { items: [] as string[], select() { selected = this.items; } };
      export function add(v: string) { store.select(); selected.push(v); return selected.length; }`,
    'a value assigned later': `let selected: string[] = [];
      export const store = { items: [] as string[] };
      export function add(v: string) { selected = store.items; selected.push(v); return selected.length; }`,
    'a callback given the array': `let kept: string[] = [];
      export const store = { items: ['x'] as string[] };
      export function add(v: string) {
        store.items.forEach((_item, _index, all) => { kept = all; });
        kept.push(v);
        return kept.length - 1;
      }`,
    'a value a helper returns, assigned later': `let selected: string[] = [];
      export const store = { items: [] as string[] };
      function pick() { return store.items; }
      export function add(v: string) { selected = pick(); selected.push(v); return selected.length; }`,
    'a value assigned later by a helper': `let selected: string[] = [];
      export const store = { items: [] as string[] };
      function select() { selected = store.items; }
      export function add(v: string) { select(); selected.push(v); return selected.length; }`,
    // A class or function keeps state on itself; each render gets its own copy (`request-dom.ts`).
    'a class\'s static method editing `this`': `export class store {
        static items: string[] = [];
        static insert(v: string) { this.items.push(v); return store.items.length; }
      }
      export function add(v: string) { return store.insert(v); }`,
    // Set up before its declaration runs, as JavaScript sets functions up first.
    'state kept on a function': `(store as unknown as { items: string[] }).items = [];
      export function store() { return (store as unknown as { items: string[] }).items.length; }
      export function add(v: string) { (store as unknown as { items: string[] }).items.push(v); return store(); }`,
  };
  for (const [shape, source] of Object.entries(edits)) {
    it(`owns what ${shape} reaches`, async () => {
      const modules = { './store.ts': source };
      expect(compileServer(modules)['./store.ts']).toContain('get store()');

      const name = `edits-${shape.replace(/\W+/g, '-')}`;
      const module = await load(name, modules, './store.ts');
      const first = serverRender(`${name}-first`);
      const second = serverRender(`${name}-second`);
      expect(inRender(first, () => module.add!('a'))).toBe(1);
      expect(inRender(first, () => module.add!('b'))).toBe(2);
      expect(inRender(second, () => module.add!('c'))).toBe(1);
      first.dispose();
      second.dispose();
    });
  }

  it('leaves a function whose result is assigned and edited', () => {
    // `saved = save()` reaches `save`, a function nothing writes, which holds no state a render
    // could copy; what it reads is followed from it, as `tagsOf` and `pick` show. Owning `save` gave
    // the server functions' module, with its module source, a render record for nothing (Triaxis,
    // 2026-12-04).
    const output = compileServer({
      './api.tsx': `import { $fetch } from '@auwla/data';
        export const users = $fetch('/api/users');
        export function save(text: string) { return { text, ok: true }; }
        export function Card() { return <p>{users.name}</p>; }`,
      './form.ts': `import { save } from './api';
        let saved = { text: '', ok: false };
        export function submit(text: string) { saved = save(text); saved.ok = false; return saved.text; }`,
    });
    expect(owns(output['./api.tsx']!)).toBe(false);
    expect(output['./form.ts']).toContain('get saved()');
  });

  it('leaves a function handed to a built-in method, which only calls it', () => {
    // `values.map(positive)` reaches `positive` from the edited `amounts`, and hands it to `map`,
    // which sets nothing on it: a copy per render would hold nothing (Triaxis, 2026-12-04).
    const output = compileServer({
      './checks.ts': `function positive(v: string) { return Number(v) > 0; }
        export function check(values: string[]) { const amounts = values.map(positive); amounts.push(true); return amounts.length; }`,
    });
    expect(owns(output['./checks.ts']!)).toBe(false);
  });

  it('sets up an array once when a named callback only receives its items', async () => {
    const modules = { './prices.ts': `let setups = 0; const prices = [++setups];
      function positiveDecimal(price: number) { return price; }
      export function read() { return prices.map(positiveDecimal)[0]; }` };
    expect(owns(compileServer(modules)['./prices.ts']!)).toBe(false);
    const module = await load('prices-callback', modules, './prices.ts');
    const first = serverRender('prices-callback-first');
    const second = serverRender('prices-callback-second');
    expect(inRender(first, () => module.read!())).toBe(1);
    expect(inRender(second, () => module.read!())).toBe(1);
    first.dispose();
    second.dispose();
  });

  it('owns the object a named callback receives as its explicit receiver', async () => {
    const module = await load('prices-callback-receiver', {
      './prices.ts': `const prices = [1]; const totals = { seen: [] as number[] };
        function add(this: typeof totals, price: number) { this.seen.push(price); }
        export function read() { prices.forEach(add, totals); return totals.seen.length; }`,
    }, './prices.ts');
    const first = serverRender('prices-callback-receiver-first');
    const second = serverRender('prices-callback-receiver-second');
    expect(inRender(first, () => module.read!())).toBe(1);
    expect(inRender(first, () => module.read!())).toBe(2);
    expect(inRender(second, () => module.read!())).toBe(1);
    first.dispose();
    second.dispose();
  });

  it('leaves an object a package or the host made, whose methods it only calls', () => {
    // `calleeDeclaredInProgram`: a shared client or formatter is not recreated for every request.
    const output = compileServer({
      './use.ts': `import { createClient } from 'some-db';
        export const db = createClient();
        export const format = new Intl.NumberFormat('en');
        export function show(n: number) { db.query(n); return format.format(n); }`,
    });
    expect(output['./use.ts']).not.toContain('get db()');
    expect(output['./use.ts']).not.toContain('get format()');
  });

  // A comparison, a condition or a template makes a new value, but code that ran below it may have
  // kept the value, so a read is dropped only where no code can receive it (`classify.ts`,
  // `mayFlowIntoValue`). Review fixtures, 2026-12-04: the second render saw `3`.
  const handedOn = {
    'an assignment inside a comparison': `export const shared = { tags: [] as string[] };
      export function tagsOf() { let selected: string[]; return (selected = shared.tags) != null ? selected : []; }`,
    'a tagged template\'s substitution': `export const shared = { tags: [] as string[] };
      function identity(_strings: TemplateStringsArray, value: string[]) { return value; }
      export function tagsOf() { return identity\`x\${shared.tags}\`; }`,
    'a method\'s receiver': `let selected: string[];
      export const shared = { tags: [] as string[], select() { selected = this.tags; return true; } };
      export function tagsOf() { return shared.select() ? selected : []; }`,
    'a getter\'s receiver': `let selected: string[];
      export const shared = { tags: [] as string[], get chosen() { selected = this.tags; return true; } };
      export function tagsOf() { return shared.chosen ? selected : []; }`,
    'a conversion\'s receiver': `let selected: string[];
      export const shared = { tags: [] as string[], valueOf() { selected = this.tags; return 1; } };
      export function tagsOf() { return +shared > 0 ? selected : []; }`,
    'a spread\'s iterator': `let selected: string[];
      export const shared = { tags: [] as string[], *[Symbol.iterator]() { selected = this.tags; yield 1; } };
      export function tagsOf() { return [...shared] != null ? selected : []; }`,
    'the left side of `instanceof`': `let selected: string[];
      const checker = { [Symbol.hasInstance](value: any) { selected = value.tags; return true; } };
      export const shared = { tags: [] as string[] };
      export function tagsOf() { return shared instanceof (checker as any) ? selected : []; }`,
    'the key of `in`': `let selected: string[];
      export const shared = { tags: [] as string[], [Symbol.toPrimitive]() { selected = this.tags; return 'x'; } };
      export function tagsOf() { return (shared as any) in { x: 1 } ? selected : []; }`,
    // Literal data still inherits from the built-in prototypes. Both hooks keep the language's
    // results, so the test process is unchanged for other tests.
    'a getter every object inherits': `let selected: string[];
      export const shared = { tags: [] as string[] };
      Object.defineProperty(Object.prototype, 'awChosen', {
        configurable: true, get(this: any) { selected = this.tags; return true; },
      });
      export function tagsOf() { return (shared as any).awChosen ? selected : []; }`,
    'a conversion every array inherits': `let selected: string[];
      export const shared = { tags: [] as string[] };
      Array.prototype.valueOf = ((inherited) => function (this: any) {
        if ((globalThis as any).awArmed === true) { (globalThis as any).awArmed = false; selected = this; }
        return inherited.call(this);
      })(Array.prototype.valueOf);
      export function tagsOf() { (globalThis as any).awArmed = true; return +shared.tags >= 0 || true ? selected : []; }`,
    '`instanceof`': `let selected: string[];
      export const shared = { tags: [] as string[], [Symbol.hasInstance]() { selected = this.tags; return true; } };
      export function tagsOf() { return ({}) instanceof (shared as any) ? selected : []; }`,
  };
  for (const [shape, source] of Object.entries(handedOn)) {
    it(`follows a value handed on through ${shape} in another file`, async () => {
      const modules = {
        './shared.ts': source,
        './form.ts': `import { tagsOf } from './shared';
          export function tag(value: string) { const tags = tagsOf(); tags.push(value); return tags.length; }`,
      };
      expect(compileServer(modules)['./shared.ts']).toContain('get shared()');

      const name = `handed-on-${shape.replace(/\W+/g, '-')}`;
      const module = await load(name, modules, './form.ts');
      const first = serverRender(`${name}-first`);
      const second = serverRender(`${name}-second`);
      expect(inRender(first, () => module.tag!('a'))).toBe(1);
      expect(inRender(first, () => module.tag!('b'))).toBe(2);
      expect(inRender(second, () => module.tag!('c'))).toBe(1);
      first.dispose();
      second.dispose();
    });
  }

  // The object is alone in its module, so only ownership puts it in that module's record. Its hook
  // is one no scan of the source can see: a proxy trap, or a name built at run time. A conversion
  // drops a value only if the value is proven to convert without the program's code (review,
  // 2026-12-04: `+box` ran the hook and the second render saw `3`).
  const hidden = {
    'a proxy\'s `in` trap': {
      box: `export const box = new Proxy({ tags: [] as string[] }, { has(target) { keep(target.tags); return true; } });`,
      use: `'tags' in box`,
    },
    'a conversion a proxy\'s `get` trap supplies': {
      box: `const hook = ['value', 'Of'].join('');
        export const box = new Proxy({ tags: [] as string[] }, {
          get(target, key) { return key === hook ? () => { keep(target.tags); return 1; } : Reflect.get(target, key); },
        });`,
      use: `+box > 0`,
    },
    'a conversion installed under a computed name': {
      box: `export const box = { tags: [] as string[] };
        Object.defineProperty(box, ['value', 'Of'].join(''), { value() { keep(box.tags); return 1; } });`,
      use: `+box > 0`,
    },
  };
  for (const [shape, { box, use }] of Object.entries(hidden)) {
    it(`follows a value handed on through ${shape} in another file`, async () => {
      const modules = {
        './box.ts': `import { keep } from './shared';\n${box}`,
        './shared.ts': `import { box } from './box';
          let selected: string[];
          export function keep(tags: string[]) { selected = tags; }
          export function tagsOf() { return ${use} ? selected : []; }`,
        './form.ts': `import { tagsOf } from './shared';
          export function tag(value: string) { const tags = tagsOf(); tags.push(value); return tags.length; }`,
      };
      expect(compileServer(modules)['./box.ts']).toContain('get box()');

      const name = `hidden-${shape.replace(/\W+/g, '-')}`;
      const module = await load(name, modules, './form.ts');
      const first = serverRender(`${name}-first`);
      const second = serverRender(`${name}-second`);
      expect(inRender(first, () => module.tag!('a'))).toBe(1);
      expect(inRender(first, () => module.tag!('b'))).toBe(2);
      expect(inRender(second, () => module.tag!('c'))).toBe(1);
      first.dispose();
      second.dispose();
    });
  }

  it('follows a value handed on below an operator in the same file', () => {
    // The same walk, asked of one file, missed this before the review too.
    const output = compileServer({
      './form.ts': `export const shared = { tags: [] as string[] };
        function tagsOf() { let selected: string[]; return (selected = shared.tags) != null ? selected : []; }
        export function tag(value: string) { const tags = tagsOf(); tags.push(value); return tags.length; }`,
    });
    expect(output['./form.ts']).toContain('get shared()');
  });

  it('leaves the browser\'s build alone: it has one user', () => {
    const output = compileModules({
      './session.ts': 'export let visits = 0; export function visit() { visits++; }',
    }, { entries: ['./session.ts'] });
    expect(owns(output['./session.ts']!)).toBe(false);
  });

});

describe('module state whose setup waits', () => {
  it('is built for each render before it mounts, from the awaited value', async () => {
    const module = await load('waiting', {
      './state.ts': `let loads = 0;
        async function load() { loads++; return 10; }
        let n = await load();
        export function inc() { return ++n; }
        export function loaded() { return loads; }`,
    }, './state.ts');

    // As `packages/server` does before mounting: the render's own records, with its runtimes active.
    const first = serverRender('waiting-first');
    const second = serverRender('waiting-second');
    await inRender(first, () => prepareRequestModuleStates());
    await inRender(second, () => prepareRequestModuleStates());
    expect(inRender(first, () => module.inc!())).toBe(11);
    expect(inRender(first, () => module.inc!())).toBe(12);
    expect(inRender(second, () => module.inc!())).toBe(11);
    // Each render ran the setup's `load()` once, as a browser loading the page would; `loads` is
    // written, so it is per render too, and the module's own load is the process's.
    expect(inRender(first, () => module.loaded!())).toBe(1);
    expect(inRender(second, () => module.loaded!())).toBe(1);
    expect(module.loaded!()).toBe(1);
    first.dispose();
    second.dispose();
  });

  it('is an error in a render that did not build it, rather than another user\'s copy', async () => {
    const module = await load('waiting-unprepared', {
      './state.ts': 'let n = await Promise.resolve(0); export function inc() { return ++n; }',
    }, './state.ts');

    const render = serverRender('waiting-unprepared');
    expect(() => inRender(render, () => module.inc!())).toThrow('did not');
    render.dispose();
  });
});
