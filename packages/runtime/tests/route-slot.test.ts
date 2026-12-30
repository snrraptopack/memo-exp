/**
 * `routeSlot` (`src/render-value.ts`): a route region showing a component with no props that
 * change, run as the compiler's general value site ran it (`compiler/src/core/emit/sites.ts`).
 */
import { afterAll, afterEach, beforeAll, expect, it } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { trackRead } from '../src/computation';
import { routeSlot, type RenderOwner } from '../src/render-value';
import { routeSlots } from '../src/render-helpers';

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

it('shows a run of regions side by side, each in its place, in order', () => {
  // `routeSlots`: the compiler's one call for route regions side by side
  // (`compiler/src/core/emit/route-runs.ts`). The first region's value expands into two nodes,
  // which must not shift where the others are.
  let version = 0;
  let shown: unknown[] = [['a1', 'a2'], 'b', null];
  const log: string[] = [];
  const root = document.createElement('div');
  root.append(document.createTextNode(''), document.createTextNode(''), document.createTextNode(''), document.createElement('hr'));
  document.body.append(root);
  const rows = ['first', 'second', 'third'];
  const run = routeSlots(root.firstChild as Text, owner, true, rows, (row, index) => {
    log.push(`read ${row} ${index}`);
    trackRead(() => version, 0);
    return shown[index];
  }, (row, index) => log.push(`release ${row} ${index}`));
  expect(root.textContent).toBe('a1a2b');
  expect(root.lastChild?.nodeName).toBe('HR');
  expect(log.splice(0)).toEqual(['read first 0', 'read second 1', 'read third 2']);

  shown = [null, 'b', ['c1', 'c2']];
  version++;
  run.update();
  expect(root.textContent).toBe('bc1c2');
  expect(root.lastChild?.nodeName).toBe('HR');
  expect(log.splice(0)).toEqual(['read first 0', 'read second 1', 'read third 2']);

  run.dispose();
  expect(log).toEqual(['release first 0', 'release second 1', 'release third 2']);
});
