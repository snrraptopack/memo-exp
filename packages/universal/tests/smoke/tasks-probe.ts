/**
 * The universal starter's smoke checks (`auwla-create --template universal`), run on the Lynx main
 * thread (`desktop-smoke.js`). `run.ts` writes the starter's project from the templates, as a person
 * gets it, and builds it with these checks. Its app is the browser starter's own, so this is also
 * the check that a page written for a browser runs as it is.
 *
 * As in the other checks, a windowless host delivers no input: each keystroke, Enter and tap goes
 * to its element the way Lynx would deliver it (`NativeNode.dispatchNative`).
 */
import { inputText } from '../../elements/form/text-field';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { firstWithTag, labelOf, nativeClasses, oneWithClass, withClass } from './probe-tree';

/** The tasks on screen, top to bottom, each as its title, with " (done)" when it is ticked. */
function tasksShown(root: NativeNode): string[] {
  return withClass(root, 'row').map((row) => {
    const done = nativeClasses(row).includes('done') ? ' (done)' : '';
    return `${labelOf(oneWithClass(row, 'task-title'))}${done}`;
  });
}

/** The row showing `title`. */
function rowWithTitle(root: NativeNode, title: string): NativeNode {
  const row = withClass(root, 'row').find((candidate) => labelOf(oneWithClass(candidate, 'task-title')) === title);
  if (row === undefined) {
    throw new Error(`No row shows "${title}".`);
  }

  return row;
}

/** The filters' labels, and which one is chosen. */
function filtersShown(root: NativeNode) {
  const filters = withClass(root, 'pill');
  return {
    labels: filters.map(labelOf),
    selected: filters.filter((filter) => nativeClasses(filter).includes('active')).map(labelOf),
  };
}

/**
 * The two first tasks; one typed and submitted joins the top and the field empties; ticking it
 * shows Clear done; the Done filter shows it alone; Clear done removes it.
 */
export function exerciseTasks(root: NativeNode) {
  const input = firstWithTag(oneWithClass(root, 'composer'), 'input');
  const add = oneWithClass(root, 'primary');
  const badge = oneWithClass(root, 'badge');

  const initial = {
    tasks: tasksShown(root),
    badge: labelOf(badge),
    addDisabled: add.disabled,
    filters: filtersShown(root),
    clear: withClass(root, 'ghost').length,
  };

  // Type a task, then press Enter.
  input.dispatchNative('input', { detail: { value: 'Buy milk' } });
  const typed = { addDisabled: add.disabled };
  input.dispatchNative('keydown');
  const added = {
    tasks: tasksShown(root),
    badge: labelOf(badge),
    // The field was emptied through Lynx's setValue.
    inputText: inputText(input.element!),
  };

  // Tick the new task: Clear done shows.
  firstWithTag(rowWithTitle(root, 'Buy milk'), 'input').dispatchNative('click');
  const ticked = {
    tasks: tasksShown(root),
    badge: labelOf(badge),
    filters: filtersShown(root),
    clear: withClass(root, 'ghost').map(labelOf),
  };

  // The Done filter shows the ticked task alone. Back on All, Clear done removes it.
  withClass(root, 'pill')[2]!.dispatchNative('click');
  const doneOnly = { tasks: tasksShown(root), filters: filtersShown(root) };
  withClass(root, 'pill')[0]!.dispatchNative('click');
  oneWithClass(root, 'ghost').dispatchNative('click');
  const cleared = { tasks: tasksShown(root), badge: labelOf(badge), clear: withClass(root, 'ghost').length };

  // Remove a task with its × button.
  const second = rowWithTitle(root, 'Toggle a task or filter the list—no hooks or signals needed');
  oneWithClass(second, 'remove').dispatchNative('click');
  const removed = { tasks: tasksShown(root), badge: labelOf(badge) };

  return { initial, typed, added, ticked, doneOnly, cleared, removed };
}

/** The checks the desktop smoke test asks the starter's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exerciseTasks };
