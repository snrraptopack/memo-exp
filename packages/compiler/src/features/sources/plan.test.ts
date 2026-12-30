import { describe, expect, it } from 'bun:test';
import { findAll } from '../../core/syntax';
import { parseModule } from '../../core/parse';
import { resolve } from '../../core/resolve';
import { classifyGraph } from '../../core/graph/classify';
import { planModules } from '../../core/plan';
import { emitDom } from '../../core/emit/dom';
import { variableDeclaration } from '../../core/graph/inputs';
import { compileModules } from '../../pipeline';

function fixture(source: string) {
  const parsed = parseModule('./App.tsx', source);
  const resolved = resolve([parsed], {});
  const before = JSON.stringify(resolved.modules[0]!.module.program);
  const graph = classifyGraph(resolved);
  const [module] = planModules(graph, graph.queries, graph.components);
  const component = [...module!.components.values()][0]!;

  return { resolved, before, module: module!, component };
}

describe('component source planning', () => {
  it('treats source settlements as group inputs without making them request inputs', () => {
    const { component } = fixture(`
      import { $fetch } from '@auwla/data';

      export function App() {
        let id = 1;
        const user = $fetch('/users/' + id);
        const title = user.name.toUpperCase();

        return <main><p>{title}</p><button onClick={() => { id++; }}>next</button></main>;
      }
    `);

    const source = component.sources!.bindings[0]!.binding;
    const group = component.memos.find((group) => {
      return group.computations.some((memo) => memo.targets.includes(source));
    })!;

    const memo = group.computations.find((memo) => memo.targets.includes(source))!;
    const requestInputs = memo.initializerInputs!.map((input) => input.binding.name);

    expect(group.inputs).toContain(source);
    expect(requestInputs).toContain('id');
    expect(requestInputs).not.toContain('user');
  });

  it('keeps payload builder state out of the request initializer dependencies', () => {
    const { component } = fixture(`
      import { $read } from '@auwla/data';

      export function App() {
        const box = $read(defer('box'));
        let turn = 0;
        const label = box.advanceUnlisted() + turn;

        return <main><p>{label}</p><button onClick={() => { turn++; }}>next</button></main>;
      }
    `);

    const source = component.sources!.bindings[0]!.binding;
    const memo = component.memos.flatMap((group) => group.computations).find((memo) => {
      return memo.targets.includes(source);
    })!;

    expect(memo.inputs.map((input) => input.binding.name)).toContain('turn');
    expect(memo.initializerInputs!.map((input) => input.binding.name)).not.toContain('turn');
  });

  it('retains the binding whose later write cuts a seed readiness path', () => {
    const { component, module } = fixture(`
      import { $read } from '@auwla/data';

      export function App() {
        const user = $read(defer('user'));
        let selected = user.name;

        return <main><p>{selected}</p><button onClick={() => { selected = undefined; }}>override</button></main>;
      }
    `);

    const selected = component.state.find((binding) => binding.binding.name === 'selected')!;
    const initializer = variableDeclaration(selected.binding)!.init!;
    const guard = module.sourceFlow!.guards.get(initializer)!;

    expect(guard.reads.map((read) => 'name' in read.value ? read.value.name : '')).toContain('user');
    expect(component.takeovers).toContain(selected);
  });

  it('preserves the authored tree and emits no exception wrapper', () => {
    const input = fixture(`
      import { $read } from '@auwla/data';

      export function App() {
        const user = $read(defer('user'));

        return <p>{user.name}</p>;
      }
    `);

    const emitted = emitDom(input.module, {});

    expect(JSON.stringify(input.resolved.modules[0]!.module.program)).toBe(input.before);
    expect(findAll(emitted, ['TryStatement', 'CatchClause'])).toHaveLength(0);
  });
});

describe("a site's preparation read", () => {
  it('is named by a number per module, the same for its read, its update and its release', () => {
    const code = compileModules({ './App.tsx': `
      import { $fetch } from '@auwla/data';
      export function Card() {
        const user = $fetch('/user');
        return <section><h1>{user.name}</h1>{user.admin ? <b>admin</b> : null}<p title={user.bio}>x</p></section>;
      }
      export function App() { const other = $fetch('/other'); return <main><Card />{other.title}</main>; }` })['./App.tsx']!;
    const keys = (call: string) => [...code.matchAll(new RegExp(`${call}\\((_id\\d*), (\\w+|"[^"]*")`, 'g'))].map((match) => `${match[1]} ${match[2]}`);
    const read = new Set(keys('readPreparationScope'));
    // No place in the source (`"236:313:text"`) ships any more.
    expect([...read].every((key) => /^_id\d* \d+$/.test(key))).toBe(true);
    // Four source-reading sites (each its own number across the module); the static `<Card />`
    // call reads no source in `App`, so it mounts directly via `mountSlot` without a preparation read.
    expect(new Set([...read].map((key) => key.split(' ')[1])).size).toBe(read.size);
    expect(read.size).toBe(4);
    expect(new Set(keys('releasePreparationRead'))).toEqual(read);
    expect(code).toContain('mountSlot(');
  });
});

describe("a suspension's inputs", () => {
  /** The inputs `createSuspendedSourceValue` is given: what a failed suspension restarts on. */
  const inputsOf = (code: string) => /createSuspendedSourceValue\([^\n]*?, \(\) => \[([^\]]*)\]\)/.exec(code)?.[1];
  const app = (detail: string) => `
    import { Group } from '@auwla/data';
    ${detail}
    let id = 'one';
    export function current() { return id; }
    export function App() {
      return <main><button onClick={() => id = 'two'}>two</button>
        <Group pending={() => <i>loading</i>}><Detail suspend /></Group></main>;
    }`;
  const DETAIL = `function Detail() { const data = $fetch('/destination'); return <p>{current()}:{data.name}</p>; }`;

  it('include what a child from another file reads of this file, as for one in this file', () => {
    // The child's body is asked of its own file (`flow-plan.ts`, `suspensionInputs`). Asked of
    // this one, until 2026-12-04, each of its nodes cost a walk of this whole file and found no
    // reference; `current()`'s read of `id` still came through the call's summary. Its own file's
    // bindings (`$fetch`, `current` there) are not this file's inputs.
    const here = compileModules({ './App.tsx': app(`import { $fetch } from '@auwla/data'; ${DETAIL}`) })['./App.tsx']!;
    const there = compileModules({
      './App.tsx': app(`import { Detail } from './Detail';`),
      './Detail.tsx': `import { $fetch } from '@auwla/data'; import { current } from './App'; export ${DETAIL}`,
    }, { entries: ['./App.tsx'] })['./App.tsx']!;

    expect(inputsOf(here)).toBe('Detail, $fetch, _read_id(), current');
    expect(inputsOf(there)).toBe('Detail, _read_id()');
  });

  it('keeps block-scoped locals out of enclosing source-builder branch guards', () => {
    // A nested `if (verb)` inside `if (data.ok) { const verb = data.verb; ... }` must not emit
    // `_read_verb()` in the outer `runSourceBuilder` guard before `verb`'s block runs.
    const code = compileModules({ './App.tsx': `
      import { $fetch } from '@auwla/data';
      export function App() {
        const data = $fetch<any>('/api');
        let label = '';
        if (data.ok) {
          const verb = data.verb;
          if (verb) {
            label = verb + '!';
          }
        }
        return <p>{label}</p>;
      }
    ` })['./App.tsx']!;

    const guards = [...code.matchAll(/runSourceBuilder\([^\n]+/g)].map((match) => match[0]);
    expect(guards.length).toBeGreaterThan(0);
    for (const guard of guards) {
      expect(guard).not.toContain('_read_verb');
    }
  });

  it('keeps native destructuring on awaited calls inside async $forms callbacks', () => {
    // Rewriting `const { ok, id } = await send(...)` to an array pattern collided with
    // `emitCallbackBoundaries` wrapping the `await`, throwing `object is not iterable` at run time.
    const code = compileModules({
      './api.ts': 'export async function send(arg: { text: string }) { return { ok: true, id: arg.text }; }',
      './App.tsx': `
        import { $fetch, $forms } from '@auwla/data';
        import { send } from './api';
        export function App() {
          const data = $fetch<any>('/api');
          const form = $forms(async (draft: { text: string }) => {
            const { ok, id } = await send({ text: draft.text });
            return ok ? id : '';
          });
          return <button onClick={() => form.submit({ text: data.name })}>go</button>;
        }
      `,
    })['./App.tsx']!;

    expect(code).toContain('const { ok, id } =');
    expect(code).not.toContain('const [ok, id] =');
  });

  it('accepts a direct JSX element for <Group pending={...}> and wraps it lazily', () => {
    const code = compileModules({ './App.tsx': `
      import { $fetch, Group } from '@auwla/data';
      export function App() {
        const user = $fetch<{ name: string }>('/user');
        return <Group pending={<div>Loading...</div>}><p>{user.name}</p></Group>;
      }
    ` })['./App.tsx']!;

    expect(code).toContain('"pending": () => _MD.createRenderValue(');
  });

  it('avoids double readSourceValue, branchless sourceBranchInputs, and redundant source wrappers', () => {
    const code = compileModules({
      './Child.tsx': `
        export function Child({ user }: { user: { name: string } }) {
          return <span>{user.name}</span>;
        }
      `,
      './App.tsx': `
        import 'some-external-lib';
        import { $fetch } from '@auwla/data';
        import { Child } from './Child';
        export function App() {
          const user = $fetch<{ name: string; online: boolean }>('/user');
          const startedAt = Date.now();
          const cache = new Map();
          const label = user.name ?? 'Guest';
          return (
            <section data-started={startedAt} data-size={cache.size}>
              <p>{label}</p>
              {user.online ? <em>live</em> : null}
              <Child user={user} />
            </section>
          );
        }
      `,
    })['./App.tsx']!;

    // Single readSourceValue on member object, never readSourceValue(readSourceValue(user)).
    expect(code).not.toContain('readSourceValue(_data.readSourceValue(user))');
    // Quiet built-ins do not emit readSourceValue(Date) or whenSourceInputs around Date.now() / new Map().
    expect(code).not.toContain('readSourceValue(Date)');
    expect(code).toContain('let startedAt = Date.now();');
    expect(code).toContain('const cache = new Map();');
    // Branchless `user.name ?? 'Guest'` and `user.online ? <em>live</em> : null` lift testInputs
    // instead of emitting sourceBranchInputs / _sourceChoices or a duplicate nested whenSourceInputs.
    expect(code).not.toContain('sourceBranchInputs');
    expect(code).not.toContain('() => _data.whenSourceInputs(() => [user], () => _data.readSourceValue(user).online)');
    // Zero-wait retained source call is not wrapped in whenSourceInputs(() => [], ...).
    expect(code).not.toContain('whenSourceInputs(() => [], () => _data.retainSourceValue');
    // Forwarded bare-identifier prop on Child needs no outer empty whenSourceInputs around createSourceComponentValue.
    expect(code).not.toContain('whenSourceInputs(() => [], () => _data.createSourceComponentValue(Child');
  });

  it('skips dead readiness guards inside imperative handlers while keeping readSourceValue and render-helper guards', () => {
    const code = compileModules({
      './App.tsx': `
        import { $fetch } from '@auwla/data';
        export function App() {
          const user = $fetch<{ name: string; role: string }>('/user');
          let last = '';

          function renderLabel() {
            const label = user.name ?? 'Anon';
            return label;
          }

          function recordClick() {
            const summary = user.name + ':' + user.role;
            last = summary;
          }

          $effect(() => {
            const current = user.name;
            console.log(current);
          });

          return (
            <div>
              <p>{renderLabel()} {last}</p>
              <button onClick={() => recordClick()}>save</button>
            </div>
          );
        }
      `,
    })['./App.tsx']!;

    const renderSection = code.slice(code.indexOf('function renderLabel()'), code.indexOf('function recordClick()'));
    const clickSection = code.slice(code.indexOf('function recordClick()'), code.indexOf('_data.ownedSourceEffect'));
    expect(renderSection).toContain('whenSourceInputs');
    expect(clickSection).not.toContain('whenSourceInputs');
    expect(clickSection).not.toMatch(/sourceBuilderWaiting|runSourceBuilder/);
    expect(clickSection).toContain('readSourceValue(user)');
  });

  it('keeps pure @auwla/router route fields native and avoids redundant outer element whenSourceInputs', () => {
    const code = compileModules({
      './App.tsx': `
        import 'some-external-lib';
        import { $fetch } from '@auwla/data';
        import { route } from '@auwla/router';
        export function App() {
          const chatId = route.params.id;
          const path = route.pathname;
          const user = $fetch<{ cls: string }>('/user/' + chatId);
          return <div class={user.cls} data-path={path}>{chatId}</div>;
        }
      `,
    })['./App.tsx']!;

    // Pure route fields do not emit readSourceValue(route.params) or whenSourceInputs on chatId/path.
    expect(code).not.toContain('readSourceValue(route.params)');
    expect(code).toContain('let chatId = route.params.id;');
    expect(code).toContain('let path = route.pathname;');
    // An element whose attributes wait is stored markup, captured in one guard once they are ready.
    expect(code).toMatch(/whenSourceInputs\(\(\) => \[user\], \(\) => _MD\.createRenderValue\(_renderProgram, \[_data\.readSourceValue\(user\)\.cls, path, chatId\]\)\)/);
    expect(code).not.toContain('createSourceComponentValue("div"');
  });

  it('compiles an element whose attributes wait as markup with one guard, and what waits inside it on its own', () => {
    const code = compileModules({
      './App.tsx': `
        import { $fetch } from '@auwla/data';
        export function App() {
          const user = $fetch<{ url: string; name: string }>('/user');
          const team = $fetch<{ logo: string }>('/team');
          const props = { id: 'x' };
          return <main>
            <a href={user.url} title={user.name} onClick={() => user.name}><img src={team.logo} />{user.name}</a>
            <b {...props} title={user.name} />
            <button onClick={user.name}>x</button>
          </main>;
        }
      `,
    })['./App.tsx']!;

    expect(code).toMatch(/whenSourceInputs\(\(\) => \[user\], \(\) => _MD\.createRenderValue\(_renderProgram\d*, \[_data\.readSourceValue\(user\)\.url, _data\.readSourceValue\(user\)\.name, /);
    // The image waits for the team alone, not the link around it.
    expect(code).toMatch(/whenSourceInputs\(\(\) => \[team\], \(\) => _MD\.createRenderValue\(/);
    // A spread names no attributes, and a listener that waits leaves its element shown.
    expect(code).toContain('createSourceComponentValue("b"');
    expect(code).toContain('createSourceComponentValue("button"');
  });

  it('keeps the guard of an element that waits inside markup that does not, on both sides', () => {
    // The markup took the circle's attribute without any guard, so reading it threw, or before that
    // with a guard of its own, which wrote the waiting value into it: `r="[object Object]"`.
    for (const routedEnvironment of ['client', 'server'] as const) {
      const code = compileModules({
        './App.tsx': `
          import { $fetch, Group } from '@auwla/data';
          const Spinner = () => <circle r="1" />;
          export function App() {
            const shape = $fetch<{ r: number }>('/shape');
            const kept = <g class="kept"><circle r={shape.r} /></g>;
            return <svg><Group pending={Spinner}><g><circle r={shape.r} /></g></Group>{kept}</svg>;
          }
        `,
      }, { routedEnvironment })['./App.tsx']!;
      const reads = code.match(/readSourceValue\(shape\)\.r/g) ?? [];
      const guarded = code.match(/whenSourceInputs\(\(\) => \[shape\], \(\) => _MD\.createRenderValue\(_renderProgram\d*, \[_data\.readSourceValue\(shape\)\.r\]\)\)/g) ?? [];
      // `kept` is made again when the shape changes, so its circle is written twice; a server's text
      // program (`core/emit/text.ts`) has all of them once more.
      const written = routedEnvironment === 'server' ? 6 : 3;
      expect([routedEnvironment, reads.length, guarded.length]).toEqual([routedEnvironment, written, written]);
    }
  });

  it('marks single-element stored row programs bounded so list windowing engages with data sources', () => {
    const code = compileModules({
      './App.tsx': `
        import { $fetch } from '@auwla/data';
        export function App() {
          const items = $fetch<Array<{ id: string; text: string }>>('/items');
          return <ul>{items.map((item) => <li key={item.id}>{item.text}</li>)}</ul>;
        }
      `,
    })['./App.tsx']!;
    expect(code).toContain('bounded: true');
    expect(code).toContain('createKeyedRenderValue(');
  });

  it('tells a call that may replace a value from one that may only change it', () => {
    const code = compileModules({
      './App.tsx': `
        import { $fetch, Group } from '@auwla/data';
        import { filter, run } from './unknown';
        export function App() {
          const settings = $fetch('/settings');
          let search = '';
          let count = 0;
          const options = {};
          const shown = filter(settings.items, search, options);
          run(settings.on, () => { count = 5; });
          return <Group pending={() => <i>loading</i>}><p>{search}</p><p>{count}</p><p>{options.label}</p><p>{shown}</p></Group>;
        }
      `,
    })['./App.tsx']!;

    // An object only given to a call is the same object after it. A number that a callback sets may be another one.
    // A string can be neither, so it is not followed at all.
    expect(code).toMatch(/\{ taken: false, steps: \[\w+\], possible: \[\w+\], reassigns: \[\w+\] \}/);
    expect(code).toMatch(/\{ taken: false, steps: \[\w+\], possible: \[\w+\] \}/);
    expect(code).not.toMatch(/sourceBindingInput\(search/);
  });

  it('keeps non-source sites, local templates, and guarded helper parameters native in sourceFlow modules', () => {
    const code = compileModules({
      './Icon.tsx': `export function Icon({ name }: { name: string }) { return <i>{name}</i>; }`,
      './App.tsx': `
        import { $fetch } from '@auwla/data';
        import { Icon } from './Icon';
        const TABS = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] as const;
        function formatDuration(seconds: number) {
          const whole = Math.max(0, Math.round(seconds));
          return whole + 's';
        }
        export function App() {
          const item = $fetch<{ title: string; duration: number }>('/item');
          let open = false;
          let tab = 'a';
          function toggle() { open = !open; }
          return (
            <section class={open ? 'open' : ''}>
              <button onClick={toggle}><Icon name="menu" /></button>
              <p>{item.title}</p>
              <span>{formatDuration(item.duration)}</span>
              <div>{TABS.map((t) => <button key={t.id} onClick={() => { tab = t.id; }}>{t.label}</button>)}</div>
            </section>
          );
        }
      `,
    })['./App.tsx']!;

    // `formatDuration` receives a non-handle derived value inside a guarded JSX site, so its body stays plain JS.
    const helper = code.slice(code.indexOf('function formatDuration'), code.indexOf('export function App'));
    expect(helper).not.toContain('whenSourceInputs');
    expect(helper).not.toContain('readSourceValue');
    // Static `<Icon name="menu" />` and local `onClick={toggle}` stay in the main template without site computations.
    expect(code).toContain('setFixedListener(');
    expect(code).toContain('mountSlot(');
    // Static `TABS` list inside a sourceFlow component still lowers to `createRowList`.
    expect(code).toContain('createRowList(');
  });
});
