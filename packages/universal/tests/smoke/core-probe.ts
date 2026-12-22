/**
 * The core fixture's smoke check, run on the Lynx main thread (`desktop-smoke.js`): what each part of the
 * app shows, and what it shows after each press.
 */
import type { NativeNode } from '../../lynx/native-tree';
import { nativeChildIds, oneWithClass, withClass } from './probe-tree';

/** Longer than anything in the app takes. */
const settled = () => new Promise((resolve) => { setTimeout(resolve, 80); });

/** Press the part called `name` this many times, and say what it showed before and after each. */
async function press(root: NativeNode, name: string, times: number): Promise<string[]> {
  const part = oneWithClass(root, name);
  const shown = [part.textContent.trim()];
  for (let count = 0; count < times; count++) {
    part.dispatchNative('click');
    await settled();
    shown.push(part.textContent.trim());
  }
  return shown;
}

/** The rows of the long list on the screen, as Lynx's list says itself, and whether it has made only a few. */
async function shownRows(root: NativeNode): Promise<string> {
  const list = oneWithClass(root, 'long');
  const rows = withClass(root, 'long-row');
  const cells = await new Promise<readonly { readonly position: number }[]>((resolve) => {
    __InvokeUIMethod(list.element!, 'getVisibleCells', {}, ({ data }) => resolve((data ?? []) as never));
  });
  const names = cells.map(({ position }) => position).sort((one, other) => one - other).map((position) => rows[position]?.textContent);
  const made = nativeChildIds(list).length;
  return `${names.join(', ')} (${made < 40 ? 'a few' : made} made)`;
}

/** Scroll the long list, go to one row, and change its rows while it shows. */
async function exerciseLongList(root: NativeNode): Promise<string[]> {
  const list = oneWithClass(root, 'long');
  const shown = [await shownRows(root)];
  const after = async (act: () => void) => {
    act();
    await settled();
    await settled();
    shown.push(await shownRows(root));
  };

  await after(() => withClass(root, 'long-row')[100]!.scrollIntoView());
  await after(() => list.scrollTo({ top: 0 }));
  await after(() => oneWithClass(root, 'long-part').dispatchNative('click'));
  await after(() => oneWithClass(root, 'long-part').dispatchNative('click'));
  await after(() => oneWithClass(root, 'long-part').dispatchNative('click'));
  return shown;
}

async function exerciseCore(root: NativeNode) {
  await settled();
  const parts: Record<string, string[]> = {};
  for (const [name, times] of Object.entries({
    slots: 1, swapped: 1, tree: 1, returning: 2, builtins: 1, written: 1, state: 1, lists: 1, refs: 1, data: 2, form: 2, routes: 4,
  })) {
    parts[name] = await press(root, name, times);
  }

  parts.longList = await exerciseLongList(root);

  // Its own state goes with the key.
  oneWithClass(root, 'draft').dispatchNative('click');
  await settled();
  parts.keyed = await press(root, 'keyed', 1);
  // What Lynx holds for the phone's screen reader, and for a text that is cut.
  const read = __GetAttributes(oneWithClass(root, 'switch').element!) as Record<string, unknown>;
  parts.screenReader = ['label', 'role-description', 'status', 'element'].map((name) => String(read[`accessibility-${name}`]));
  return parts;
}

/** The checks the desktop smoke test asks the fixture's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exerciseCore };
