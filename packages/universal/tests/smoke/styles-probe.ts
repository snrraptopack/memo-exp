/**
 * The styles fixture's smoke check, run on the Lynx main thread (`desktop-smoke.js`). The page checks itself, so that a
 * phone can do the same (`fixtures/styles/App.auwla`): this presses its button, and reads the lines it writes.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { labelOf, oneWithClass, waitFor, withClass } from './probe-tree';

async function readLines(root: NativeNode): Promise<string[]> {
  oneWithClass(root, 'check').dispatchNative('click');
  await waitFor('the page to have checked itself', () => withClass(root, 'over')[0]);
  return withClass(root, 'line').map(labelOf);
}

/** The checks the desktop smoke test asks the styles fixture's page to run (`desktop-smoke.js`). */
export const checks = { exercise: readLines };
