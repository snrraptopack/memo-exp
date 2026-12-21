/**
 * The phone fixture's smoke check, run on the Lynx main thread (`desktop-smoke.js`): where Lynx
 * lays the app out around the bars a phone draws over it, and which of the two `host` files the
 * native build read.
 */
import type { NativeNode } from '../../lynx/native-tree';
import { boxOf, labelOf, oneWithClass } from './probe-tree';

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

/** The checks the desktop smoke test asks the phone fixture's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exercisePhone, layout: layoutPhone };
