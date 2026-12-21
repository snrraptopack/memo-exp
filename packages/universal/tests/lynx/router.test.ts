/**
 * The native page's router (`lynx/router.ts`): its history in memory, and the system's back
 * button going back a page while there is one (`NativeRouter.back`), which the Android app's
 * back button reaches through the page (`page.ts`).
 */
import { afterEach, expect, it } from 'bun:test';
import { startRouter, type NativeRouter } from '../../lynx/router';

let router: NativeRouter | undefined;

afterEach(() => {
  router?.dispose();
  router = undefined;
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
