/**
 * The HTML fixture's checks: a page of plain HTML tags, laid out and sent as a browser would (`lynx/flow.ts`,
 * `lynx/fields.ts`). The boxes to expect were measured in Chromium, for what does not depend on its fonts.
 */
import type { NativeNode } from '../../lynx/native-tree';
import { boxOf } from './probe-tree';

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

  await press('send');
  return { boxes, empty, typed, agreed, sent, entered, kinds, counted: byId('para').textContent };
}

export const checks = { exercise };
