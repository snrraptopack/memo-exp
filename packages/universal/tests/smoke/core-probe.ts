/**
 * The core fixture's smoke check, run on the Lynx main thread (`desktop-smoke.js`): what each part of the
 * app shows, and what it shows after each press.
 */
import { closeLastDialog } from '../../elements/dialog/modal';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { boxOf, oneWithClass, withClass } from './probe-tree';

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

/** For how long to wait at most for what a busy PC is slow with, in milliseconds. */
const PATIENCE = 4000;

/** More rows than the first look and the way to row 100 take, of the 200 there are. */
const MANY_ROWS = 130;

/** The rows of the long list on the screen, by where Lynx has them, and whether only a few were made. */
async function shownRows(root: NativeNode): Promise<string> {
  const rows = withClass(root, 'long-row');
  const { top, height } = await boxOf(oneWithClass(root, 'long'));
  const boxes = await Promise.all(rows.map(async (row) => ({ name: row.textContent, box: await boxOf(row) })));
  const names = boxes.filter(({ box }) => box.top > top - 1 && box.top < top + height - 1).map(({ name }) => name);
  return `${names.join(', ')} (${rows.length < MANY_ROWS ? 'a few' : rows.length} made)`;
}

/** Scroll the long list far down and back, and change its rows while it shows. */
async function exerciseLongList(root: NativeNode): Promise<string[]> {
  const list = oneWithClass(root, 'long');
  const shown = [await shownRows(root)];
  /** What shows once `count` rows do. A busy PC takes its time to make them; how long is not for this to check. */
  const after = async (count: number, act: () => void) => {
    act();
    await settled();
    let now: string;
    const end = Date.now() + PATIENCE;
    do {
      await settled();
      now = await shownRows(root);
    } while (now.split(' (')[0]!.split(', ').filter(Boolean).length !== count && Date.now() < end);
    shown.push(now);
  };

  await after(5, () => list.scrollTo({ top: 100 * 40 }));
  await after(5, () => list.scrollTo({ top: 0 }));
  await after(5, () => oneWithClass(root, 'long-part').dispatchNative('click'));
  await after(0, () => oneWithClass(root, 'long-part').dispatchNative('click'));
  await after(2, () => oneWithClass(root, 'long-part').dispatchNative('click'));
  return shown;
}

/** What Lynx is given to draw, before and after it changes, and the sizes of the two drawings. */
async function exerciseDrawings(root: NativeNode): Promise<string[]> {
  const [icon, sized] = [oneWithClass(root, 'icon'), oneWithClass(root, 'sized')];
  // Words are given as the outlines of their letters: how many there are is enough here.
  const drawn = () => String(__GetAttributeByName(icon.element!, 'content'))
    .replace(/<path d="(M [^"]*Z)" transform="matrix\(1 0 0 1 ([\d ]+)\)"\/>/g, (_, outlines: string, at: string) => `(${outlines.split('M').length - 1} outlines at ${at})`);
  const before = drawn();
  oneWithClass(root, 'drawings').dispatchNative('click');
  await settled();
  const sizes = [await boxOf(icon), await boxOf(sized)].map(({ width, height }) => `${width} x ${height}`);
  return [before, drawn(), ...sizes];
}

/** Swiped pages: each where it belongs, turned by the app, by the person, and still there as a new one comes in front. */
async function exercisePager(root: NativeNode): Promise<string[]> {
  const pager = oneWithClass(root, 'pager');
  const shown: string[] = [];
  const look = async () => {
    // It takes a while to turn a page, and a busy PC longer.
    await new Promise((resolve) => { setTimeout(resolve, 600); });
    for (const end = Date.now() + PATIENCE; pager.snapping?.isStill !== true && Date.now() < end;) {
      await settled();
    }
    const left = (await boxOf(pager)).left;
    const boxes = await Promise.all(withClass(root, 'leaf').map(async (leaf) => ({ name: leaf.textContent, box: await boxOf(leaf) })));
    const here = boxes.filter(({ box }) => Math.abs(box.left - left) < 1).map(({ name, box }) => `${name} ${box.width} x ${box.height}`);
    shown.push(`${here.join(', ')}, ${oneWithClass(root, 'page-number').textContent}`);
  };

  pager.scrollIntoView();
  await look();
  oneWithClass(root, 'pager-part').dispatchNative('click');
  await look();
  // Back to the first, by way of the second. The desktop's Lynx may draw nothing for half a second meanwhile. Asked of Lynx
  // itself, as it was here before, nobody knows where the box is going, and it was stopped halfway in one run of four.
  pager.scrollTo({ left: 0, behavior: 'smooth' });
  await look();
  oneWithClass(root, 'pager-part').dispatchNative('click');
  await look();
  return shown;
}

/** A dialog at the bottom of the page, which the back button closes. */
async function exerciseDialog(root: NativeNode): Promise<string[]> {
  const shown: string[] = [];
  const sheet = oneWithClass(root, 'sheet');
  const look = async () => {
    await settled();
    const box = sheet.open ? await boxOf(sheet) : undefined;
    shown.push(`${oneWithClass(root, 'answers').textContent}${box === undefined ? '' : `, ${box.width} x ${box.height} at ${box.top}`}`);
  };

  await look();
  oneWithClass(root, 'asking').dispatchNative('click');
  await look();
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
