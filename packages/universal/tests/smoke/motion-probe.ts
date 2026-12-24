/**
 * The motion fixture's smoke check, run on the Lynx main thread (`desktop-smoke.js`): one page giving
 * way to the next and back (`lynx/pages/page-motion.ts`), an element its code animates (`lynx/tree/animate.ts`),
 * and rows that stay until they have left.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { boxOf, labelOf, oneWithClass, waitFor, withClass } from './probe-tree';

/** The views the app's element holds now, on the screen, whether or not they are the app's still. */
function shownViews(root: NativeNode): number[] {
  return __GetChildren(root.element!).map((element) => __GetElementUniqueID(element));
}

/** Hears Lynx start and end animations on `node`. */
function hearAnimations(node: NativeNode): string[] {
  const heard: string[] = [];
  for (const event of ['animationstart', 'animationend']) {
    __AddEventListener(node.element!, event, () => { heard.push(event); }, {});
  }
  return heard;
}

const after = (milliseconds: number) => new Promise((resolve) => { setTimeout(resolve, milliseconds); });

/** Go from page to page and back, and say what was on the screen in between and after. */
async function exerciseMotion(root: NativeNode) {
  const [bar] = shownViews(root);
  const first = oneWithClass(root, 'first');
  const firstBox = await boxOf(first);
  (oneWithClass(root, 'list') as NativeNode).scrollTo({ top: 240 });
  await waitFor('the list to scroll', () => (oneWithClass(root, 'list').scrollTop === 240 ? true : undefined));

  oneWithClass(root, 'bar').dispatchNative('click');
  const second = await waitFor('the second page', () => withClass(root, 'second')[0]);
  const heard = hearAnimations(second);
  await after(100);
  const during = shownViews(root);
  const secondBox = await boxOf(second);
  await after(400);
  const landed = shownViews(root);
  // The first page rests now, and has to have this look as it returns.
  oneWithClass(root, 'look').dispatchNative('click');

  return {
    barStays: during[0] === bar && landed[0] === bar,
    // The old page goes at once, so the new one has all of its room while it moves.
    aloneWhileMoving: during.length === 2 && landed.length === 2,
    samePlace: secondBox.top === firstBox.top && secondBox.height === firstBox.height,
    lynxPlayed: heard,
    title: labelOf(oneWithClass(root, 'title')),
  };
}

/** Back on the first page: animate an element, then empty the rows. */
async function readMotion(root: NativeNode) {
  await waitFor('the first page', () => withClass(root, 'first')[0]);
  await after(500);
  const scrolledBack = oneWithClass(root, 'list').scrollTop;
  const newLook = [(await boxOf(oneWithClass(root, 'by-variable'))).height, (await boxOf(oneWithClass(root, 'by-rule'))).height];

  const grow = oneWithClass(root, 'grow');
  const played = hearAnimations(grow);
  grow.dispatchNative('click');
  const going = labelOf(oneWithClass(root, 'animated'));
  await waitFor('the animation to end', () => (labelOf(oneWithClass(root, 'animated')) === 'done' ? true : undefined));

  const before = withClass(root, 'row').length;
  oneWithClass(root, 'empty-rows').dispatchNative('click');
  const stillLeaving = withClass(root, 'row').length;
  await waitFor('the rows to leave', () => (withClass(root, 'row').length === 0 ? true : undefined));
  return { scrolledBack, newLook, going, played, rows: [before, stillLeaving, withClass(root, 'row').length], views: shownViews(root).length };
}

/** The checks the desktop smoke test asks the motion fixture's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exerciseMotion, read: readMotion };
