/**
 * `routeSlot` (`src/render-value.ts`): a route region showing a component with no props that
 * change, run as the compiler's general value site ran it (`compiler/src/core/emit/sites.ts`).
 */
import { afterAll, afterEach, beforeAll, expect, it } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { trackRead } from '../src/computation';
import { routeSlot, type RenderOwner } from '../src/render-value';

let registered = false;
beforeAll(() => {
  if (GlobalRegistrator.isRegistered) return;
  GlobalRegistrator.register({ url: 'http://localhost:3000' });
  registered = true;
});
afterAll(async () => {
  if (registered) await GlobalRegistrator.unregister();
});
afterEach(() => {
  document.body.replaceChildren();
});

const owner: RenderOwner = { id: 'route', entity: undefined, batch: { mark() {} } as unknown as RenderOwner['batch'] };

function mounted(eager: boolean, read: () => unknown) {
  const root = document.createElement('div');
  const text = document.createTextNode('');
  root.append(text);
  document.body.append(root);
  return { root, slot: routeSlot(text, owner, eager, read) };
}

it('reads again only when what it collected changed, and writes only a different value', () => {
  // `version` stands for the router's match, which `routeRegion` reads.
  let version = 0;
  let shown: unknown = 'home';
  let reads = 0;
  const { root, slot } = mounted(false, () => {
    reads++;
    trackRead(() => version, 0);
    return shown;
  });
  expect(root.textContent).toBe('home');
  expect(reads).toBe(1);

  // Nothing it read changed: no read, whatever else did.
  shown = 'about';
  slot.update();
  expect(reads).toBe(1);
  expect(root.textContent).toBe('home');

  version++;
  slot.update();
  expect(reads).toBe(2);
  expect(root.textContent).toBe('about');

  // Unmatched, `routeRegion` gives null, which shows nothing.
  shown = null;
  version++;
  slot.update();
  expect(root.textContent).toBe('');
  slot.dispose();
});

it("makes a source view's slot from the first write", () => {
  const { root, slot } = mounted(true, () => 'pending');
  expect(root.textContent).toBe('pending');
  slot.dispose();
});
