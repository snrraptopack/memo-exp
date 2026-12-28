/** Optional, document-scoped view transitions around Auwla DOM writes. */
import { commit, getActiveApplicationRuntime, getActiveEnvironment, getExtensionStore, runInApplicationRuntime } from './kernel';
import { cloneTemplate, createTemplateCache } from './markup';
import { createRenderValue, createValueSlot, type RenderProgram, type ValueSlot } from './render-value';
import { installRouteTransition, type TransitionLocation } from './route-transition';
import { setAttributeValue } from './setters';
import { rendersViews } from './view';
import { serverViews } from './view-bridge';

export type { TransitionLocation } from './route-transition';

export interface TransitionProps {
  readonly name: string;
  /** Return the value to compare on each side, or undefined outside this region. */
  readonly change?: (location: TransitionLocation) => unknown;
  readonly id?: string;
  readonly class?: string;
  readonly children?: unknown;
}

interface Region {
  readonly element: HTMLElement;
  props: TransitionProps;
}

interface TransitionRegions {
  readonly items: Set<Region>;
  disconnectRoute?: () => void;
}

const template = createTemplateCache([['div', 0, '']]);
const active = new WeakMap<Document, ViewTransition>();
const nameProperty = 'view-transition-name';
const applied = new WeakMap<HTMLElement, { value: string; priority: string; owner: object }>();

function regions() {
  return getExtensionStore<TransitionRegions>('aw:transitions', () => ({ items: new Set() }));
}

const program: RenderProgram = {
  host: 'div',
  attributes: (values) => {
    const { class: classes, id, children } = values[0] as TransitionProps;
    return { class: classes, id, children };
  },
  mount(values, owner) {
    // A server writes a view, numbered as the browser's clone, as a server program does (`view.ts`).
    // Its children go before the `<div>`'s text; a server's view holds them as a region (`viewElement`).
    let element: HTMLElement;
    let node: Node;
    let child: ValueSlot;
    if (rendersViews()) {
      const held = serverViews().element('div', 'html', owner);
      element = held.element as HTMLElement;
      node = held.node;
      child = held.content;
    } else {
      element = cloneTemplate(template) as HTMLElement;
      node = element;
      child = createValueSlot(element.firstChild as Text, owner);
    }
    const region = { element, props: values[0] as TransitionProps };
    const mounted = getActiveEnvironment().mode.startsWith('server-') ? undefined : regions();

    function update(next: readonly unknown[]) {
      region.props = next[0] as TransitionProps;
      setAttributeValue(element, 'class', region.props.class);
      setAttributeValue(element, 'id', region.props.id);
      child.write(region.props.children);
    }

    update(values);
    if (mounted) {
      // Only take over route transitions where View Transitions exist; on native hosts (Lynx),
      // leaving the host's own route transition intact keeps native page motion and kept pages working.
      if (typeof (getActiveEnvironment().document as Document | undefined)?.startViewTransition === 'function') {
        mounted.disconnectRoute ??= installRouteTransition(transitionRoute);
      }
      mounted.items.add(region);
    }
    return {
      nodes: [node],
      update,
      dispose() {
        if (mounted?.items.delete(region) && mounted.items.size === 0) {
          mounted.disconnectRoute?.();
          delete mounted.disconnectRoute;
        }
        child.dispose();
      },
    };
  },
};

/** A DOM region the app can animate through its named view-transition CSS. */
export function Transition(props: TransitionProps): Node {
  return createRenderValue(program, [props]) as Node;
}

function applyName(region: Region, owner: object, touched: Set<HTMLElement>): void {
  const { element, props } = region;
  const style = element.style;
  const original = applied.get(element) ?? {
    value: style.getPropertyValue(nameProperty),
    priority: style.getPropertyPriority(nameProperty),
    owner,
  };
  original.owner = owner;
  applied.set(element, original);
  touched.add(element);
  style.setProperty(nameProperty, props.name);
}

/** Prepare before the browser captures the old view, then write inside its callback. */
function start(
  update: () => void,
  select: () => readonly Region[],
  beforeCapture?: (motion: ViewTransition) => void,
): Promise<void> | undefined {
  const runtime = getActiveApplicationRuntime();
  const environment = getActiveEnvironment();
  if (environment.mode.startsWith('server-')) {
    return undefined;
  }

  const document = environment.document as Document;
  if (typeof document.startViewTransition !== 'function' || document.hidden ||
    document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return undefined;
  }

  active.get(document)?.skipTransition();
  const owner = {};
  const touched = new Set<HTMLElement>();

  function capture() {
    for (const region of select()) {
      applyName(region, owner, touched);
    }
  }

  function restore() {
    for (const element of touched) {
      const original = applied.get(element);
      if (original?.owner === owner) {
        applied.delete(element);
        element.style.setProperty(nameProperty, original.value, original.priority);
      }
    }
    touched.clear();
  }

  capture();
  const transition = document.startViewTransition(() => runInApplicationRuntime(runtime, () => {
    update();
    commit();
    if (active.get(document) === transition) {
      beforeCapture?.(transition);
      capture();
    }
  }));
  active.set(document, transition);
  void transition.ready.then(restore, restore);
  const finish = () => {
    if (active.get(document) === transition) {
      active.delete(document);
    }
  };
  void transition.finished.then(finish, finish);
  return transition.updateCallbackDone;
}

/** Run an explicit local update, such as a tab or a conditional changing. */
export function createTransition(options: { names?: readonly string[] } = {}): { run(update: () => void): Promise<void> } {
  const runtime = getActiveApplicationRuntime();
  const names = options.names === undefined ? undefined : new Set(options.names);
  return {
    async run(update) {
      return runInApplicationRuntime(runtime, () => {
        const transition = start(update, () => [...regions().items].filter(region =>
          region.element.isConnected && (names === undefined || names.has(region.props.name))));
        if (transition !== undefined) {
          return transition;
        }

        update();
        commit();
      });
    },
  };
}

/** The nearest connected boundary that represents both route locations wins. */
function transitionRoute<T>(
  from: TransitionLocation,
  to: TransitionLocation,
  publish: () => T,
  isCurrent: () => boolean,
  beforeCapture: (motion: ViewTransition) => void,
): Promise<T> | undefined {
  const mounted = regions().items;

  function select(): Region[] {
    let chosen: Region | undefined;
    for (const region of mounted) {
      const { change } = region.props;
      if (!change || !region.element.isConnected) {
        continue;
      }

      const previous = change(from);
      const next = change(to);
      if (previous === undefined || next === undefined || Object.is(previous, next)) {
        continue;
      }

      if (chosen === undefined || chosen.element.contains(region.element)) {
        chosen = region;
      }
    }

    return chosen === undefined ? [] : [chosen];
  }

  if (select().length === 0) {
    return undefined;
  }

  let committed: { value: T } | undefined;
  const transition = start(() => {
    if (isCurrent()) {
      committed = { value: publish() };
    }
  }, select, motion => {
    if (committed !== undefined && isCurrent()) {
      beforeCapture(motion);
    }
  });

  return transition?.then(() => {
    if (committed === undefined) {
      throw new DOMException('Route navigation was superseded', 'AbortError');
    }
    return committed.value;
  });
}
