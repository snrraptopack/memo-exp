/**
 * Component calls as values (wiki/compiler/output.md, "Phase 6 design").
 *
 * `<Label text={name} />` compiles to `createComponentValue(Label, props, key)`.
 * The value slot that shows it mounts the component with a props cell; writing
 * the same component and key again sends the new props through that cell. A
 * string tag (`<Tag>` holding `'h1'`) is a host element set generically.
 */
import { getEntity, getExtensionStore, registerEntity, unregisterSubtree, type Entity } from './kernel';
import { cleanup, ownCleanup } from './cleanup';
import { mountRef, refreshRef, type RefValue } from './refs';
import { patchDomProps } from './dom-props';
import { cloneTemplate, createTemplateCache } from './markup';
import { rendersViews } from './view';
import { serverViews } from './view-bridge';
import { createContentHolder } from './content-holder';
import { createComputation } from './computation';
import { mutationTime } from './mutation';
import { setSelectValue } from './setters';
import { createWriteBatch } from './write-batch';
import { createBuildScope } from './build-scope';
import { aliasRoot, registerRootFactory, rootFactoryStore } from './mount-core';
import {
  createRenderValue,
  createValueSlot,
  type RenderEntry,
  type RenderOwner,
  type RenderProgram,
  type ValueSlot,
} from './render-value';

/** What a compiled component receives as `_props`: the current props, and how to hear new ones. */
export interface PropsCell {
  readonly presentation?: unknown;
  value: unknown;
  arguments: readonly unknown[];
  /** Set by the component: called with each new props object from its parent. */
  receive: ((next: unknown) => void) | null;
  set(next: unknown, args?: readonly unknown[]): void;
}

type Props = Record<string, unknown>;
type Component = (
  id: string,
  parent: string | null,
  props: PropsCell,
  namespace?: 'html' | 'svg',
  setupOnly?: boolean,
) => unknown;

function asProps(value: unknown): Props {
  if (value !== null && typeof value === 'object') {
    return value as Props;
  }
  return {};
}

/** Use the intrinsic even when an authored binding shadows Object. */
export const sameValue = Object.is;

/**
 * Whether two objects the compiler or a rest pattern created hold the same
 * values. Such an object is new on every evaluation, so its identity says
 * nothing; its fields do. Edits inside a field are found by `mutatedSince`.
 */
export function sameProps(previous: unknown, next: unknown): boolean {
  if (Object.is(previous, next)) {
    return true;
  }
  if (previous === null || next === null || typeof previous !== 'object' || typeof next !== 'object') {
    return false;
  }
  if (Array.isArray(previous) !== Array.isArray(next)) {
    return false;
  }
  if (Array.isArray(previous) && previous.length !== (next as unknown[]).length) {
    return false;
  }
  const keys = enumerableKeys(next);
  const previousKeys = enumerableKeys(previous);
  if (keys.length !== previousKeys.length) {
    return false;
  }
  for (const [index, key] of keys.entries()) {
    // The order is observable through Object.keys/Reflect.ownKeys in the
    // child. Symbols participate in native object spread and rest too.
    if (key !== previousKeys[index]) {
      return false;
    }
    const previousValue = (previous as Record<PropertyKey, unknown>)[key];
    const nextValue = (next as Record<PropertyKey, unknown>)[key];
    if (!Object.is(previousValue, nextValue)) {
      return false;
    }
  }
  return true;
}

/** Match the enumerable own fields copied by native object spread/rest. */
function enumerableKeys(value: object): (string | symbol)[] {
  const keys: (string | symbol)[] = Object.keys(value);
  for (const symbol of Object.getOwnPropertySymbols(value)) {
    if (Object.prototype.propertyIsEnumerable.call(value, symbol)) {
      keys.push(symbol);
    }
  }
  return keys;
}

export function createPropsCell(value: unknown, args: readonly unknown[] = [value], presentation?: unknown): PropsCell {
  const cell: PropsCell = {
    presentation,
    value,
    arguments: args,
    receive: null,
    set(next, args = [next]) {
      // The receiver compares each binding with its last parent value, and
      // asks `mutatedSince` about a value passed again, which may be edited.
      cell.value = next;
      cell.arguments = args;
      cell.receive?.(next);
    },
  };
  return cell;
}

const componentPrograms = new WeakMap<Function, RenderProgram>();
const nativePrograms = new WeakSet<RenderProgram>();
const compiledComponents = new WeakSet<Function>();
const hostPrograms = new Map<string, RenderProgram>();
/** Numbers discarded setup calls (`componentSetup`), which mount nothing and leave no id behind. */
let nextSetup = 0;

/**
 * The id of the next component `owner` mounts: its owner's id and its place among that owner's
 * components (`root/c0`, `root/c1`). It counts per owner and per application runtime, so the server
 * and the browser give a component the same id whatever ran before, and ids scoped to an instance
 * (`scoped-ids.ts`) match on both. A component that holds a slot has an entity of its own id, which
 * keeps the count and is dropped with it; an owner without one counts in its runtime.
 */
function childId(owner: RenderOwner): string {
  const entity = owner.entity;
  let index: number;
  if (entity !== undefined && entity.id === owner.id) {
    index = entity.childCount ?? 0;
    entity.childCount = index + 1;
  } else {
    const counts = getExtensionStore('aw:child-counts', () => new Map<string, number>());
    index = counts.get(owner.id) ?? 0;
    counts.set(owner.id, index + 1);
  }
  return `${owner.id}/c${index}`;
}

/** What a compiled component is called with: enough to call a new definition the same way. */
export interface ComponentMount {
  readonly id: string;
  readonly parent: string | null;
  readonly cell: PropsCell;
  readonly namespace: 'html' | 'svg' | undefined;
}

/**
 * What hot replacement (`hot.ts`) watches. Only a dev server's modules import it, so a production
 * page pays one null check per component mount and nothing else.
 */
export interface ComponentHooks {
  /** A module defined `component` under `key` (`./App.tsx#App`), again after an edit. */
  defined(component: Function, key: string): void;
  /** Calls `component`, or its newest definition, remembers the instance, and returns its output. */
  mount(component: Function, instance: ComponentMount): unknown;
  /** Records the current authored sites of a native host value. */
  host(element: Element, anchor: Text, props: Record<PropertyKey, unknown>): void;
  /** What a state of the instance `id` starts from (`keepState`). */
  state(id: string, slot: string, initial: unknown, read: () => unknown): unknown;
}
let hooks: ComponentHooks | null = null;

/** Takes the hooks of a development build, or none, and gives those there were, so a test can put them back. */
export function installComponentHooks(installed: ComponentHooks | null): ComponentHooks | null {
  const before = hooks;
  hooks = installed;
  return before;
}

/**
 * In a development build, a component's `let count = 0` starts from this: `initial`, or what the
 * state held when an edit replaced the instance (`compiler/src/features/hot/kept-state.ts`).
 * `slot` is the component's key and the declaration as written; `read` gives the state's value.
 */
export function keepState<T>(id: string, slot: string, initial: T, read: () => T): T {
  return hooks === null ? initial : hooks.state(id, slot, initial, read) as T;
}

/** Keep calling-convention metadata outside authored functions and objects. */
export function defineComponent<T extends Function>(component: T, rootId?: string): T {
  compiledComponents.add(component);
  if (rootId !== undefined) {
    hooks?.defined(component, rootId);
    registerRootFactory(component, {
      id: rootId,
      create() {
        const cell = createPropsCell({});
        if (hooks !== null) {
          return hooks.mount(component, { id: rootId, parent: null, cell, namespace: undefined }) as Node;
        }
        return (component as unknown as Component)(rootId, null, cell) as Node;
      },
    });
  }
  return component;
}

/**
 * JSX-only controls participate in identity and readiness, never in the child's
 * authored props object. Spreads have already evaluated their getters.
 */
function withoutControls(props: unknown): unknown {
  const attributes = asProps(props);
  const has = Object.prototype.hasOwnProperty;
  if (!has.call(attributes, 'key') && !has.call(attributes, 'suspend')) return props;

  const { key: _key, suspend: _suspend, ...forwarded } = attributes;
  return forwarded;
}

/**
 * `<Row a={1} />` where the compiler knows `Row` is a compiled component. It needs
 * none of what an unknown tag might: a host element's props, or a native renderer.
 */
export function createCompiledValue(
  component: Function, props: unknown, key?: unknown, presentation?: unknown, bounded = false,
): object {
  const identity = key === undefined ? asProps(props).key : key;
  const program = componentProgram(component as Component);
  return createRenderValue(program, [withoutControls(props), undefined, presentation],
    identity, bounded && hooks === null && !nativePrograms.has(program));
}

/** A bounded compiled component with key first and no other controls.
 * A fields-only receiver already compares each binding and checks in-place
 * edits. It cannot observe the identity of the compiler's props literal. */
export function createKeyedComponent(component: Function, key: unknown, props: unknown, fieldsOnly: boolean): object {
  const program = componentProgram(component as Component);
  const direct = hooks === null && !nativePrograms.has(program);
  return createRenderValue(program, [props, undefined, undefined, direct && fieldsOnly], key, direct);
}

/** Capture a single named input by value. Its container belongs to each
 * consuming mount, so evaluating an unchanged row needs no props literal. */
export function createKeyedField(component: Function, key: unknown, name: string, value: unknown): object {
  const program = componentProgram(component as Component);
  if (hooks !== null || nativePrograms.has(program)) {
    return createRenderValue(program, [{ [name]: value }, undefined, undefined, false], key);
  }
  return createRenderValue(program, [value, undefined, undefined, name], key, true);
}

/** A component call, or a string tag, as a value a slot can show. */
export function createComponentValue(callee: unknown, props: unknown, key?: unknown, presentation?: unknown): object {
  const identity = key === undefined ? asProps(props).key : key;
  const inputs = withoutControls(props);
  if (typeof callee === 'function') {
    const component = valueComponents.get(callee) ?? callee;
    const program = componentProgram(component as Component, nativeComponentProgram);
    return createRenderValue(program, [inputs, undefined, presentation], identity);
  }
  if (typeof callee === 'string') {
    return createRenderValue(hostProgram(callee), [inputs], identity);
  }
  throw new TypeError(`A JSX tag must be a component or a tag name, not ${String(callee)}`);
}

/**
 * A component used as a value (`items.map(Row)`): calling it returns what
 * `<Row {...props} />` would, as the reference's direct call returns markup.
 */
const valueFunctions = new WeakMap<Function, (...args: unknown[]) => object>();
const valueComponents = new WeakMap<Function, Function>();
export function componentValue(component: Function): (...args: unknown[]) => object {
  let adapter = valueFunctions.get(component);
  if (adapter === undefined) {
    defineComponent(component);
    // An ordinary call receives its authored object unchanged. Copying it here
    // would invoke unused getters and change parameter/default semantics.
    // Branding above already established the calling convention. Omit the
    // opaque factory here so root-only adapters do not retain its renderer.
    adapter = (...args: unknown[]) => {
      const program = componentProgram(component as Component);
      return createRenderValue(program, [args[0], args]);
    };
    // `Row.name` reads the same through the adapter as through the function.
    Object.defineProperty(adapter, 'name', { value: component.name, configurable: true });
    valueFunctions.set(component, adapter);
    // Aliases can already hold this adapter. Re-reading one must preserve its
    // identity, arguments and root factory, rather than wrapping it again.
    valueFunctions.set(adapter, adapter);
    valueComponents.set(adapter, component);
    aliasRoot(adapter, component);
    const root = rootFactoryStore().get(component);
    if (root !== undefined) {
      // An authored entry passes a value reference to mount(), which still
      // needs the compiled root factory rather than the callable adapter body.
      registerRootFactory(adapter, root);
    }
  }
  return adapter;
}

/**
 * The component behind a `componentValue` adapter, or the value itself. A server rendering a root
 * it was handed as a value (`app.ssr(App)`) renders the component, not the adapter's render value.
 */
export function valueComponent(value: Function): Function {
  return valueComponents.get(value) ?? value;
}

/** A discarded native call runs setup without mounting its returned markup. */
export function componentSetup(component: Component): (...args: unknown[]) => void {
  const callable = (valueComponents.get(component) ?? component) as Component;
  return (...args: unknown[]) => {
    const id = `aw:setup:${nextSetup++}`;
    callable(id, null, createPropsCell(args[0], args), 'html', true);
    unregisterSubtree(id);
  };
}

function nodesOf(output: unknown): Node[] {
  if (output === null || output === undefined) {
    return [];
  }
  const node = output as Node;
  // A fragment empties when inserted; keep its children.
  if (node.nodeType === 11) {
    return Array.from(node.childNodes);
  }
  return [node];
}

// The fourth capture tells the receiver whether props identity is hidden.
// A string also supplies the one field omitted from the captured input.
function fieldMode(values: readonly unknown[]): boolean | string {
  const mode = values.length > 3 ? values[3] : false;
  return typeof mode === 'string' ? mode : mode === true;
}

/** Shared contract with `@auwla/events`'s `pipe()` for component-owned event pipelines. */
const EVENT_PIPE = Symbol.for('auwla.eventPipe');

export interface EventPipeHandle {
  readonly event: string;
  readonly invoke: Function;
  update(next: EventPipeDescriptor): void;
  dispose(): void;
}

interface EventPipeDescriptor {
  readonly event: string;
  create(): EventPipeHandle;
}

/**
 * Set by `pipe()` once it made one. Until then no prop can hold a pipeline, and looking through
 * every prop of every component, at each mount and update, would be work for nothing.
 */
const EVENT_PIPES_MADE = Symbol.for('auwla.eventPipesMade');

function eventPipesMade(): boolean {
  return (globalThis as { [EVENT_PIPES_MADE]?: true })[EVENT_PIPES_MADE] === true;
}

function eventPipeOf(value: unknown): EventPipeDescriptor | undefined {
  if (typeof value !== 'function') return undefined;
  return (value as Function & { [EVENT_PIPE]?: EventPipeDescriptor })[EVENT_PIPE];
}

function bindSingleEventPipe(
  pipes: Map<string, EventPipeHandle> | null,
  key: string,
  value: unknown,
): { pipes: Map<string, EventPipeHandle> | null; value: unknown } {
  const desc = eventPipeOf(value);
  if (desc === undefined) {
    const existing = pipes?.get(key);
    if (existing !== undefined) {
      existing.dispose();
      pipes!.delete(key);
    }
    return { pipes, value };
  }
  const map = pipes ?? new Map<string, EventPipeHandle>();
  const existing = map.get(key);
  if (existing !== undefined && existing.event === desc.event) {
    existing.update(desc);
    return { pipes: map, value: existing.invoke };
  }
  existing?.dispose();
  const handle = desc.create();
  map.set(key, handle);
  return { pipes: map, value: handle.invoke };
}

export function bindEventPipes(
  pipes: Map<string, EventPipeHandle> | null,
  props: unknown,
  directCall = false,
): { pipes: Map<string, EventPipeHandle> | null; props: unknown } {
  if (directCall || typeof props !== 'object' || props === null) {
    if (pipes !== null && pipes.size > 0) {
      for (const handle of pipes.values()) handle.dispose();
      pipes.clear();
    }
    return { pipes, props };
  }
  if (pipes === null && !eventPipesMade()) return { pipes, props };
  const record = props as Props;
  let map = pipes;
  let cloned: Props | null = null;
  let seen: Set<string> | null = null;

  for (const key of Object.keys(record)) {
    // Inspect own data descriptors without invoking getters on authored props objects.
    const propDesc = Object.getOwnPropertyDescriptor(record, key);
    if (propDesc === undefined || !('value' in propDesc)) continue;
    const desc = eventPipeOf(propDesc.value);
    if (desc === undefined) continue;
    if (map === null) map = new Map<string, EventPipeHandle>();
    if (cloned === null) {
      cloned = Object.defineProperties({}, Object.getOwnPropertyDescriptors(record)) as Props;
    }
    if (pipes !== null && seen === null) seen = new Set<string>();
    seen?.add(key);

    const existing = map.get(key);
    if (existing !== undefined && existing.event === desc.event) {
      existing.update(desc);
      cloned[key] = existing.invoke;
    } else {
      existing?.dispose();
      const handle = desc.create();
      map.set(key, handle);
      cloned[key] = handle.invoke;
    }
  }

  if (pipes !== null && pipes.size > 0) {
    for (const [key, handle] of pipes) {
      if (seen === null || !seen.has(key)) {
        handle.dispose();
        pipes.delete(key);
      }
    }
  }

  return { pipes: map, props: cloned ?? props };
}

export function disposeEventPipes(pipes: Map<string, EventPipeHandle> | null): void {
  if (pipes === null || pipes.size === 0) return;
  for (const handle of pipes.values()) {
    handle.dispose();
  }
  pipes.clear();
}

/** A compiled mount needs its own cell and lifetime, but the render program
 * always calls update and dispose on the entry that owns them. */
class ComponentEntry implements RenderEntry {
  constructor(
    readonly nodes: Node[],
    private readonly id: string,
    private readonly cell: PropsCell,
    private fieldsOnly: boolean | string,
    private fieldTime: number,
    private pipes: Map<string, EventPipeHandle> | null,
  ) {}

  update(next: readonly unknown[]): void {
    const nextFields = fieldMode(next);
    if (typeof nextFields === 'string' && this.fieldsOnly === nextFields && hooks === null) {
      // The generated receiver compares this own field with the last
      // parent value. A possible edit still needs its normal checks.
      const bound = bindSingleEventPipe(this.pipes, nextFields, next[0]);
      this.pipes = bound.pipes;
      const props = this.cell.value as Props;
      const time = mutationTime();
      if (time === this.fieldTime && sameValue(props[nextFields], bound.value)) return;
      // A failed receiver must be retried. Work during delivery may also
      // advance the clock, so only remember the time from before the call.
      this.fieldTime = -1;
      props[nextFields] = bound.value;
      this.cell.set(props, this.cell.arguments);
      this.fieldTime = time;
      return;
    }
    this.fieldTime = -1;
    const rawProps = typeof nextFields === 'string' ? { [nextFields]: next[0] } : next[0];
    const args = next[1] as readonly unknown[] | undefined;
    const bound = bindEventPipes(this.pipes, rawProps, args !== undefined);
    this.pipes = bound.pipes;
    const props = bound.props;
    // A JSX call builds a new props object each time. Keep the one the
    // child holds while its fields are the same. Direct call arguments
    // are authored values, compared by identity.
    if (!(this.fieldsOnly && nextFields) && args === undefined && sameProps(this.cell.value, props)) {
      this.fieldsOnly = false;
      this.cell.set(this.cell.value);
      return;
    }
    this.fieldsOnly = nextFields;
    this.cell.set(props, args);
  }

  dispose(): void {
    disposeEventPipes(this.pipes);
    unregisterSubtree(this.id);
  }
}

/** Only dynamic tags supply the native factory; adapters brand their function first. */
function componentProgram(
  component: Component,
  fallback?: (component: Component) => RenderProgram,
): RenderProgram {
  let program = componentPrograms.get(component);
  if (program !== undefined) {
    return program;
  }

  // A native program created before branding must remain native. Passing its
  // factory keeps one shared cache and avoids brand checks on cached calls.
  if (fallback && !compiledComponents.has(component)) {
    program = fallback(component);
    nativePrograms.add(program);
    componentPrograms.set(component, program);
    return program;
  }

  program = {
    component,
    mount(values: readonly unknown[], owner: RenderOwner): RenderEntry {
      const id = childId(owner);
      const fieldsOnly = fieldMode(values);
      const rawProps = typeof fieldsOnly === 'string' ? { [fieldsOnly]: values[0] } : values[0];
      const args = values[1] as readonly unknown[] | undefined;
      const bound = bindEventPipes(null, rawProps, args !== undefined);
      const props = bound.props;
      const cell = createPropsCell(props, args, values[2]);
      const parent = owner.entity?.id ?? null;
      const fieldTime = typeof fieldsOnly === 'string' ? mutationTime() : -1;
      const nodes = nodesOf(hooks === null
        ? component(id, parent, cell, owner.namespace)
        : hooks.mount(component, { id, parent, cell, namespace: owner.namespace }));
      return new ComponentEntry(nodes, id, cell, fieldsOnly, fieldTime, bound.pipes);
    },
  };
  componentPrograms.set(component, program);
  return program;
}

/**
 * An opaque tag can be any ordinary callable returning JSX. Its own syntax was
 * compiled as stored values, so invoke it natively and let a value slot render
 * the result. A collector follows hidden reads in its closures and helpers.
 */
function nativeComponentProgram(component: Function): RenderProgram {
  return {
    native: component,
    mount(initial: readonly unknown[], owner: RenderOwner): RenderEntry {
      const id = childId(owner);
      let values = initial;
      let mounted = false;
      const entity: Entity = { id, parent: owner.entity?.id ?? null, render: render };
      const batch = createWriteBatch(entity);
      const scope = createBuildScope();
      const computation = createComputation(batch.mark, entity);
      // What it shows goes before a text in a fragment; on a server, into a view of that text.
      const [content, contentNodes] = createContentHolder({ ...owner, id, entity, batch });

      let pipes: Map<string, EventPipeHandle> | null = null;
      function render(): void {
        const frame = scope.enter(() => {
          if (!mounted && getEntity(id) === entity) {
            disposeEventPipes(pipes);
            unregisterSubtree(id);
          }
        });
        computation.begin();
        const args = values[1] as readonly unknown[] | undefined;
        const bound = bindEventPipes(pipes, values[0], args !== undefined);
        pipes = bound.pipes;
        const output = Reflect.apply(component, undefined, args ?? [bound.props]);
        computation.end();
        content.write(output);
        scope.leave(frame);
      }

      registerEntity(entity);
      cleanup(id, () => {
        disposeEventPipes(pipes);
        computation.dispose();
        content.dispose();
      });
      batch.beginMount();
      render();
      batch.activate();
      mounted = true;
      return {
        nodes: contentNodes(),
        update(next) {
          values = next;
          render();
        },
        dispose() {
          unregisterSubtree(id);
        },
      };
    },
  };
}

function hostProgram(tag: string): RenderProgram {
  let program = hostPrograms.get(tag);
  if (program !== undefined) {
    return program;
  }
  // The element and its child's anchor, as a template the browser clones and a view the server
  // clones (`viewElement`): one creation each, numbered alike, as a compiled element is.
  const template = createTemplateCache([[tag, 0, '']]);
  program = {
    host: tag,
    mount(values: readonly unknown[], owner: RenderOwner): RenderEntry {
      const svg =owner.namespace === 'svg' || tag === 'svg';
      const namespace = svg ? 'svg' : 'html';
      let element: Element;
      // The child's anchor in a browser; a server's view holds the child as a region in hole 1.
      let anchor: Text | null = null;
      let node: Node;
      let content: ValueSlot;
      const childOwner = { ...owner, namespace: svg && tag !== 'foreignObject' ? 'svg' as const : 'html' as const };
      if (rendersViews()) {
        ({ element, node, content } = serverViews().element(tag, namespace, childOwner));
      } else {
        element = cloneTemplate(template, namespace) as Element;
        anchor = element.firstChild as Text;
        node = element;
        content = createValueSlot(anchor, childOwner);
      }
      // Listeners commit their writes when they return, as template events do.
      const wrapped = new WeakMap<Function, Function>();
      const listener = (handler: Function): Function => {
        if (owner.batch === null) {
          return handler;
        }
        let wrapper = wrapped.get(handler);
        if (wrapper === undefined) {
          wrapper = owner.batch.listener(handler as (...args: unknown[]) => unknown);
          wrapped.set(handler, wrapper);
        }
        return wrapper;
      };
      const apply = (value: unknown) => {
        const { children, ...attributes } = asProps(value);
        for (const [name, handler] of Object.entries(attributes)) {
          if (!/^on[A-Z]/.test(name) || typeof handler !== 'function') {
            continue;
          }
          attributes[name] = listener(handler);
        }
        patchDomProps(element, attributes);
        // Hot replacement's (`hot.ts`), which a server build never has.
        if (anchor !== null) hooks?.host(element, anchor, attributes);
        content.write(children);
        // The value was written before the options it selects were there.
        if (tag === 'select' && Object.hasOwn(attributes, 'value')) {
          setSelectValue(element as HTMLSelectElement, attributes.value);
        }
      };
      apply(values[0]);
      const { ref } = asProps(values[0]);
      const releaseRef = ownCleanup(owner.entity?.id ?? owner.id, mountRef(element, ref as RefValue<Element>));
      return {
        nodes: [node],
        update(next) {
          apply(next[0]);
          refreshRef(ref, asProps(next[0]).ref);
        },
        dispose() {
          releaseRef();
          content.dispose();
        },
      };
    },
  };
  hostPrograms.set(tag, program);
  return program;
}
