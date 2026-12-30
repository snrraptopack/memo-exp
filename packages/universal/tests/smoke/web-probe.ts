/**
 * The web fixture's checks: what an app for browsers uses beside its tags (`lynx/window/`, `modal.ts`, `ask.ts`,
 * `local-storage.ts`), and the boxes of `::before` and `::after`.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { closeLastDialog } from '../../elements/dialog/modal';
import { closeLayer } from '../../elements/dialog/layer';
import { boxOf } from './probe-tree';

async function exercise(root: NativeNode) {
  const page = root.isPage ? root : root.parentNode!;
  const byId = (id: string) => page.querySelector(`#${id}`)!;
  const pause = () => new Promise((resolve) => setTimeout(resolve, 80));
  const press = async (id: string) => {
    byId(id).dispatchNative('click');
    await pause();
  };
  const measure = async (node: NativeNode) => {
    const { left, top, width, height } = await boxOf(node);
    return [left, top, width, height].map(Math.round).join(' ');
  };
  const sizeOf = async (node: NativeNode) => (await measure(node)).split(' ').slice(2).join(' ');
  const generated = (id: string) => byId(id).shownNodes.filter((node) => node.isGenerated);
  const state = () => byId('state').textContent;

  await pause();
  const light = await sizeOf(byId('themed'));
  const sized = await sizeOf(byId('sized'));
  const dot = await sizeOf(generated('dot')[0]!);
  const quoted = generated('quoted').map((node) => node.textContent);
  const ring = await Promise.all(generated('ring').map(sizeOf));
  await press('grow');
  const grown = await Promise.all(generated('ring').map(sizeOf));
  const off = await sizeOf(generated('switch')[0]!);
  await press('switch');
  const on = await sizeOf(generated('switch')[0]!);
  const toggle = await sizeOf(byId('switch'));
  await press('dark');
  const dark = await sizeOf(byId('themed'));
  const saved = localStorage.getItem('theme');
  await press('quiet');
  // A module the app loads as it needs it (`import()`), which says its word in `state`.
  await press('more');

  // What a finger near the end of the slider does (`range.ts`): the checks cannot send Lynx a touch.
  const slider = byId('size');
  (slider.field as unknown as { slideTo(share: number): void }).slideTo(0.9);
  await pause();
  const slid = slider.value;

  // A dialog in the middle; closed by its form's button, and by the phone's back button.
  await press('open');
  const dialog = byId('dialog');
  const opened = { box: await measure(dialog), inside: await sizeOf(byId('inside')), open: dialog.open };
  await press('yes');
  const closed = dialog.open;
  await press('open');
  const wentBack = closeLastDialog(root);
  await pause();
  const nothingToClose = closeLastDialog(root);
  await press('low');
  const low = await measure(byId('bottom'));
  byId('bottom').close();
  await pause();

  // The question waits for its answer, and "back" is a no.
  byId('remove').dispatchNative('click');
  await pause();
  const asked = closeLayer();
  await pause();

  return {
    light, sized, dot, quoted, ring, grown, off, on, toggle, dark, saved, slid, opened, closed, wentBack, nothingToClose, low, asked, state: state(),
  };
}

export const checks = { exercise };
