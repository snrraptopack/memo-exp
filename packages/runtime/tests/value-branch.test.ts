/**
 * `valueBranch` (`src/render-value.ts`): a conditional's branch that shows a value, the `null` of
 * an `if` without `else` or the text of `cond ? <b /> : text`, as the compiler's copy of it did.
 */
import { afterAll, afterEach, beforeAll, expect, it } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { createCondRegion } from '../src/cond';
import { valueBranch } from '../src/render-value';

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


it('shows the selected value, follows it, and leaves when another branch is picked', () => {
  const root = document.createElement('div');
  document.body.append(root);
  let selected: { index: number; value: unknown } = { index: 1, value: 'first' };
  const markup = () => {
    const bold = document.createElement('b');
    bold.textContent = 'markup';
    return { nodes: [bold], update() {} };
  };
  const region = createCondRegion(root, 'branch:region', () => selected.index, [markup, valueBranch(document, 'branch', null, undefined, undefined, () => selected.value)]);

  expect(root.textContent).toBe('first');
  selected = { index: 1, value: 'second' };
  region.update();
  expect(root.textContent).toBe('second');
  // `null` shows nothing, as an `if` without `else` does.
  selected = { index: 1, value: null };
  region.update();
  expect(root.textContent).toBe('');

  selected = { index: 0, value: undefined };
  region.update();
  expect(root.innerHTML).toContain('<b>markup</b>');
  // Built again, it makes a new slot showing the value now.
  selected = { index: 1, value: 'again' };
  region.update();
  expect(root.textContent).toBe('again');
  expect(root.querySelector('b')).toBeNull();
  region.dispose();
});
