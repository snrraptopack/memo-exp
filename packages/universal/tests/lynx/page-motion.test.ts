/**
 * Native route transitions (`lynx/pages/page-motion.ts`): forward/back slides, responsive master-detail
 * panes toggling `display: none`, and suspended skeleton→content cross-fades.
 */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createApplicationRuntime } from '@auwla/runtime/client';
import { createMemoryRouteHistory } from '@auwla/router';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { toLynxCss, cssContext } from '../../src/css/lynx-css';

interface FakeElement {
  readonly id: number;
  readonly tag: string;
  readonly children: FakeElement[];
  readonly attributes: Map<string, unknown>;
  classes: string;
}

interface AnimateCall {
  readonly element: FakeElement;
  readonly operation: number;
  readonly name: string;
  readonly keyframes?: Record<string, Record<string, string | number>>;
  readonly options?: Record<string, unknown>;
}

let nextId = 1;
let animations: AnimateCall[] = [];
let viewportWidth = 390;

function fakeElement(tag: string): FakeElement {
  return { id: nextId++, tag, children: [], attributes: new Map(), classes: '' };
}

function stubHost(): void {
  stubGlobal('SystemInfo', { platform: 'Android' });
  stubGlobal('innerHeight', 800);
  stubGlobal('requestAnimationFrame', (cb: (time: number) => void) => {
    cb(0);
    return 1;
  });
  stubGlobal('matchMedia', (query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    return { matches: min !== null ? viewportWidth >= Number(min[1]) : false };
  });
  stubGlobal('__CreateView', () => fakeElement('view'));
  stubGlobal('__CreateText', () => fakeElement('text'));
  stubGlobal('__CreateRawText', (text: string) => {
    const el = fakeElement('raw-text');
    el.attributes.set('text', text);
    return el;
  });
  stubGlobal('__CreateElement', (tag: string) => fakeElement(tag));
  stubGlobal('__CreateScrollView', () => fakeElement('scroll-view'));
  stubGlobal('__CreateImage', () => fakeElement('image'));
  stubGlobal('__SetInlineStyles', (el: FakeElement, text: string) => {
    el.attributes.set('inline-styles', text);
  });
  stubGlobal('__AddInlineStyle', () => {});
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => {
    parent.children.push(child);
  });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    const at = parent.children.indexOf(before);
    parent.children.splice(at === -1 ? parent.children.length : at, 0, child);
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => {
    const at = parent.children.indexOf(child);
    if (at !== -1) parent.children.splice(at, 1);
  });
  stubGlobal('__GetParent', () => undefined);
  stubGlobal('__SetAttribute', (el: FakeElement, name: string, value: unknown) => {
    el.attributes.set(name, value);
  });
  stubGlobal('__SetID', () => {});
  stubGlobal('__SetClasses', (el: FakeElement, classes: string) => {
    el.classes = classes;
  });
  stubGlobal('__GetElementUniqueID', (el: FakeElement) => el.id);
  stubGlobal('__AddEventListener', () => {});
  stubGlobal('__RemoveEventListener', () => {});
  stubGlobal('__InvokeUIMethod', () => {});
  stubGlobal('__ElementAnimate', (element: FakeElement, args: unknown[]) => {
    animations.push({
      element,
      operation: args[0] as number,
      name: args[1] as string,
      keyframes: args[2] as Record<string, Record<string, string | number>> | undefined,
      options: args[3] as Record<string, unknown> | undefined,
    });
  });
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({
  flushElementTree: () => {},
  isDestroyed: () => false,
  onMessage: () => () => {},
  sendMessage: () => {},
}));

const { NativeNode, attachNativePage, nativeRuntimeDocument } = await import('../../lynx/tree/native-tree');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');
const { startPageMotion } = await import('../../lynx/pages/page-motion');
const { Destination, setPageDestination } = await import('../../lynx/tree/destination');
const { flushPage } = await import('../../lynx/tree/flush');
const { surroundingsOf, windowStylesChanged } = await import('../../lynx/styles/surroundings');
const { installRouteTransition, readRouteTransition, runWithApplicationRuntime } = await import('@auwla/runtime/client');

function transition(
  app: ReturnType<typeof createApplicationRuntime> | undefined,
  fromHref: string,
  toHref: string,
  publish: () => void,
): Promise<void> {
  // The router asks outside the app once it has waited for something.
  const hook = app === undefined ? readRouteTransition() : runWithApplicationRuntime(app, () => readRouteTransition());
  expect(hook).toBeDefined();
  const loc = (href: string) => ({ pathname: href, search: '', hash: '', href, state: null });
  return hook!(loc(fromHref), loc(toHref), publish, () => true, () => {})!;
}

const MASTER_DETAIL_CSS = `
  .list { display: flex; }
  .has-chat .list { display: none; }
  .pane { display: none; }
  .has-chat .pane { display: block; }
  @media (min-width: 760px) {
    .has-chat .list { display: flex; }
    .pane { display: block; }
  }
`;

function startAnimations(): AnimateCall[] {
  return animations.filter((call) => call.operation === 0);
}

describe('page-motion', () => {
  beforeEach(() => {
    nextId = 1;
    animations = [];
    viewportWidth = 390;
    stubHost();
    const ctx = cssContext([MASTER_DETAIL_CSS]);
    toLynxCss(MASTER_DETAIL_CSS, ctx);
    setStyleNotes(ctx.notes);
  });

  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The page's scroller goes with the stubs, and nobody waits for it any longer.
    setPageDestination(new Destination(() => 0));
    setStyleNotes(undefined);
    unstubAllGlobals();
  });

  it('slides the revealed pane on phone master-detail forward and back navigation', async () => {
    const app = createApplicationRuntime('page-motion', { document: nativeRuntimeDocument });
    const pageEl = fakeElement('page');
    attachNativePage(app, pageEl.id);
    const page = NativeNode.page(pageEl as never);

    const layout = NativeNode.element('div', pageEl.id);
    layout.className = 'chats';
    const listPane = NativeNode.element('aside', pageEl.id);
    listPane.className = 'list';
    const detailPane = NativeNode.element('section', pageEl.id);
    detailPane.className = 'pane';
    const empty = NativeNode.element('div', pageEl.id);
    detailPane.appendChild(empty);
    layout.appendChild(listPane);
    layout.appendChild(detailPane);
    page.appendChild(layout);

    const history = createMemoryRouteHistory();
    const stop = startPageMotion(app, history, { moves: true });

    try {
      // Forward: / -> /chat/1 reveals detailPane and hides listPane.
      history.push('/chat/1');
      const chat = NativeNode.element('div', pageEl.id);
      await transition(app, '/', '/chat/1', () => {
        layout.className = 'chats has-chat';
        detailPane.removeChild(empty);
        detailPane.appendChild(chat);
      });

      const forward = startAnimations();
      expect(forward).toHaveLength(1);
      expect(forward[0]!.element).toBe(detailPane.outerElement as unknown as FakeElement);
      expect(forward[0]!.keyframes?.['0%']?.transform).toBe('translateX(4.2%) translateY(4.5%) translateY(-36px) scale(1.09)');
      expect(forward[0]!.keyframes?.['0%']?.opacity).toBe(0.86);

      // Back: /chat/1 -> / hides detailPane (with EmptyPane inside) and reveals listPane.
      animations = [];
      history.go(-1);
      const emptyAgain = NativeNode.element('div', pageEl.id);
      await transition(app, '/chat/1', '/', () => {
        layout.className = 'chats';
        detailPane.removeChild(chat);
        detailPane.appendChild(emptyAgain);
      });

      const back = startAnimations();
      expect(back).toHaveLength(1);
      expect(back[0]!.element).toBe(listPane.outerElement as unknown as FakeElement);
      expect(back[0]!.keyframes?.['0%']?.transform).toBe('translateX(-3.2%) translateY(3.5%) translateY(-28px) scale(1.07)');
      expect(back[0]!.keyframes?.['0%']?.opacity).toBe(0.88);
    } finally {
      stop();
    }
  });

  it('animates the detail view directly on desktop where both panes stay visible', async () => {
    viewportWidth = 900;
    const app = createApplicationRuntime('page-motion', { document: nativeRuntimeDocument });
    const pageEl = fakeElement('page');
    attachNativePage(app, pageEl.id);
    const page = NativeNode.page(pageEl as never);

    const layout = NativeNode.element('div', pageEl.id);
    layout.className = 'chats';
    const listPane = NativeNode.element('aside', pageEl.id);
    listPane.className = 'list';
    const detailPane = NativeNode.element('section', pageEl.id);
    detailPane.className = 'pane';
    const empty = NativeNode.element('div', pageEl.id);
    detailPane.appendChild(empty);
    layout.appendChild(listPane);
    layout.appendChild(detailPane);
    page.appendChild(layout);

    const history = createMemoryRouteHistory();
    const stop = startPageMotion(app, history, { moves: true });

    try {
      history.push('/chat/1');
      const chat = NativeNode.element('div', pageEl.id);
      await transition(app, '/', '/chat/1', () => {
        layout.className = 'chats has-chat';
        detailPane.removeChild(empty);
        detailPane.appendChild(chat);
      });

      const forward = startAnimations();
      expect(forward).toHaveLength(1);
      expect(forward[0]!.element).toBe(chat.outerElement as unknown as FakeElement);
    } finally {
      stop();
    }
  });

  it('cross-fades suspended content that replaces a loading view after the slide settles', async () => {
    const app = createApplicationRuntime('page-motion', { document: nativeRuntimeDocument });
    const pageEl = fakeElement('page');
    attachNativePage(app, pageEl.id);
    const page = NativeNode.page(pageEl as never);

    const host = NativeNode.element('main', pageEl.id);
    const home = NativeNode.element('div', pageEl.id);
    host.appendChild(home);
    page.appendChild(host);

    const history = createMemoryRouteHistory();
    const stop = startPageMotion(app, history, { moves: true });

    try {
      history.push('/chat/2');
      const skeleton = NativeNode.element('div', pageEl.id);
      await transition(app, '/', '/chat/2', () => {
        host.removeChild(home);
        host.appendChild(skeleton);
      });

      expect(startAnimations()).toHaveLength(1);

      // Unrelated sibling added while skeleton is still mounted must not trigger a fade.
      const toast = NativeNode.element('div', pageEl.id);
      host.appendChild(toast);
      expect(startAnimations()).toHaveLength(1);
      host.removeChild(toast);

      // Wait past DURATION + LAST_FRAMES (360ms) so the initial slide finishes.
      await new Promise((resolve) => setTimeout(resolve, 400));

      // Suspended content replaces the skeleton inside `host`.
      const content = NativeNode.element('div', pageEl.id);
      host.removeChild(skeleton);
      host.appendChild(content);
      flushPage();

      const allStarts = startAnimations();
      expect(allStarts).toHaveLength(2);
      expect(allStarts[1]!.element).toBe(content.outerElement as unknown as FakeElement);
      expect(allStarts[1]!.keyframes).toEqual({ '0%': { opacity: 0.75 }, '100%': { opacity: 1 } });
    } finally {
      stop();
    }
  });

  it('tells what is around a page that its styles depend on, and nothing else', () => {
    const css = '.dark .card { color: red; } .brand { --accent: teal; } .menu { color: blue; }';
    const ctx = cssContext([css]);
    toLynxCss(css, ctx);
    setStyleNotes(ctx.notes);
    const pageEl = fakeElement('page');
    const app = NativeNode.element('div', pageEl.id);
    app.className = 'app';
    const main = NativeNode.element('main', pageEl.id);
    app.appendChild(main);
    const nothingAbove = () => null;

    const before = surroundingsOf(main, nothingAbove);
    app.className = 'app menu';
    expect(surroundingsOf(main, nothingAbove)).toBe(before);

    app.className = 'app dark';
    const dark = surroundingsOf(main, nothingAbove);
    expect(dark).not.toBe(before);
    app.className = 'app brand';
    expect(surroundingsOf(main, nothingAbove)).not.toBe(dark);
    app.className = 'app';
    expect(surroundingsOf(main, nothingAbove)).toBe(before);

    app.setAttribute('style', 'color: red');
    expect(surroundingsOf(main, nothingAbove)).toBe(before);
    app.setAttribute('style', '--accent: red');
    expect(surroundingsOf(main, nothingAbove)).not.toBe(before);
    app.setAttribute('style', '');

    windowStylesChanged();
    expect(surroundingsOf(main, nothingAbove)).not.toBe(before);
  });

  it("leaves the motion to the app's own <Transition>, and moves nothing where that has none for two pages", async () => {
    const app = createApplicationRuntime('page-motion', { document: nativeRuntimeDocument });
    const pageEl = fakeElement('page');
    attachNativePage(app, pageEl.id);
    const page = NativeNode.page(pageEl as unknown as Parameters<typeof NativeNode.page>[0]);
    let shown = NativeNode.element('main', pageEl.id);
    page.appendChild(shown);
    const history = createMemoryRouteHistory();
    const stop = startPageMotion(app, history, { moves: true });
    const next = () => {
      const old = shown;
      shown = NativeNode.element('main', pageEl.id);
      page.replaceChild(shown, old);
    };

    try {
      const directions: unknown[] = [];
      const remove = runWithApplicationRuntime(app, () => installRouteTransition((_from, to, publish, _isCurrent, _capture, direction) => {
        if (to.pathname !== '/moves') {
          return undefined;
        }
        const published = publish();
        directions.push(direction?.());
        return Promise.resolve(published);
      }));
      history.push('/moves');
      await transition(app, '/', '/moves', next);
      history.push('/still');
      await transition(app, '/moves', '/still', next);
      expect([directions, startAnimations()]).toEqual([['forward'], []]);

      history.push('/moves');
      await transition(undefined, '/still', '/moves', next);
      history.push('/still');
      await transition(undefined, '/moves', '/still', next);
      expect([directions.length, startAnimations()]).toEqual([2, []]);

      // The app's own has gone with the page it was in.
      remove();
      history.push('/last');
      await transition(app, '/still', '/last', next);
      expect(startAnimations()).toHaveLength(1);
    } finally {
      stop();
    }
  });

  it('ignores removed text siblings when matching a page swap', async () => {
    const app = createApplicationRuntime('page-motion', { document: nativeRuntimeDocument });
    const pageEl = fakeElement('page');
    attachNativePage(app, pageEl.id);
    const page = NativeNode.page(pageEl as never);

    const host = NativeNode.element('div', pageEl.id);
    const spacerText = nativeRuntimeDocument.createTextNode(' ') as unknown as InstanceType<typeof NativeNode>;
    const home = NativeNode.element('div', pageEl.id);
    host.appendChild(spacerText);
    host.appendChild(home);
    page.appendChild(host);
    spacerText.showText();

    const history = createMemoryRouteHistory();
    const stop = startPageMotion(app, history, { moves: true });

    try {
      history.push('/store/kanso');
      const store = NativeNode.element('div', pageEl.id);
      await transition(app, '/', '/store/kanso', () => {
        host.removeChild(spacerText);
        host.removeChild(home);
        host.appendChild(store);
      });

      const forward = startAnimations();
      expect(forward).toHaveLength(1);
      expect(forward[0]!.element).toBe(store.outerElement as unknown as FakeElement);
      expect(forward[0]!.keyframes?.['0%']?.transform).toContain('translateX(4.2%)');

      animations = [];
      history.go(-1);
      await transition(app, '/store/kanso', '/', () => {
        host.removeChild(store);
        host.appendChild(home);
      });

      const back = startAnimations();
      expect(back).toHaveLength(1);
      expect(back[0]!.element).toBe(home.outerElement as unknown as FakeElement);
      expect(back[0]!.keyframes?.['0%']?.transform).toContain('translateX(-3.2%)');
    } finally {
      stop();
    }
  });
});
