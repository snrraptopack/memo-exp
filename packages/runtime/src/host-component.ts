/**
 * Dynamic / opaque component values (`<Tag {...props} />` where `Tag` is not statically
 * known to be a compiled component: either a string host tag or an ordinary callable).
 *
 * Kept separate from `components.ts` so apps using only statically known compiled
 * components tree-shake `dom-props.ts`, `refs.ts`, `leave.ts`, and `setSelectValue`.
 */
import { getEntity, registerEntity, unregisterSubtree, type Entity } from './kernel';
import { cleanup, ownCleanup } from './cleanup';
import { mountRef, refreshRef, type RefValue } from './refs';
import { patchDomProps } from './dom-props';
import { cloneTemplate, createTemplateCache } from './markup';
import { rendersViews } from './view';
import { serverViews } from './view-bridge';
import { createContentHolder } from './content-holder';
import { createComputation } from './computation';
import { setSelectValue } from './setters';
import { createWriteBatch } from './write-batch';
import { createBuildScope } from './build-scope';
import {
  createRenderValue,
  createValueSlot,
  type RenderEntry,
  type RenderOwner,
  type RenderProgram,
  type ValueSlot,
} from './render-value';
import {
  asProps,
  bindEventPipes,
  childId,
  componentProgram,
  disposeEventPipes,
  getComponentHooks,
  valueComponents,
  withoutControls,
  type Component,
  type EventPipeHandle,
} from './components';

const hostPrograms = new Map<string, RenderProgram>();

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
  // `innerHTML` replaces the anchor too, so an element that has it is made without one. A server's element
  // is then not expected to be empty.
  const htmlTemplate = createTemplateCache([[tag, 0]]);
  program = {
    host: tag,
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
        const ownsHtml = asProps(values[0]).innerHTML != null;
        element = cloneTemplate(ownsHtml ? htmlTemplate : template, namespace) as Element;
        anchor = ownsHtml ? element.ownerDocument.createTextNode('') : element.firstChild as Text;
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
        const hooks = getComponentHooks();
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
