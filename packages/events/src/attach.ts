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

/**
 * Wrap a handler with modifiers for a component event prop (`<Card @select.debounce(200)={...} />`).
 *
 * Accepts both DOM `Event` payloads and arbitrary component callback payloads
 * (such as `onSearch: (query: string) => void`). When `registerCleanup` is
 * provided (compiled from `$cleanup`), all modifier disposers are registered
 * on the owning component so pending timers cancel on unmount.
 */
export function pipe<E = Event>(
  event: string,
  handler: EventHandler<E> | undefined,
  modifiers?: readonly ModifierInput<NoInfer<E>>[],
  registerCleanup?: (disposer: () => void) => void,
): EventHandler<E> {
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

  const run = buildChain((handler ?? noop) as EventHandler<E>, modifiers as readonly EventModifier<E>[] | undefined, context);

  if (registerCleanup !== undefined && disposers.length > 0) {
    registerCleanup(() => {
      active = false;
      for (let index = disposers.length - 1; index >= 0; index--) {
        disposers[index]!();
      }
      disposers.length = 0;
    });
  }

  return (incomingEvent: E) => {
    if (!active) return;
    return run(incomingEvent);
  };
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
