/**
 * The HTML fixture's checks: a page of plain HTML tags, laid out and sent as a browser would (`lynx/layout/flow.ts`,
 * `elements/form/fields.ts`). The boxes to expect were measured in Chromium, for what does not depend on its fonts.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { closeLayer } from '../../elements/dialog/layer';
import { boxOf, nativeClasses } from './probe-tree';

/** The elements whose box a browser and Lynx must agree on. */
const MEASURED = [
  'title', 'para', 'plain', 'card', 'sub', 'p2', 'row', 'center', 'stack', 's1', 's2', 'list', 'li1', 'li2', 'li4', 'clip', 'over', 'abs',
  'limit', 'tall', 'thirds', 't1',
];

function* descendants(node: NativeNode): Generator<NativeNode> {
  yield node;
  for (const child of node.childNodes) {
    yield* descendants(child);
  }
}

/** Open a `<select>`'s list, look at it as Lynx has it, and close it as the phone's back button does. */
async function openList(select: NativeNode) {
  const page = pageOf(select).element!;
  const before = __GetChildren(page).length;
  select.dispatchNative('click');
  // In a window, Lynx first says where the `<select>` is.
  await new Promise((resolve) => setTimeout(resolve, 100));
  const layer = __GetChildren(page)[before]!;
  const [sheet] = __GetChildren(layer);
  const options = __GetChildren(sheet!);
  // It takes the touches, so that the page behind it does not scroll.
  const keepsTouches = __GetAttributeByName(layer, 'native-interaction-enabled');
  const opened = __GetChildren(page).length - before;
  const closed = closeLayer() && !closeLayer();
  return { opened, options: options.length, keepsTouches, closed };
}

function pageOf(node: NativeNode): NativeNode {
  return node.parentNode === null ? node : pageOf(node.parentNode);
}

async function exercise(root: NativeNode) {
  const byId = (id: string) => [...descendants(root)].find((node) => node.getAttribute('id') === id)!;
  const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
  const state = () => byId('state').textContent;
  const press = async (id: string) => {
    byId(id).dispatchNative('click');
    await pause();
    return state();
  };
  const type = (value: string) => byId('name').dispatchNative('input', { detail: { value } });

  const boxes: Record<string, string> = {};
  for (const id of MEASURED) {
    const { left, top, width, height } = await boxOf(byId(id));
    boxes[id] = [left, top, width, height].map(Math.round).join(' ');
  }

  // Where the children of each tall grid stand in it, from its top, and how tall they are.
  const rows: Record<string, string> = {};
  for (const grid of byId('rows').childNodes.filter((node) => node.getAttribute('title') !== null)) {
    const { top } = await boxOf(grid);
    const children = await Promise.all(grid.childNodes.filter((node) => node.localName === 'div').map(boxOf));
    rows[grid.getAttribute('title')!] = children.map((box) => `${Math.round(box.top - top)}+${Math.round(box.height)}`).join(' ');
  }
  // A message is as tall as the row it stands in, whose `max-width` is a part of that.
  const [line, bubble] = [await boxOf(byId('line')), await boxOf(byId('bubble'))];
  const isOneSize = Math.abs(line.height - bubble.height) < 1;

  // A required field left empty: nothing is sent.
  const empty = await press('go');
  byId('name').dispatchNative('focus');
  type('Ama');
  byId('name').dispatchNative('blur');
  await pause();
  const typed = state();
  const agreed = await press('agree');
  // One radio button puts out the other.
  await press('large');
  await press('small');
  const sent = await press('go');
  byId('name').dispatchNative('focus');
  type('Kofi');
  byId('name').dispatchNative('keydown');
  await pause();
  const entered = state();

  // Words that get a drawing among them are words still: it stands in their line.
  const kinds = [byId('grows').flow!.isWords];
  await press('grows');
  kinds.push(byId('grows').flow!.isWords);
  await press('grows');
  kinds.push(byId('grows').flow!.isWords);

  // A button in a sentence stands with its middle at the letters' middle, and one by itself is no such piece.
  const besideWords = [byId('help'), byId('send')].map((button) => nativeClasses(button).includes('aw-piece'));

  const list = await openList(byId('kind'));

  await press('send');
  return { boxes, rows, isOneSize, besideWords, list, empty, typed, agreed, sent, entered, kinds, counted: byId('para').textContent };
}

export const checks = { exercise };
