import { getActiveApplicationRuntime, getExtensionStore } from '@auwla/runtime';
import type { NavigationType, RouteMatch } from './types';

export interface ScrollContext {
  readonly type: NavigationType;
  readonly url: URL;
  readonly transition: boolean;
}

export type ScrollDecision = 'default' | 'top' | 'preserve' | {
  readonly position?: 'default' | 'top';
  readonly behavior?: 'instant' | 'smooth';
  readonly timing?: 'before-transition' | 'after-transition';
  /** Milliseconds to wait from readiness or the end of the view transition. */
  readonly delay?: number;
};

export type ScrollPolicy = ScrollDecision | ((context: ScrollContext) => ScrollDecision);

export interface ScrollRange {
  readonly start: Node;
  readonly end: Node;
}

interface Scope extends ScrollRange {
  policy: ScrollPolicy;
}

interface RouteRegion extends ScrollRange {
  readonly id: string;
}

const key = 'aw:scroll-scopes';

export function scrollScopes() {
  return getExtensionStore(key, () => ({ scopes: new Set<Scope>(), routes: new Set<RouteRegion>() }));
}

function encloses(outer: ScrollRange, inner: ScrollRange): boolean {
  const following = 4; // Node.DOCUMENT_POSITION_FOLLOWING
  return (outer.start.compareDocumentPosition(inner.start) & following) !== 0 &&
    (inner.end.compareDocumentPosition(outer.end) & following) !== 0;
}

/** The deepest scope enclosing the active route or wrapping content inside it. */
export function readScrollPolicy(matches: readonly RouteMatch[]): ScrollPolicy | undefined {
  const registered = getActiveApplicationRuntime().state.extensions.get(key) as ReturnType<typeof scrollScopes> | undefined;
  if (!registered || registered.scopes.size === 0) {
    return undefined;
  }

  for (let index = matches.length - 1; index >= 0; index--) {
    const match = matches[index]!;
    for (const route of registered.routes) {
      if (route.id !== match.id || !route.start.isConnected) {
        continue;
      }

      let selected: Scope | undefined;
      for (const scope of registered.scopes) {
        if (scope.start.isConnected && scope.start.ownerDocument === route.start.ownerDocument &&
          (encloses(scope, route) || encloses(route, scope)) &&
          (selected === undefined || encloses(selected, scope))) {
          selected = scope;
        }
      }
      return selected?.policy;
    }
  }

  return undefined;
}
