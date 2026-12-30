/**
 * The plugins fixture's smoke check, run on the Lynx main thread (`desktop-smoke.js`): an app with native code of its own, one of
 * which the desktop has (`apis/plugins/`).
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { labelOf, oneWithClass, waitFor } from './probe-tree';

async function exercisePlugins(root: NativeNode) {
  const torch = labelOf(oneWithClass(root, 'torch'));
  oneWithClass(root, 'ask').dispatchNative('click');
  const said = await waitFor('the plugin\'s answers', () => labelOf(oneWithClass(root, 'said')) || undefined);
  const ticks = await waitFor('a third tick', () => {
    const shown = labelOf(oneWithClass(root, 'ticks'));
    return parseInt(shown, 10) >= 3 ? 'at least 3' : undefined;
  });
  return { torch, said, ticks };
}

/** The checks the desktop smoke test asks the fixture's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exercisePlugins };
