/**
 * Cases for wiki/compiler/handlers.md.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

behaves('an edit through a call with await in its arguments shows', {
  source: `
    const data = { tags: [] };
    function first() { return data; }
    export function App() {
      let done = 0;
      const go = async () => { first().tags.push(await Promise.resolve('x')); done++; };
      return <main><p>{data.tags.join(',')}:{done}</p><button onClick={go}>go</button></main>;
    }
  `,
  steps: [{ click: 'button' }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe([':0', 'x:1'][observation]!);
  },
});

// Reading one of these is a question only the compiled code is asking, so it must not fail.
for (const [name, setup, then] of [
  ['a revoked proxy', `const { proxy: strange, revoke } = Proxy.revocable({ a: 1 }, {});`, 'revoke();'],
  ['a proxy whose ownKeys throws', `const strange = new Proxy({ a: 1 }, { ownKeys() { throw new Error('no'); } });`, ''],
  ['a proxy whose getOwnPropertyDescriptor throws', `const strange = new Proxy({ a: 1 }, { getOwnPropertyDescriptor() { throw new Error('no'); } });`, ''],
  ['a proxy whose getPrototypeOf throws', `const strange = new Proxy({ a: 1 }, { getPrototypeOf() { throw new Error('no'); } });`, ''],
] as const) {
  behaves(`${name} in watched data does not stop the app`, {
    source: `
      ${setup}
      const opaque = new Function('value', 'return value;');
      const list = [strange];
      export function App() {
        let n = 1;
        const held = { strange, list };
        const go = () => { ${then} opaque(held); list.length; n++; };
        const add = () => { held.extra = n; list.push(n); n++; };
        return <main><p>{n}:{list.length}</p>
          <button id="go" onClick={go}>go</button><button id="add" onClick={add}>add</button></main>;
      }
    `,
    steps: [{ click: '#go' }, { click: '#add' }, { click: '#go' }],
    check(container, observation) {
      expect(container.querySelector('p')?.textContent).toBe(['1:1', '2:1', '3:2', '4:2'][observation]!);
    },
  });
}

for (const [name, key, body] of [
  ['replacing an own array method', 'push', `const box = []; box.push = () => { rows[0].label = 'z'; }; box.push();`],
  ['replacing a computed array method', 'push', `const box = []; box[key] = () => { rows[0].label = 'z'; }; box.push();`],
  ['replacing an array prototype', '__proto__', `const box = []; box.__proto__ = proto; box.push();`],
  ['replacing an object prototype', '__proto__', `const box = {}; box.__proto__ = proto; box.value = 'z';`],
  ['replacing a computed object prototype', '__proto__', `const box = {}; box[key] = proto; box.value = 'z';`],
  ['building a prototype key by concatenation', '__proto__', `let name = '__'; name += 'proto__'; const box = {}; box[name] = proto; box.value = 'z';`],
] as const) {
  behaves(`a helper observes effects after ${name}`, {
    source: `
      function prototypeFor(rows) {
        return {
          set value(next) { rows[0].label = next; },
          push() { rows[0].label = 'z'; }
        };
      }
      function help(rows, key, proto) { ${body} return rows; }
      export function App() {
        let rows = [{ label: 'a' }];
        const key = '${key}';
        const proto = prototypeFor(rows);
        return <main><p>{rows[0].label}</p>
          <button onClick={() => { help(rows, key, proto); }}>go</button></main>;
      }`,
    steps: [{ click: 'button' }],
    check(container, observation) {
      expect(container.querySelector('p')?.textContent).toBe(observation === 0 ? 'a' : 'z');
    },
  });
}

for (const [name, helper] of [
  ['own setter', `const box = { set value(next) { rows[0].label = next; } }; box.value = 'z';`],
  ['inherited setter', `const box = { __proto__: { set value(next) { rows[0].label = next; } } }; box.value = 'z';`],
  ['own getter', `const box = { get value() { rows[0].label = 'z'; return 1; } }; const read = box.value;`],
] as const) {
  behaves(`a helper observes effects from a fresh object's ${name}`, {
    source: `
      function help(rows) { ${helper} return rows; }
      export function App() {
        let rows = [{ label: 'a' }];
        return <main><p>{rows[0].label}</p>
          <button onClick={() => { help(rows); }}>go</button></main>;
      }`,
    steps: [{ click: 'button' }],
    check(container, observation) {
      expect(container.querySelector('p')?.textContent).toBe(observation === 0 ? 'a' : 'z');
    },
  });
}

for (const [name, body] of [
  ["a fresh object's computed store key", 'const box = { value: 0 }; box[key] = 1;'],
  ["a fresh array's computed store key", 'const box = [0]; box[key] = 1;'],
  ['a computed object literal key', 'const box = { [key]: 1 };'],
] as const) {
  behaves(`a helper observes conversion of ${name}`, {
    source: `
      function keyFor(rows) {
        return { [Symbol.toPrimitive]() { rows[0].label = 'z'; return 'value'; } };
      }
      function help(rows, key) { ${body} return rows; }
      export function App() {
        let rows = [{ label: 'a' }];
        const key = keyFor(rows);
        return <main><p>{rows[0].label}</p>
          <button onClick={() => { help(rows, key); }}>go</button></main>;
      }`,
    steps: [{ click: 'button' }],
    check(container, observation) {
      expect(container.querySelector('p')?.textContent).toBe(observation === 0 ? 'a' : 'z');
    },
  });
}

behaves('a helper preserves a setter edit before the setter throws', {
  source: `
    function help(rows) {
      const box = { set value(next) { rows[0].label = next; throw new Error('setter'); } };
      box.value = 'z';
      return rows;
    }
    export function App() {
      let rows = [{ label: 'a' }];
      let error = '';
      return <main><p>{rows[0].label}</p><output>{error}</output>
        <button onClick={() => { try { help(rows); } catch (caught) { error = caught.message; } }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(observation === 0 ? 'a' : 'z');
    expect(container.querySelector('output')?.textContent).toBe(observation === 0 ? '' : 'setter');
  },
});

behaves('an unlisted array method works directly and through a helper', {
  source: `
    // \`install(rows)\` runs again when \`rows\` changes (wiki/decisions.md, 2026-11-15), so it
    // defines the method once: defining it again would throw.
    function install(rows) {
      if ('renameFirst' in rows) return;
      Object.defineProperty(rows, 'renameFirst', {
        value() { this[0].label += '!'; return this; }
      });
    }
    function help(rows) { return rows.renameFirst(); }
    export function App() {
      let rows = [{ label: 'a' }];
      install(rows);
      const name = 'renameFirst';
      return <main><p>{rows[0].label}</p>
        <button id="direct" onClick={() => { rows[name](); }}>direct</button>
        <button id="helper" onClick={() => { help(rows); }}>helper</button></main>;
    }`,
  steps: [{ click: '#direct' }, { click: '#helper' }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(['a', 'a!', 'a!!'][observation]);
  },
});

behaves('a helper observes mutations from a named array callback', {
  source: `
    function help(rows, callback) { return rows.map(callback); }
    function edit(row) { row.label = 'z'; return row; }
    export function App() {
      let rows = [{ label: 'a' }];
      return <main><p>{rows[0].label}</p>
        <button onClick={() => { help(rows, edit); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(observation === 0 ? 'a' : 'z');
  },
});

behaves('a helper observes mutations from an array index conversion', {
  source: `
    function help(rows, start) { return rows.slice(start); }
    function startFor(rows) {
      return { valueOf() { rows[0].label = 'z'; return 0; } };
    }
    export function App() {
      let rows = [{ label: 'a' }];
      const start = startFor(rows);
      return <main><p>{rows[0].label}</p>
        <button onClick={() => { help(rows, start); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(observation === 0 ? 'a' : 'z');
  },
});

behaves('a member expression as a handler', {
  source: `
    let count = 0;
    const actions = { go() { count++; } };
    export function App() {
      return <button onClick={actions.go}>{count}</button>;
    }`,
  steps: [{ click: 'button' }],
});

behaves('a call result as a handler', {
  source: `
    let count = 0;
    function make() { return () => { count += 2; }; }
    export function App() {
      return <button onClick={make()}>{count}</button>;
    }`,
  steps: [{ click: 'button' }],
});

behaves('a write between two awaits shows', {
  source: `
    export function App() {
      let step = 'idle';
      async function run() {
        step = 'uploading';
        await defer('upload');
        step = 'processing';
        await defer('process');
        step = 'done';
      }
      return <main><p>{step}</p><button onClick={run}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { resolve: 'upload' }, { resolve: 'process' }],
});

behaves('a handler reassigns module state', {
  source: `
    let store = { n: 1 };
    export function App() {
      return <main><p>{store.n}</p><button onClick={() => { store = { n: 2 }; }}>set</button></main>;
    }`,
  steps: [{ click: 'button' }],
});

behaves('typing into an input', {
  source: `
    export function App() {
      let text = '';
      return (
        <main>
          <input value={text} onInput={(event) => (text = event.target.value)} />
          <p>{text.toUpperCase()}</p>
        </main>
      );
    }`,
  steps: [{ input: 'input', value: 'hi' }],
});

behaves('an async helper preserves return await', {
  source: `
    async function load() { return await defer('load'); }
    export function App() {
      let result = 'waiting';
      return <main><p>{result}</p>
        <button onClick={() => { load().then(value => { result = value; }); }}>load</button></main>;
    }`,
  steps: [{ click: 'button' }, { resolve: 'load', value: 'ready' }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(['waiting', 'waiting', 'ready'][observation]);
  },
});

// A snapshot never runs a getter, so an edit through one reaches state the call's root cannot show.
behaves('an edit through a getter that returns module state', {
  source: `
    const items = [1];
    const store = { get list() { return items; } };
    function Other() { return <p id="other">{items.length}</p>; }
    export function App() {
      return <div><button onClick={() => { store.list.push(2); }}>go</button><span id="inline">{items.length}</span><Other /></div>;
    }
  `,
  steps: [{ click: 'button' }, { click: 'button' }],
});

// A row's own edit reports itself with no runtime helper, so module state needs its own notifier.
behaves('a row edits an item of module state through its own name', {
  source: `
    let todos = [{ id: 1, done: false }, { id: 2, done: false }];
    export function App() {
      return <ul>{todos.map((todo) => <li key={todo.id} id={'t' + todo.id} onClick={() => { todo.done = !todo.done; }}>{todo.done ? 'y' : 'n'}</li>)}</ul>;
    }
  `,
  steps: [{ click: '#t2' }, { click: '#t1' }, { click: '#t2' }],
  check(container, observation) {
    expect(container.textContent).toBe(['nn', 'ny', 'yy', 'yn'][observation]!);
  },
});

// A call that may edit state is observed inside `finish(…)`, which ended an optional chain it was a
// link of: with nothing there, the rest ran on undefined and threw (`core/emit/chains.ts`).
const chainPage = (chain: string) => `
  function grow(rows) { rows[0].n++; return { size: rows.length }; }
  const made = {
    k: 4,
    data: { items: [1] },
    parts() { return this.data; },
    label() { return 'k' + this.k; },
    nothing() {},
    grow,
    later(rows) { rows[0].n++; return Promise.resolve(1); },
  };
  export function App() {
    const rows = [{ n: 1 }];
    let own = null, list = null, helper = null, keys = 0, seen = '-';
    const show = (value) => value === undefined ? 'undefined' : typeof value === 'object' ? 'object' : String(value);
    return (
      <main>
        <p>{seen}|{rows[0].n}|{list === null ? '' : list.join()}|{own === null ? '' : own.data.items.join()}|{keys}</p>
        <button id="go" onClick={() => {
          try { seen = show(${chain}); } catch (error) { seen = error.constructor.name; }
        }}>go</button>
        <button id="fill" onClick={() => { own = made; list = [3, 1, 2]; helper = grow; }}>fill</button>
      </main>
    );
  }`;
const chainSteps = [{ click: '#go' }, { click: '#fill' }, { click: '#go' }, { click: '#go' }];
/** The page after `go` with nothing there, and after each `go` once filled. */
const chainShows = (missing: string, first: string, second: string) => (root: HTMLElement, index: number) => {
  const text = root.querySelector('p')!.textContent;
  if (index === 1) expect(text).toBe(missing);
  if (index === 3) expect(text).toBe(first);
  if (index === 4) expect(text).toBe(second);
};

const chains: [name: string, chain: string, missing: string, first: string, second: string][] = [
  ['an array edit', 'list?.push(9).toFixed(1)', 'undefined|1|||0', '4.0|1|3,1,2,9|1|0', '5.0|1|3,1,2,9,9|1|0'],
  ['a sort, then a read', 'list?.sort().join("")', 'undefined|1|||0', '123|1|1,2,3|1|0', '123|1|1,2,3|1|0'],
  ['a function called if there', 'helper?.(rows).size', 'undefined|1|||0', '1|2|3,1,2|1|0', '1|3|3,1,2|1|0'],
  ['a method, then a promise method', 'own?.later(rows).then(() => {})', 'undefined|1|||0', 'object|2|3,1,2|1|0', 'object|3|3,1,2|1|0'],
  ['an optional method keeps its receiver', 'own?.label?.().length', 'undefined|1|||0', '2|1|3,1,2|1|0', '2|1|3,1,2|1|0'],
  ['an edit deep inside', 'own?.data.items.push(rows[0].n).toFixed()', 'undefined|1|||0', '2|1|3,1,2|1,1|0', '3|1|3,1,2|1,1,1|0'],
  ['an edit of what a call returned', 'own?.parts().items.push(2).toFixed()', 'undefined|1|||0', '2|1|3,1,2|1,2|0', '3|1|3,1,2|1,2,2|0'],
  ['an optional edit of what a call returned', 'own?.parts().items.push?.(2).toFixed()', 'undefined|1|||0', '2|1|3,1,2|1,2|0', '3|1|3,1,2|1,2,2|0'],
  ['two edits in one chain', 'own?.parts().items.concat(list?.sort().slice(1)).length', 'undefined|1|||0', '3|1|1,2,3|1|0', '3|1|1,2,3|1|0'],
  ['a key is evaluated once, or not at all', 'own?.data[(keys++, "items")].push(5).toFixed()', 'undefined|1|||0', '2|1|3,1,2|1,5|1', '3|1|3,1,2|1,5,5|2'],
];
for (const [name, chain, missing, first, second] of chains) {
  behaves(`an optional chain goes on after an observed call: ${name}`, {
    source: chainPage(chain),
    steps: chainSteps,
    check: chainShows(missing, first, second),
  });
}

// Only a missing optional link stops the chain. A call that gives nothing still fails after it.
behaves('an optional chain goes on after an observed call that returned nothing', {
  source: chainPage('own?.nothing(rows).size'),
  steps: chainSteps,
  check: chainShows('undefined|1|||0', 'TypeError|1|3,1,2|1|0', 'TypeError|1|3,1,2|1|0'),
});
behaves('an optional chain goes on after an observed call, during setup', {
  source: `
    function grow(rows) { rows[0].n++; return { size: rows.length }; }
    export function App() {
      let clicks = 0;
      const rows = [{ n: 1 }];
      const helper = null, list = null;
      const size = helper?.(rows).size;
      const length = list?.push(1).toFixed();
      return <main><p>{typeof size}:{typeof length}:{rows[0].n}:{clicks}</p><button onClick={() => { clicks++; rows[0].n++; }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
});
behaves('an optional chain goes on after an observed call, with an await inside', {
  source: `
    export function App() {
      const made = { grow(rows, by) { rows[0].n += by; return { size: by }; } };
      const rows = [{ n: 1 }];
      let own = null, seen = '-';
      return (
        <main>
          <p>{seen}:{rows[0].n}</p>
          <button id="go" onClick={async () => { const size = own?.grow(rows, await 2).size; seen = String(size); }}>go</button>
          <button id="fill" onClick={() => { own = made; }}>fill</button>
        </main>
      );
    }`,
  steps: chainSteps,
});
