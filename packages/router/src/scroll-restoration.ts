import { createContentHolder, createIndexedValueSlot, createRenderValue, getActiveEnvironment } from '@auwla/runtime';
import { enableScrollRestoration } from './plugins';
import { scrollScopes, type ScrollPolicy } from './scroll-policy';

const range: Parameters<typeof createRenderValue>[0] = {
  // A page a server writes as text: the browser's opening comment takes a number, as below.
  text(view) {
    view.none();
    view.textRoot(true);
    return (values) => view.root(0, values[1], false, 0);
  },
  mount(values, owner) {
    const environment = getActiveEnvironment();
    if (environment.mode.startsWith('server-')) {
      // The holder accounts for the fragment and end text. Count the browser's
      // opening comment too, so children get the same numbers during adoption.
      environment.creations?.next();
      const [content, nodes] = createContentHolder(owner);
      content.write(values[1]);
      return {
        nodes: nodes(),
        update(next) {
          content.write(next[1]);
        },
        dispose() {
          content.dispose();
        },
      };
    }

    const document = environment.document;
    const fragment = document.createDocumentFragment();
    const start = document.createComment('aw:scroll');
    const end = document.createTextNode('');
    fragment.appendChild(start);
    fragment.appendChild(end);
    const slot = createIndexedValueSlot(end, owner);
    slot.write(values[1]);

    const registered = scrollScopes();
    const scope = { start, end, policy: values[0] as ScrollPolicy };
    const route = { start, end, id: values[0] as string };
    const isRoute = values[2] === true;
    if (isRoute) {
      registered.routes.add(route);
    } else {
      registered.scopes.add(scope);
    }

    return {
      nodes: Array.from(fragment.childNodes),
      update(next: readonly unknown[]) {
        scope.policy = next[0] as ScrollPolicy;
        slot.write(next[1]);
      },
      dispose() {
        if (isRoute) {
          registered.routes.delete(route);
        } else {
          registered.scopes.delete(scope);
        }
        slot.dispose();
      },
    };
  },
};

/** Set the scroll policy for the routes rendered inside this component. */
export function ScrollRestoration({ policy = 'default', children }: { policy?: ScrollPolicy; children?: unknown }): Node {
  if (!getActiveEnvironment().mode.startsWith('server-')) enableScrollRestoration();
  return createRenderValue(range, [policy, children, false]) as Node;
}

/** Compiler marker for a mounted destination, without a layout element. */
export function scrollRoute(id: string, children: unknown): object {
  return createRenderValue(range, [id, children, true], id);
}
