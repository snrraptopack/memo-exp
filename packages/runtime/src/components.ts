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
import { mountRef, type RefValue } from './refs';
import { patchDomProps } from './dom-props';
import { cloneTemplate, createTemplateCache } from './markup';
import { rendersViews } from './view';
import { serverViews } from './view-bridge';
import { createContentHolder } from './content-holder';
import { createComputation } from './computation';
import { mutationTime } from './mutation';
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

export function installComponentHooks(installed: ComponentHooks): void {
  hooks = installed;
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

/** A compiled mount needs its own cell and lifetime, but the render program
 * always calls update and dispose on the entry that owns them. */
class ComponentEntry implements RenderEntry {
  constructor(
    readonly nodes: Node[],
    private readonly id: string,
    private readonly cell: PropsCell,
    private fieldsOnly: boolean | string,
    private fieldTime: number,
  ) {}

  update(next: readonly unknown[]): void {
    const nextFields = fieldMode(next);
    if (typeof nextFields === 'string' && this.fieldsOnly === nextFields && hooks === null) {
      // The generated receiver compares this own field with the last
      // parent value. A possible edit still needs its normal checks.
      const props = this.cell.value as Props;
      const time = mutationTime();
      if (time === this.fieldTime && sameValue(props[nextFields], next[0])) return;
      // A failed receiver must be retried. Work during delivery may also
      // advance the clock, so only remember the time from before the call.
      this.fieldTime = -1;
      props[nextFields] = next[0];
      this.cell.set(props, this.cell.arguments);
      this.fieldTime = time;
      return;
    }
    this.fieldTime = -1;
    const props = typeof nextFields === 'string' ? { [nextFields]: next[0] } : next[0];
    const args = next[1] as readonly unknown[] | undefined;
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
    mount(values: readonly unknown[], owner: RenderOwner): RenderEntry {
      const id = childId(owner);
      const fieldsOnly = fieldMode(values);
      const props = typeof fieldsOnly === 'string' ? { [fieldsOnly]: values[0] } : values[0];
      const cell = createPropsCell(props, values[1] as readonly unknown[] | undefined, values[2]);
      const parent = owner.entity?.id ?? null;
      const fieldTime = typeof fieldsOnly === 'string' ? mutationTime() : -1;
      const nodes = nodesOf(hooks === null
        ? component(id, parent, cell, owner.namespace)
        : hooks.mount(component, { id, parent, cell, namespace: owner.namespace }));
      return new ComponentEntry(nodes, id, cell, fieldsOnly, fieldTime);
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

      function render(): void {
        const frame = scope.enter(() => {
          if (!mounted && getEntity(id) === entity) {
            unregisterSubtree(id);
          }
        });
        computation.begin();
        const args = values[1] as readonly unknown[] | undefined;
        const output = Reflect.apply(component, undefined, args ?? [values[0]]);
        computation.end();
        content.write(output);
        scope.leave(frame);
      }

      registerEntity(entity);
      cleanup(id, () => {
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
    mount(values: readonly unknown[], owner: RenderOwner): RenderEntry {
      const svg = owner.namespace === 'svg' || tag === 'svg';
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
      };
      apply(values[0]);
      const releaseRef = ownCleanup(owner.entity?.id ?? owner.id, mountRef(element, asProps(values[0]).ref as RefValue<Element>));
      return {
        nodes: [node],
        update(next) {
          apply(next[0]);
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
