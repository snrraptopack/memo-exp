/**
 * The core fixture's smoke check, run on the Lynx main thread (`desktop-smoke.js`): what each part of the
 * app shows, and what it shows after each press.
 */
import { closeLastDialog } from '../../elements/dialog/dialog';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { boxOf, nativeChildIds, oneWithClass, withClass } from './probe-tree';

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

/** What Lynx is given to draw, before and after it changes, and the sizes of the two drawings. */
async function exerciseDrawings(root: NativeNode): Promise<string[]> {
  const [icon, sized] = [oneWithClass(root, 'icon'), oneWithClass(root, 'sized')];
  const drawn = () => String(__GetAttributeByName(icon.element!, 'content'));
  const before = drawn();
  oneWithClass(root, 'drawings').dispatchNative('click');
  await settled();
  const sizes = [await boxOf(icon), await boxOf(sized)].map(({ width, height }) => `${width} x ${height}`);
  return [before, drawn(), ...sizes];
}

/** Swiped pages: each where it belongs, turned by the app, by the person, and moved along by a new one. */
async function exercisePager(root: NativeNode): Promise<string[]> {
  const pager = oneWithClass(root, 'pager');
  const shown: string[] = [];
  const look = async () => {
    await new Promise((resolve) => { setTimeout(resolve, 600); });
    const left = (await boxOf(pager)).left;
    const boxes = await Promise.all(withClass(root, 'leaf').map(async (leaf) => ({ name: leaf.textContent, box: await boxOf(leaf) })));
    const here = boxes.filter(({ box }) => Math.abs(box.left - left) < 1).map(({ name, box }) => `${name} ${box.width} x ${box.height}`);
    shown.push(`${here.join(', ')}, ${oneWithClass(root, 'page-number').textContent}`);
  };

  pager.scrollIntoView();
  await look();
  oneWithClass(root, 'pager-part').dispatchNative('click');
  await look();
  // The person swipes back to the first.
  __InvokeUIMethod(pager.element!, 'scrollTo', { offset: 0, smooth: true }, () => {});
  await look();
  oneWithClass(root, 'pager-part').dispatchNative('click');
  await look();
  return shown;
}

/** A dialog covers the page, and closes for a press beside its content and for the back button. */
async function exerciseDialog(root: NativeNode): Promise<string[]> {
  const shown: string[] = [];
  const look = async () => {
    await settled();
    const [shade] = withClass(root, 'shade');
    const box = shade === undefined ? undefined : await boxOf(shade);
    const sheet = shade === undefined ? undefined : await boxOf(oneWithClass(root, 'sheet'));
    shown.push(`${oneWithClass(root, 'answers').textContent}${box === undefined ? '' : `, ${box.width} x ${box.height}, sheet at ${sheet!.top}`}`);
  };
  const open = async () => {
    oneWithClass(root, 'asking').dispatchNative('click');
    await look();
  };

  await open();
  // A press inside it is no press beside it.
  const sheet = { target: { uid: __GetElementUniqueID(oneWithClass(root, 'sheet').element!) } } as never;
  oneWithClass(root, 'shade').dispatchNative('click', sheet);
  await look();
  oneWithClass(root, 'shade').dispatchNative('click');
  await look();
  await open();
  shown.push(`back: ${closeLastDialog(root)}`);
  await look();
  shown.push(`back: ${closeLastDialog(root)}`);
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
  const frost = oneWithClass(root, 'frost').element!;
  // The web page itself shows on a phone: this checks only that it does no harm here.
  parts.glass = [__GetTag(frost), String(__GetAttributeByName(frost, 'blur-radius')), oneWithClass(root, 'glass').textContent.trim()];
  parts.pager = await exercisePager(root);
  parts.dialog = await exerciseDialog(root);
  parts.drawings = await exerciseDrawings(root);
  return parts;
}

/** The checks the desktop smoke test asks the fixture's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exerciseCore };
