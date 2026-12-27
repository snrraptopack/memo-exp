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

/** Shared contract with `@auwla/runtime`'s component entries for component-owned event pipelines. */
const EVENT_PIPE = Symbol.for('auwla.eventPipe');

interface EventPipeHandle<E = unknown> {
  readonly event: string;
  readonly invoke: EventHandler<E>;
  update(next: EventPipeDescriptor<E>): void;
  dispose(): void;
}

interface EventPipeDescriptor<E = unknown> {
  readonly event: string;
  readonly handler: EventHandler<E>;
  create(): EventPipeHandle<E>;
}

const noop: EventHandler<Event> = () => {};

/** Compose modifiers right-to-left so they execute in authored left-to-right order. */
function buildChain<E>(
  handler: EventHandler<E>,
  modifiers: readonly EventModifier<E>[] | undefined,
  context: ModifierContext,
): EventHandler<E> {
  let current: EventHandler<E> = handler;

  if (modifiers === undefined) {
    return current;
  }

  for (let index = modifiers.length - 1; index >= 0; index--) {
    const modifier = modifiers[index];
    if (modifier !== undefined) {
      current = modifier(current, context);
    }
  }

  return current;
}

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

    const terminal = (handler ?? noop) as EventHandler<ElementEvent<K, TagElement<Tag>>>;
    const run = buildChain(terminal, modifiers as readonly EventModifier<ElementEvent<K, TagElement<Tag>>>[] | undefined, context);

    const listener: EventListener = (rawEvent) => {
      if (outside && isInsideElement(host, rawEvent)) {
        return;
      }
      run(rawEvent as ElementEvent<K, TagElement<Tag>>);
    };

    target.addEventListener(event, listener, addOptions);

    return () => {
      off();
      for (let index = disposers.length - 1; index >= 0; index--) {
        disposers[index]!();
      }
      disposers.length = 0;
    };
  };

  (attach as ((element: TagElement<Tag>) => () => void) & { [EAGER_REF]?: true })[EAGER_REF] = true;
  return attach;
}

function createPipeInstance<E>(
  event: string,
  initialHandler: EventHandler<E>,
  modifiers: readonly EventModifier<E>[] | undefined,
): { readonly handle: EventPipeHandle<E>; readonly hasCleanup: () => boolean } {
  const disposers: Array<() => void> = [];
  let active = true;
  let currentHandler: EventHandler<E> = initialHandler;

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

  const run = buildChain<E>((incomingEvent) => currentHandler(incomingEvent), modifiers, context);

  const invoke: EventHandler<E> = (incomingEvent: E) => {
    if (!active) return;
    return run(incomingEvent);
  };

  const handle: EventPipeHandle<E> = {
    event,
    invoke,
    update(next) {
      currentHandler = next.handler;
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
 * sibling prop updates refresh the handler without resetting active timers or
 * `once` state, and unmounting the child component cancels all pending timers.
 * When `registerCleanup` is passed explicitly, the pipeline mounts immediately
 * and registers its disposer with that callback.
 */
export function pipe<E = Event>(
  event: string,
  handler: EventHandler<E> | undefined,
  modifiers?: readonly ModifierInput<NoInfer<E>>[],
  registerCleanup?: (disposer: () => void) => void,
): EventHandler<E> {
  const terminal = (handler ?? noop) as EventHandler<E>;
  const list = modifiers as readonly EventModifier<E>[] | undefined;

  if (registerCleanup !== undefined) {
    const { handle, hasCleanup } = createPipeInstance(event, terminal, list);
    if (hasCleanup()) {
      registerCleanup(() => handle.dispose());
    }
    return handle.invoke;
  }

  let standalone: EventPipeHandle<E> | undefined;
  const descriptor: EventPipeDescriptor<E> = {
    event,
    handler: terminal,
    create: () => createPipeInstance(event, terminal, list).handle,
  };

  const callable = ((incomingEvent: E) => {
    if (standalone === undefined) {
      standalone = descriptor.create();
    }
    return standalone.invoke(incomingEvent);
  }) as EventHandler<E> & { [EVENT_PIPE]?: EventPipeDescriptor<E> };

  callable[EVENT_PIPE] = descriptor;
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
    return buildChain(next, modifiers as readonly EventModifier<E>[], context);
  };
}
