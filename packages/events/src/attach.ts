/**
 * Element listener attachment (`on`), component handler wrapping (`pipe`),
 * and reusable modifier composition (`compose`).
 *
 * `on()` returns a ref callback tagged with `Symbol.for('auwla.refAssign')` so
 * `@auwla/runtime`'s `mountRef` attaches the listener synchronously during
 * element creation — matching native `onClick` timing, staying a no-op during
 * SSR, deferring during `$routed` preparation, and tearing down automatically
 * when the element's component, `if` branch, or keyed list row unmounts.
 */
import { mountChain, type ChainSource, type MountedChain } from './chain';
import type {
  ElementEvent,
  EventHandler,
  EventModifier,
  GenericEventModifier,
  ListenerOptions,
  ModifierContext,
  ModifierInput,
  TagElement,
} from './types';

/** Shared contract with `@auwla/runtime`'s `mountRef` for synchronous mount-time refs. */
const EAGER_REF = Symbol.for('auwla.refAssign');

/**
 * Shared contract with `@auwla/runtime`'s `refreshRef`: a mounted ref receives the ref a later
 * render made in its place. A list row makes a new `on(...)` for each new item.
 */
const REFRESH_REF = Symbol.for('auwla.refRefresh');

/** Shared contract with `@auwla/runtime`'s component entries for component-owned event pipelines. */
const EVENT_PIPE = Symbol.for('auwla.eventPipe');

/** Tells `@auwla/runtime` that pipelines exist, so it looks for them among components' props. */
const EVENT_PIPES_MADE = Symbol.for('auwla.eventPipesMade');
const EVENT_PIPE_BINDER = Symbol.for('auwla.eventPipeBinder');

function eventPipeOf(value: unknown): EventPipeDescriptor | undefined {
  if (typeof value !== 'function') return undefined;
  return (value as Function & { [EVENT_PIPE]?: EventPipeDescriptor })[EVENT_PIPE];
}

function installEventPipeBinder(): void {
  const host = globalThis as {
    [EVENT_PIPES_MADE]?: true;
    [EVENT_PIPE_BINDER]?: {
      bindSingle(pipes: Map<string, EventPipeHandle> | null, key: string, value: unknown): { pipes: Map<string, EventPipeHandle> | null; value: unknown };
      bindAll(pipes: Map<string, EventPipeHandle> | null, props: unknown, directCall?: boolean): { pipes: Map<string, EventPipeHandle> | null; props: unknown };
      disposeAll(pipes: Map<string, EventPipeHandle> | null): void;
    };
  };
  host[EVENT_PIPES_MADE] = true;
  if (host[EVENT_PIPE_BINDER] !== undefined) return;
  host[EVENT_PIPE_BINDER] = {
    bindSingle(pipes, key, value) {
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
    },
    bindAll(pipes, props, directCall = false) {
      if (directCall || typeof props !== 'object' || props === null) {
        if (pipes !== null && pipes.size > 0) {
          for (const handle of pipes.values()) handle.dispose();
          pipes.clear();
        }
        return { pipes, props };
      }
      const record = props as Record<string, unknown>;
      let map = pipes;
      let cloned: Record<string, unknown> | null = null;
      let seen: Set<string> | null = null;
      for (const key of Object.keys(record)) {
        const propDesc = Object.getOwnPropertyDescriptor(record, key);
        if (propDesc === undefined || !('value' in propDesc)) continue;
        const desc = eventPipeOf(propDesc.value);
        if (desc === undefined) continue;
        if (map === null) map = new Map<string, EventPipeHandle>();
        if (cloned === null) {
          cloned = Object.defineProperties({}, Object.getOwnPropertyDescriptors(record)) as Record<string, unknown>;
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
    },
    disposeAll(pipes) {
      if (pipes === null || pipes.size === 0) return;
      for (const handle of pipes.values()) handle.dispose();
      pipes.clear();
    },
  };
}

/** The handler and modifiers an `on(...)` ref was made with. */
const REF_SOURCE = Symbol('auwla.eventSource');

interface EventRef {
  [EAGER_REF]?: true;
  [REFRESH_REF]?: (next: unknown) => void;
  [REF_SOURCE]?: ChainSource<any>;
}

interface EventPipeHandle<E = unknown> {
  readonly event: string;
  readonly invoke: EventHandler<E>;
  update(next: EventPipeDescriptor<E>): void;
  dispose(): void;
}

interface EventPipeDescriptor<E = unknown> extends ChainSource<E> {
  readonly event: string;
  create(): EventPipeHandle<E>;
}

const noop: EventHandler<Event> = () => {};

/** Check whether an event originated inside `element`, accounting for Shadow DOM. */
function isInsideElement(element: EventTarget, event: Event): boolean {
  if (typeof event.composedPath === 'function') {
    const path = event.composedPath();
    if (path.length > 0) {
      return path.includes(element);
    }
  }

  const target = event.target;
  if (target === element) {
    return true;
  }

  if (
    typeof Node !== 'undefined'
    && element instanceof Node
    && target instanceof Node
  ) {
    return element.contains(target);
  }

  return false;
}

/**
 * Attach a DOM event listener with modifiers and options to an element via `ref`.
 *
 * Returns an eager ref callback whose disposer detaches the listener and drains
 * all modifier cleanups (such as pending debounce/throttle timers).
 */
export function on<
  K extends string,
  Tag extends string = string,
>(
  event: K,
  handler: ((event: ElementEvent<K, TagElement<Tag>>) => unknown) | undefined,
  modifiers?: readonly ModifierInput<ElementEvent<K, TagElement<Tag>>>[],
  options?: ListenerOptions,
): (element: TagElement<Tag>) => () => void {
  type TagEvent = ElementEvent<K, TagElement<Tag>>;

  const source: ChainSource<TagEvent> = {
    handler: (handler ?? noop) as EventHandler<TagEvent>,
    modifiers: modifiers as readonly EventModifier<TagEvent>[] | undefined,
  };
  /** What a later render wrote, once it has. The modifiers mounted are always the first ones. */
  let newest = source;
  const mounted = new Set<MountedChain<TagEvent>>();

  const attach = (element: TagElement<Tag>): (() => void) => {
    const disposers: Array<() => void> = [];
    const outside = options?.outside === true;

    // Outside listeners use capture on `ownerDocument` by default so an element
    // mounted synchronously inside a click handler never closes on that same
    // bubbling click, and outside clicks are still seen if a child stops bubbling.
    const capture = outside ? (options?.capture ?? true) : (options?.capture ?? false);
    const passive = options?.passive;

    const host = element as unknown as EventTarget;
    const target: EventTarget = outside
      ? ((element as unknown as { ownerDocument?: Document | null }).ownerDocument ?? host)
      : host;

    const addOptions: AddEventListenerOptions | boolean = passive === undefined
      ? capture
      : { capture, passive };

    let listening = true;

    const off = (): void => {
      if (!listening) return;
      listening = false;
      target.removeEventListener(event, listener, capture);
    };

    const context: ModifierContext = {
      event,
      element: host,
      off,
      onCleanup(disposer) {
        disposers.push(disposer);
      },
    };

    const chain = mountChain(source, context);
    if (newest !== source) chain.refresh(newest);
    mounted.add(chain);

    const listener: EventListener = (rawEvent) => {
      if (outside && isInsideElement(host, rawEvent)) {
        return;
      }
      chain.run(rawEvent as TagEvent);
    };

    target.addEventListener(event, listener, addOptions);

    return () => {
      off();
      mounted.delete(chain);
      for (let index = disposers.length - 1; index >= 0; index--) {
        disposers[index]!();
      }
      disposers.length = 0;
    };
  };

  const ref = attach as typeof attach & EventRef;
  ref[EAGER_REF] = true;
  ref[REF_SOURCE] = source;
  ref[REFRESH_REF] = (next) => {
    const later = typeof next === 'function' ? (next as EventRef)[REF_SOURCE] : undefined;
    if (later === undefined) return;
    newest = later;
    for (const chain of mounted) chain.refresh(later);
  };
  return attach;
}

function createPipeInstance<E>(
  event: string,
  source: ChainSource<E>,
): { readonly handle: EventPipeHandle<E>; readonly hasCleanup: () => boolean } {
  const disposers: Array<() => void> = [];
  let active = true;

  const off = (): void => {
    active = false;
  };

  const context: ModifierContext = {
    event,
    off,
    onCleanup(disposer) {
      disposers.push(disposer);
    },
  };

  const chain = mountChain(source, context);

  const invoke: EventHandler<E> = (incomingEvent: E) => {
    if (!active) return;
    return chain.run(incomingEvent);
  };

  const handle: EventPipeHandle<E> = {
    event,
    invoke,
    update(next) {
      chain.refresh(next);
    },
    dispose() {
      active = false;
      for (let index = disposers.length - 1; index >= 0; index--) {
        disposers[index]!();
      }
      disposers.length = 0;
    },
  };

  return { handle, hasCleanup: () => disposers.length > 0 };
}

/**
 * Wrap a handler with modifiers for a component event prop (`<Card @select.debounce(200)={...} />`).
 *
 * Accepts both DOM `Event` payloads and arbitrary component callback payloads
 * (such as `onSearch: (query: string) => void`).
 *
 * When passed as a prop to an Auwla component without `registerCleanup`, the
 * returned function carries a `Symbol.for('auwla.eventPipe')` descriptor so
 * `@auwla/runtime` binds the pipeline to that child component instance:
 * sibling prop updates refresh the handler and the modifiers' arguments without
 * resetting active timers or `once` state, and unmounting the child component
 * cancels all pending timers.
 * When `registerCleanup` is passed explicitly, the pipeline mounts immediately
 * and registers its disposer with that callback.
 */
export function pipe<E = Event>(
  event: string,
  handler: EventHandler<E> | undefined,
  modifiers?: readonly ModifierInput<NoInfer<E>>[],
  registerCleanup?: (disposer: () => void) => void,
): EventHandler<E> {
  const source: ChainSource<E> = {
    handler: (handler ?? noop) as EventHandler<E>,
    modifiers: modifiers as readonly EventModifier<E>[] | undefined,
  };

  if (registerCleanup !== undefined) {
    const { handle, hasCleanup } = createPipeInstance(event, source);
    if (hasCleanup()) {
      registerCleanup(() => handle.dispose());
    }
    return handle.invoke;
  }

  let standalone: EventPipeHandle<E> | undefined;
  const descriptor: EventPipeDescriptor<E> = {
    event,
    ...source,
    create: () => createPipeInstance(event, source).handle,
  };

  const callable = ((incomingEvent: E) => {
    if (standalone === undefined) {
      standalone = descriptor.create();
    }
    return standalone.invoke(incomingEvent);
  }) as EventHandler<E> & { [EVENT_PIPE]?: EventPipeDescriptor<E> };

  callable[EVENT_PIPE] = descriptor;
  installEventPipeBinder();
  return callable;
}

/**
 * Combine multiple modifiers left-to-right into one reusable modifier.
 *
 * ```ts
 * const safeSearch = compose(debounce(300), log('search'));
 * // <input @input.safeSearch={search()} />
 * ```
 */
export function compose(...modifiers: readonly ModifierInput<any>[]): GenericEventModifier {
  return <E = Event>(next: EventHandler<E>, context: ModifierContext): EventHandler<E> => {
    return mountChain({ handler: next, modifiers: modifiers as readonly EventModifier<E>[] }, context).run;
  };
}
