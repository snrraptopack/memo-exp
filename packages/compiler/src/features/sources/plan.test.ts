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
    // Five sites, each its own number across the module, whichever component holds it.
    expect(new Set([...read].map((key) => key.split(' ')[1])).size).toBe(read.size);
    expect(read.size).toBe(5);
    expect(new Set(keys('releasePreparationRead'))).toEqual(read);
  });
});
