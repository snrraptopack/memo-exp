/** An app that fails as it is made (`lynx/mount-app.ts`). */
import { registerEntity } from '@auwla/runtime';
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { endPage, make, nativeText, NativeNode, startPage, type Node } from './drawn-page';

const { prepareApp } = await import('../../lynx/mount-app');

beforeEach(startPage);
afterEach(endPage);

/** An app that reads a name, after it has registered itself as a compiled component does. */
function appOf(read: () => { name: string }) {
  return (id: string, parent: string | null): Node => {
    registerEntity({ id, parent, render() {} } as never);
    const root = NativeNode.element('p', 0);
    root.appendChild(nativeText(read().name.toUpperCase()));
    return root;
  };
}

const prepare = () => prepareApp(make() as never, { onTitle() {}, onThemeColor() {}, onMenus() {} });

it('is made once more where something has changed since', () => {
  let me: { name?: string } = {};
  const mounted = prepare().mount(appOf(() => me as { name: string }) as never, undefined, () => {
    me = { name: 'Ama' };
    return true;
  });
  expect(mounted.root.textContent).toBe('AMA');
  mounted.dispose();
});

it('fails as it did where nothing has', () => {
  let asked = 0;
  expect(() => prepare().mount(appOf(() => ({}) as { name: string }) as never, undefined, () => { asked += 1; return false; })).toThrow(TypeError);
  expect(asked).toBe(1);
});
