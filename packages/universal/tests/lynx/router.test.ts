/**
 * The native page's router (`lynx/pages/router.ts`): its history in memory, and the system's back
 * button going back a page while there is one (`NativeRouter.back`), which the Android app's
 * back button reaches through the page (`page.ts`).
 */
import { afterEach, expect, it } from 'bun:test';
import { installRouteTable, registerRoutedPreparation } from '@auwla/router/internal';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { setLinkOpener } from '../../lynx/pages/open-link';
import { startRouter, type NativeRouter, type PageHistory } from '../../lynx/pages/router';
import { attachPage } from '../../lynx/tree/attached-page';
import { pageDocument } from '../../lynx/window/document';
import { openPage } from '../../lynx/window/location';

let router: NativeRouter | undefined;

afterEach(() => {
  router?.dispose();
  router = undefined;
  setLinkOpener(null);
});

/** The path the router shows, with its query and hash. */
function shown(): string {
  const snapshot = router!.runtime.snapshot();
  return snapshot.pathname + snapshot.search + snapshot.hash;
}

/** Let the router finish a navigation, which it starts at once and ends in a later task. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

it('goes back a page while there is one, and says when there is none', async () => {
  router = startRouter({ startPath: '/', origin: 'http://localhost:3001' });

  // On the first page there is nothing to go back to: the host leaves the app.
  expect(router.back()).toBe(false);
  expect(shown()).toBe('/');

  router.go('/channels/general?tab=pins#top');
  await settle();
  expect(shown()).toBe('/channels/general?tab=pins#top');

  router.go('/channels/random');
  await settle();
  expect(shown()).toBe('/channels/random');

  expect(router.back()).toBe(true);
  await settle();
  expect(shown()).toBe('/channels/general?tab=pins#top');

  expect(router.back()).toBe(true);
  await settle();
  expect(shown()).toBe('/');

  expect(router.back()).toBe(false);
});

it('does not go back past a page that replaced the one before it', async () => {
  router = startRouter({ startPath: '/sign-in', origin: undefined });

  router.go('/', { replace: true });
  await settle();
  expect(shown()).toBe('/');
  expect(router.back()).toBe(false);
});

it('opens at the page it was opened for, with the start behind it', async () => {
  const opened = (openAt: string, history?: PageHistory) => {
    router?.dispose();
    router = startRouter({ startPath: '/', origin: 'https://banter.dev', openAt, ...(history === undefined ? {} : { history }) });
    return shown();
  };
  expect(opened('/alert/7?from=note#map')).toBe('/alert/7?from=note#map');
  expect(router!.back()).toBe(true);
  await settle();
  expect([shown(), router!.back()]).toEqual(['/', false]);

  // The start itself has nothing behind it, and what is no page of the app opens the start.
  for (const path of ['/', '//example.com/a', 'https://example.com', 'javascript:alert(1)']) {
    expect([opened(path), router!.back()]).toEqual(['/', false]);
  }

  // After the pages of an earlier start, without those the person had gone back from.
  const history = { entries: [{ href: '/', state: null }, { href: '/people', state: null }, { href: '/gone', state: null }], index: 1 };
  expect(opened('/alert/7', history)).toBe('/alert/7');
  expect(router!.back()).toBe(true);
  await settle();
  expect(shown()).toBe('/people');
});

it('opens a page from outside once, and not again while it is the one shown', async () => {
  router = startRouter({ startPath: '/', origin: undefined });
  for (const path of ['/alert/7', '/alert/7']) {
    openPage(path);
    await settle();
  }
  expect([shown(), router.back()]).toEqual(['/alert/7', true]);
  await settle();
  expect([shown(), router.back()]).toEqual(['/', false]);

  // A handler of the app's own that goes there too, as browsers without `navigate` need one.
  router.go('/alert/8');
  openPage('/alert/8');
  await settle();
  expect([shown(), router.back()]).toEqual(['/alert/8', true]);
  await settle();
  expect([shown(), router.back()]).toEqual(['/', false]);
});

it('follows a link to the page before this one by going back to it', async () => {
  router = startRouter({ startPath: '/', origin: 'https://banter.dev' });
  router.follow('/r/one');
  await settle();

  router.follow('/');
  await settle();
  expect(shown()).toBe('/');
  // Nothing is left behind it: the phone's back button leaves the app.
  expect(router.back()).toBe(false);

  // Any other link opens its page after this one.
  router.follow('/r/two');
  await settle();
  router.follow('/r/one');
  await settle();
  expect(router.back()).toBe(true);
  await settle();
  expect(shown()).toBe('/r/two');
});

it('opens a link that leads out of the app outside it, and stays where it is', async () => {
  const opened: string[] = [];
  setLinkOpener((url) => opened.push(url));
  router = startRouter({ startPath: '/r/one', origin: 'https://banter.dev' });

  for (const href of ['https://lynxjs.org/api', 'mailto:ama@example.com', 'tel:+233201234567']) {
    router.go(href);
  }
  await settle();
  expect(opened).toEqual(['https://lynxjs.org/api', 'mailto:ama@example.com', 'tel:+233201234567']);
  expect(shown()).toBe('/r/one');

  // The app's own address in full is one of its pages.
  router.go('https://banter.dev/r/two');
  await settle();
  expect(opened).toHaveLength(3);
  expect(shown()).toBe('/r/two');
});

it('marks the page and its links to a page while that one loads', async () => {
  let release!: (value: string) => void;
  registerRoutedPreparation({
    id: 'native-waiting', server: false,
    prepare: () => new Promise<string>((resolve) => { release = resolve; }),
  });
  const root = new Set<string>();
  const attributesOf = (on: Set<string>) => ({
    hasAttribute: (name: string) => on.has(name),
    setAttribute: (name: string) => void on.add(name),
    removeAttribute: (name: string) => void on.delete(name),
  });
  const links = ['https://banter.dev/orders', 'https://banter.dev/'].map((href) => ({ href, on: new Set<string>() }));
  Object.assign(pageDocument, {
    documentElement: attributesOf(root),
    querySelectorAll: () => { throw new Error('This has a long list make all its rows.'); },
  });
  // Other parts of the page hear of it, and ask what they are on.
  stubGlobal('SystemInfo', { platform: 'Linux' });
  attachPage({ madeElements: () => links.map(({ href, on }) => ({ href, ...attributesOf(on) })) } as never);
  try {
    // As a page does (`page.ts`): the app's modules load, with their routes, and then the router starts.
    installRouteTable([
      { id: 'home', pattern: '/' },
      { id: 'orders', pattern: '/orders', metadata: { preparations: ['native-waiting'] } },
    ]);
    router = startRouter({ startPath: '/', origin: 'https://banter.dev' });

    router.follow('/orders');
    await settle();
    expect([...root]).toEqual(['data-navigating']);
    expect(links.map(({ on }) => [...on])).toEqual([['aria-busy'], []]);

    release('orders');
    await settle();
    await settle();
    expect(shown()).toBe('/orders');
    expect([...root]).toEqual([]);
    expect(links.map(({ on }) => [...on])).toEqual([[], []]);
  } finally {
    Reflect.deleteProperty(pageDocument, 'documentElement');
    Reflect.deleteProperty(pageDocument, 'querySelectorAll');
    attachPage(undefined as never);
    unstubAllGlobals();
  }
});

it('leaves the page to its host, though a native page has a window too', async () => {
  const asked: string[] = [];
  const root = { setAttribute() {}, removeAttribute() {}, hasAttribute: () => false };
  Object.assign(pageDocument, { documentElement: root, querySelectorAll: () => [] });
  const watched = (name: string) => new Proxy({}, {
    get: (_target, member) => { asked.push(`${name}.${String(member)}`); return undefined; },
  });
  stubGlobal('window', watched('window'));
  stubGlobal('document', watched('document'));
  try {
    router = startRouter({ startPath: '/', origin: 'https://banter.dev' });
    router.go('/r/one');
    await settle();
    expect(shown()).toBe('/r/one');
    // No scrolling, no history of a browser, and no box that a screen reader hears.
    expect(asked).toEqual([]);
  } finally {
    // It takes its marks off `<html>`, which is gone after this.
    router?.dispose();
    router = undefined;
    Reflect.deleteProperty(pageDocument, 'documentElement');
    Reflect.deleteProperty(pageDocument, 'querySelectorAll');
    unstubAllGlobals();
  }
});

it('says which pages the person went through, and starts again on them', async () => {
  router = startRouter({ startPath: '/', origin: 'http://localhost:3001' });
  const said: PageHistory[] = [];
  router.onHistory((history) => said.push(history));
  expect(said).toEqual([{ entries: [{ href: '/', state: null }], index: 0 }]);

  router.go('/channels/general?tab=pins#top');
  await settle();
  router.go('/channels/random');
  await settle();
  router.back();
  await settle();
  const last = said.at(-1)!;
  expect(last.entries.map(({ href }) => href)).toEqual(['/', '/channels/general?tab=pins#top', '/channels/random']);
  expect(last.index).toBe(1);
  router.dispose();

  // The server's address is another one by now.
  router = startRouter({ startPath: '/', origin: 'http://localhost:4000', history: JSON.parse(JSON.stringify(last)) as PageHistory });
  expect(shown()).toBe('/channels/general?tab=pins#top');
  expect(router.back()).toBe(true);
  await settle();
  expect(shown()).toBe('/');
  expect(router.back()).toBe(false);
});
