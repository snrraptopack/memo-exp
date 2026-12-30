/**
 * The `$routed` fixture's smoke check, run on the Lynx main thread (`desktop-smoke.js`): the app opens
 * at a page that leads to another, whose data it waits for (`lynx/pages/first-page.ts`), and then goes to a
 * page that waits for its own.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { labelOf, oneWithClass, waitFor } from './probe-tree';

async function exerciseRouted(root: NativeNode) {
  const opened = labelOf(oneWithClass(root, 'page'));

  oneWithClass(root, 'next').dispatchNative('click');
  // The page before stays while the next one's data is on its way.
  const meanwhile = labelOf(oneWithClass(root, 'page'));
  const next = await waitFor('the next page', () => {
    const shown = labelOf(oneWithClass(root, 'page'));
    return shown === opened ? undefined : shown;
  });
  return { opened, meanwhile, next };
}

/** The checks the desktop smoke test asks the fixture's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exerciseRouted };
