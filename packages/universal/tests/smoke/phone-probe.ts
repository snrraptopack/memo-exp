/**
 * The phone fixture's smoke check, run on the Lynx main thread (`desktop-smoke.js`): where Lynx
 * lays the app out around the bars a phone draws over it, which of the two `host` files the native
 * build read, copying and pasting, and picking files.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { boxOf, labelOf, oneWithClass, waitFor, withClass } from './probe-tree';

/** The box of each part of the app, as `[left, top, height]`. */
async function layoutPhone(root: NativeNode) {
  const box = async (name: string) => {
    const { left, top, height } = await boxOf(oneWithClass(root, name));
    return [left, top, height];
  };

  return {
    header: await box('header'),
    titleBox: await box('title'),
    card: await box('card'),
    footer: await box('footer'),
  };
}

/** The app's title, which says which `host` file it read, and its first layout. */
async function exercisePhone(root: NativeNode) {
  return { title: labelOf(oneWithClass(root, 'title')), ...await layoutPhone(root) };
}

/**
 * Copying and pasting through the host's clipboard, and what a desktop leaves out: it has no share
 * sheet, so the app shows no button for one.
 */
async function copyPhone(root: NativeNode) {
  const pasted = oneWithClass(root, 'pasted');
  oneWithClass(root, 'card').dispatchNative('click');
  await waitFor('the pasted text', () => (labelOf(pasted) === 'Nothing yet' ? undefined : true));

  oneWithClass(root, 'pick').dispatchNative('click');
  const state = await waitFor('the picked picture', () => {
    const shown = labelOf(oneWithClass(root, 'picture-state'));
    return shown === '' ? undefined : shown;
  });
  return {
    pasted: labelOf(pasted),
    shareButtons: withClass(root, 'share').length,
    features: labelOf(oneWithClass(root, 'features')),
    picked: labelOf(oneWithClass(root, 'picked')),
    picture: state,
  };
}

/** What the app shows of the phone's state, and how high its style sheet's `@media` makes a line. */
async function readDevice(root: NativeNode) {
  return { shown: labelOf(oneWithClass(root, 'device')), look: (await boxOf(oneWithClass(root, 'look'))).height };
}

/** The checks the desktop smoke test asks the phone fixture's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exercisePhone, layout: layoutPhone, read: copyPhone, device: readDevice };
