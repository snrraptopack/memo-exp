/**
 * Hot replacement of compiled components (`hot.ts`, `acceptComponents`): a module evaluated
 * again defines new functions under the same keys, and each live instance mounts again in place.
 */
import { afterEach, expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import {
  createApplicationRuntime, has, registerEntity, runWithApplicationRuntime, runWithRenderEnvironment,
  setScheduler, unregisterSubtree, type ApplicationRuntime,
} from '../src/kernel';
import { adoptRoot } from '../src/adoption';
import type { DocumentLike } from '../src/environment';
import { cloneTemplate, createTemplateCache } from '../src/markup';
import { placeNodes } from '../src/place-nodes';
import { cleanup } from '../src/cleanup';
import { createCompiledValue, defineComponent, type PropsCell } from '../src/components';
import { createValueSlot } from '../src/render-value';
import { mount } from '../src/mount';
import {
  acceptComponents, applyHotUpdate, componentAt, componentSource, heldInstances, inspectComponent, moduleEvaluating, registerHotComponent,
  type HotComponentFactory,
} from '../src/hot';

const document = new Window().document as unknown as Document;
const runtimes: ApplicationRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.dispose();
});

/** Run `run` in a new application, returned so a test can come back into it after waiting. */
function application(run: () => void): ApplicationRuntime {
  const runtime = createApplicationRuntime(undefined, { document });
  runtimes.push(runtime);
  runWithApplicationRuntime(runtime, () => {
    setScheduler((run) => run());
    run();
  });
  return runtime;
}

let nextKey = 0;

/** A key no other test defined, as each module path is its own. */
function freshKey(name: string): string {
  return `./${name}${nextKey++}.tsx#${name}`;
}

/** A compiled-looking component: a `<b>` showing `prefix` and its `label` prop. */
function label(prefix: string, log: string[] = []) {
  return function Label(id: string, parent: string | null, props: PropsCell) {
    const node = document.createElement('b');
    const render = () => {
      node.textContent = `${prefix}:${String((props.value as { label: string }).label)}`;
    };
    registerEntity({ id, parent, render });
    props.receive = render;
    cleanup(id, () => log.push(`dispose ${prefix}`));
    render();
    return node;
  };
}

/** A parent holding local state (`count`) and one slot showing `child` with `label`. */
function parent(child: Function, title = 'parent') {
  const state = { count: 0, show: (_label: string) => {} };
  function Parent(id: string, parentId: string | null) {
    const root = document.createElement('main');
    const heading = document.createElement('h1');
    heading.textContent = `${title} ${state.count}`;
    const text = document.createTextNode('');
    root.append(heading, text);
    const entity = { id, parent: parentId, render() {} };
    registerEntity(entity);
    const slot = createValueSlot(text, { id, entity, batch: null });
    state.show = (value) => slot.write(createCompiledValue(child, { label: value }));
    state.show('one');
    cleanup(id, () => slot.dispose());
    return root;
  }
  return { Parent, state };
}

// The records were made by taking the fragment's nodes, and its caller then found none: the page lost them.
it('leaves the nodes of a component with several roots to its caller while a server\'s page is taken over', () => application(() => {
  const around = createTemplateCache([['main', 0, null]]);
  const roots = createTemplateCache([['h1', 0, 'Home'], ['a', 0, 'Drafts']]);
  const Home = (id: string, parentId: string | null) => {
    registerEntity({ id, parent: parentId, render() {} });
    return cloneTemplate(roots);
  };
  defineComponent(Home, freshKey('Home'));

  const host = document.createElement('div');
  host.innerHTML = '<!--aw:r:App--><!--[0--><main><!--[1v.0--><h1>Home</h1><!--[1v.1--><a>Drafts</a></main><!--/aw-->';
  const made = [...host.querySelectorAll('*')];
  runWithRenderEnvironment({ document: document as unknown as DocumentLike }, () => {
    adoptRoot(host.firstChild!, host.lastChild!, () => {
      const main = cloneTemplate(around) as Element;
      const entity = { id: 'app', parent: null, render() {} };
      registerEntity(entity);
      createValueSlot(main.firstChild as Comment, { id: 'app', entity, batch: null }).write(createCompiledValue(Home, {}));
      placeNodes(host, [main], null);
    }, undefined, true);
  });

  expect(host.textContent).toBe('HomeDrafts');
  expect([...host.querySelectorAll('*')].every((node, index) => node === made[index])).toBe(true);
  expect(componentAt(made[2]!)?.nodes.map((node) => made.indexOf(node as Element))).toEqual([1, 2]);
}));

it('mounts each live instance of a component defined again, keeping its props and its parent', () => application(() => {
  const key = freshKey('Label');
  const log: string[] = [];
  const first = defineComponent(label('v1', log), key);
  const { Parent } = parent(first);
  const host = document.createElement('div');
  defineComponent(Parent, freshKey('Parent'));
  mount(host, Parent as never);
  const heading = host.querySelector('h1');
  expect(host.querySelector('b')!.textContent).toBe('v1:one');

  defineComponent(label('v2', log), key);
  acceptComponents();

  expect(host.querySelector('b')!.textContent).toBe('v2:one');
  expect(host.querySelector('h1')).toBe(heading);
  expect(log).toEqual(['dispose v1']);
}));

it('sends later props to the new instance, and mounts new instances with the newest definition', () => application(() => {
  const key = freshKey('Label');
  const first = defineComponent(label('v1'), key);
  const { Parent, state } = parent(first);
  const host = document.createElement('div');
  defineComponent(Parent, freshKey('Parent'));
  mount(host, Parent as never);

  defineComponent(label('v2'), key);
  acceptComponents();
  state.show('two');
  expect(host.querySelector('b')!.textContent).toBe('v2:two');

  // A module that was not evaluated again still holds the first function.
  const other = document.createElement('div');
  const text = document.createTextNode('');
  other.append(text);
  const owner = { id: 'other', parent: null, render() {} };
  registerEntity(owner);
  createValueSlot(text, { id: owner.id, entity: owner, batch: null })
    .write(createCompiledValue(first, { label: 'three' }));
  expect(other.querySelector('b')!.textContent).toBe('v2:three');
}));

it('replaces an application root in place, and unmounting removes the new nodes', () => application(() => {
  const key = freshKey('App');
  const { Parent } = parent(defineComponent(label('child'), freshKey('Label')), 'first');
  defineComponent(Parent, key);
  const host = document.createElement('div');
  const app = mount(host, Parent as never);
  expect(host.querySelector('h1')!.textContent).toBe('first 0');

  const { Parent: Edited } = parent(defineComponent(label('child'), freshKey('Label')), 'edited');
  defineComponent(Edited, key);
  acceptComponents();
  expect(host.querySelector('h1')!.textContent).toBe('edited 0');
  expect(host.querySelectorAll('main')).toHaveLength(1);

  app.unmount();
  expect(host.childNodes).toHaveLength(0);
}));

it('replaces an outer instance once, and does not replace its new children again', () => application(() => {
  const parentKey = freshKey('Parent');
  const childKey = freshKey('Label');
  const log: string[] = [];
  const { Parent } = parent(defineComponent(label('v1', log), childKey));
  defineComponent(Parent, parentKey);
  const host = document.createElement('div');
  mount(host, Parent as never);

  const child = defineComponent(label('v2', log), childKey);
  const { Parent: Edited } = parent(child, 'edited');
  defineComponent(Edited, parentKey);
  acceptComponents();

  expect(host.textContent).toBe('edited 0v2:one');
  expect(log).toEqual(['dispose v1']);
}));

it('keeps the last good DOM when the new definition throws, and replaces it after a fix', () => application(() => {
  const key = freshKey('Label');
  const { Parent } = parent(defineComponent(label('v1'), key));
  defineComponent(Parent, freshKey('Parent'));
  const host = document.createElement('div');
  mount(host, Parent as never);

  defineComponent(() => { throw new Error('broken edit'); }, key);
  expect(() => acceptComponents()).toThrow('broken edit');
  expect(host.querySelector('b')!.textContent).toBe('v1:one');

  defineComponent(label('fixed'), key);
  acceptComponents();
  expect(host.querySelector('b')!.textContent).toBe('fixed:one');
  expect(host.querySelectorAll('b')).toHaveLength(1);
}));

it('stops the module-scope effects of a module evaluated again', () => application(() => {
  const log: string[] = [];
  registerEntity({ id: 'aw:effects:./store.ts', parent: null, render() {} });
  cleanup('aw:effects:./store.ts', () => log.push('stopped'));

  moduleEvaluating('./store.ts');
  expect(log).toEqual(['stopped']);
  expect(has('aw:effects:./store.ts')).toBe(false);
  // The first evaluation has nothing to stop.
  moduleEvaluating('./other.ts');
}));

/*
 * A record leaves with its instance, on each path that saves one: a mount, a replacement and a
 * failed replacement (`hot.ts`, `ensureDisposable`). Reviews 2026-12-04: a component with nothing
 * to update registers no entity (compiler `core/emit/dom.ts`, `inert`), and a replacement disposes
 * the old entity first, so records outlived their instances and kept their nodes.
 *
 * These check the records, not a collection: happy-dom holds removed nodes in its own mutation
 * records for a while, so whether a collection frees them varied with the tests run before.
 */

/** A parent whose one slot shows `child` or nothing, mounted under `key`. */
function toggling(child: Function) {
  const key = freshKey('Parent');
  const toggle = { show: (_shown: boolean) => {} };
  function Parent(id: string, parentId: string | null) {
    const root = document.createElement('main');
    const text = document.createTextNode('');
    root.append(text);
    const entity = { id, parent: parentId, render() {} };
    registerEntity(entity);
    const slot = createValueSlot(text, { id, entity, batch: null });
    toggle.show = (shown) => slot.write(shown ? createCompiledValue(child, {}) : null);
    toggle.show(true);
    cleanup(id, () => slot.dispose());
    return root;
  }
  defineComponent(Parent, key);
  /** The children of the parent the hot runtime holds records of. */
  const heldChildren = () => heldInstances().filter((id) => id.startsWith(`${key}/`));
  return { Parent, toggle, heldChildren };
}

/** A component that only returns an `<i>` showing `text`, registering no entity. */
function clone(text: string) {
  return function Static() {
    const node = document.createElement('i');
    node.textContent = text;
    return node;
  };
}

function shownText(host: Element): (string | null)[] {
  return [...host.querySelectorAll('i')].map((node) => node.textContent);
}

it('forgets an instance with nothing to update once it leaves', () => application(() => {
  const { Parent, toggle, heldChildren } = toggling(defineComponent(clone('static'), freshKey('Static')));
  const host = document.createElement('div');
  mount(host, Parent as never);
  expect(heldChildren()).toHaveLength(1);
  for (let round = 0; round < 3; round++) {
    toggle.show(false);
    expect(heldChildren()).toHaveLength(0);
    toggle.show(true);
    expect(heldChildren()).toHaveLength(1);
  }
  toggle.show(false);
  expect(heldChildren()).toHaveLength(0);
}));

it('replaces an instance with nothing to update in place, and forgets it once it leaves', () => application(() => {
  const key = freshKey('Static');
  const { Parent, toggle, heldChildren } = toggling(defineComponent(clone('first'), key));
  const host = document.createElement('div');
  const app = mount(host, Parent as never);

  defineComponent(clone('edited'), key);
  acceptComponents();
  expect(shownText(host)).toEqual(['edited']);
  expect(heldChildren()).toHaveLength(1);
  // Hidden after the edit: the new instance's record goes with it.
  toggle.show(false);
  expect(heldChildren()).toHaveLength(0);

  // Shown again with the newest definition, edited again, then the app unmounted.
  toggle.show(true);
  defineComponent(clone('again'), key);
  acceptComponents();
  expect(shownText(host)).toEqual(['again']);
  expect(heldChildren()).toHaveLength(1);
  app.unmount();
  expect(heldChildren()).toHaveLength(0);
}));

it('keeps the last good DOM of an instance with nothing to update after a failed edit, and forgets it once it leaves', () => application(() => {
  const key = freshKey('Static');
  const { Parent, toggle, heldChildren } = toggling(defineComponent(clone('good'), key));
  const host = document.createElement('div');
  mount(host, Parent as never);

  defineComponent(() => { throw new Error('broken edit'); }, key);
  expect(() => acceptComponents()).toThrow('broken edit');
  expect(shownText(host)).toEqual(['good']);
  expect(heldChildren()).toHaveLength(1);
  toggle.show(false);
  expect(heldChildren()).toHaveLength(0);
}));

it('forgets an instance with an entity of its own once it leaves after a failed edit', () => application(() => {
  // The replacement disposes the old entity before mounting the edit, so the record saved again
  // after the failure has none, whatever the component.
  const key = freshKey('Label');
  const { Parent, toggle, heldChildren } = toggling(defineComponent(function Label(id: string, parent: string | null) {
    registerEntity({ id, parent, render() {} });
    return document.createElement('b');
  }, key));
  const host = document.createElement('div');
  mount(host, Parent as never);

  defineComponent(() => { throw new Error('broken edit'); }, key);
  expect(() => acceptComponents()).toThrow('broken edit');
  expect(host.querySelector('b')).not.toBeNull();
  expect(heldChildren()).toHaveLength(1);
  toggle.show(false);
  expect(heldChildren()).toHaveLength(0);
}));

it('forgets a record of the factory API once its parent goes, after a failed update', () => application(() => {
  const host = document.createElement('div');
  registerEntity({ id: 'factory-root', parent: null, render() {} });
  const Child: HotComponentFactory = (id, parent) => {
    const node = document.createElement('i');
    registerHotComponent(Child, id, parent, [node], null);
    return node;
  };
  host.append(Child('factory-root/c0', 'factory-root'));

  expect(() => applyHotUpdate([[Child, () => { throw new Error('broken edit'); }, false]], 'factory-root')).toThrow('broken edit');
  expect(host.querySelector('i')).not.toBeNull();
  expect(heldInstances()).toContain('factory-root/c0');
  unregisterSubtree('factory-root');
  expect(heldInstances()).not.toContain('factory-root/c0');
}));

it('names the innermost component that made a node, and follows a replacement', () => application(() => {
  // The devtools ask this on hover (`wiki/devtools.md`).
  const labelKey = freshKey('Label');
  componentSource(labelKey, 12);
  const { Parent } = parent(defineComponent(label('v1'), labelKey));
  const parentKey = freshKey('Parent');
  defineComponent(Parent, parentKey);
  const host = document.createElement('div');
  mount(host, Parent as never);

  const inner = componentAt(host.querySelector('b')!.firstChild);
  expect(inner?.name).toBe('Label');
  expect(inner?.key).toBe(labelKey);
  expect(inner?.props).toEqual({ label: 'one' });
  expect([inner?.file, inner?.line]).toEqual([labelKey.slice(0, labelKey.indexOf('#')), 12]);
  expect(componentAt(host.querySelector('h1'))?.key).toBe(parentKey);
  expect(componentAt(host.querySelector('h1'))?.line).toBeNull();
  expect(componentAt(host)).toBeNull();
  expect(inspectComponent(inner!.parent!)?.key).toBe(parentKey);

  defineComponent(label('v2'), labelKey);
  acceptComponents();
  const replaced = componentAt(host.querySelector('b'));
  expect(replaced?.key).toBe(labelKey);
  expect(replaced?.nodes[0]).toBe(host.querySelector('b'));
}));

