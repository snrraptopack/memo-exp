/**
 * `setListener` replaces a site's handler in place (`wiki/compiler/handlers.md`): a parent passing
 * a new arrow on every update must not remove and add the native listener each time.
 */
import { expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { setFixedListener, setListener } from '../src/setters';

const document = new Window().document as unknown as Document;

/** A button whose `addEventListener` and `removeEventListener` calls are counted. */
function countedButton() {
  const button = document.createElement('button');
  const calls = { added: 0, removed: 0 };
  const add = button.addEventListener.bind(button);
  const remove = button.removeEventListener.bind(button);
  button.addEventListener = ((...args: Parameters<typeof add>) => { calls.added++; add(...args); }) as typeof add;
  button.removeEventListener = ((...args: Parameters<typeof remove>) => { calls.removed++; remove(...args); }) as typeof remove;
  return { button, calls };
}

it('runs a fixed listener in native order with the element as receiver, including after detach', () => {
  const { button, calls } = countedButton();
  const seen: string[] = [];
  document.body.append(button);
  setFixedListener(button, 'click', false, null);
  setFixedListener(button, 'click', function (this: unknown, event: Event) {
    expect(this).toBe(button);
    expect(event.currentTarget).toBe(button);
    seen.push('fixed');
  }, null);
  button.addEventListener('click', () => seen.push('native'));
  button.click();
  button.remove();
  button.click();
  expect(seen).toEqual(['fixed', 'native', 'fixed', 'native']);
  expect(calls).toEqual({ added: 2, removed: 0 });
});

it('runs the latest handler without touching the native listener', () => {
  const { button, calls } = countedButton();
  const seen: string[] = [];

  let installed = setListener(button, 'click', undefined, () => seen.push('first'), null);
  installed = setListener(button, 'click', installed, () => seen.push('second'), null);
  button.click();

  expect(seen).toEqual(['second']);
  expect(calls).toEqual({ added: 1, removed: 0 });
});

it('removes the listener for a value that is not a function, and installs one again after', () => {
  const { button, calls } = countedButton();
  const seen: string[] = [];

  let installed = setListener(button, 'click', undefined, () => seen.push('first'), null);
  installed = setListener(button, 'click', installed, null, null);
  button.click();
  expect(installed).toBeUndefined();

  installed = setListener(button, 'click', installed, () => seen.push('again'), null);
  button.click();

  expect(seen).toEqual(['again']);
  expect(calls).toEqual({ added: 2, removed: 1 });
});

it('passes the event and the element as the handler receives them natively', () => {
  const { button } = countedButton();
  let received: { self: unknown; type: string } | null = null;

  let installed = setListener(button, 'click', undefined, () => {}, null);
  installed = setListener(button, 'click', installed, function (this: unknown, event: Event) {
    received = { self: this, type: event.type };
  }, null);
  button.click();

  expect(received).toEqual({ self: button, type: 'click' });
});

it('keeps its place among the element\'s other listeners after a new handler', () => {
  const { button } = countedButton();
  const order: string[] = [];

  let installed = setListener(button, 'click', undefined, () => order.push('compiled'), null);
  button.addEventListener('click', () => order.push('added later'));
  installed = setListener(button, 'click', installed, () => order.push('compiled, replaced'), null);
  button.click();

  expect(order).toEqual(['compiled, replaced', 'added later']);
});
