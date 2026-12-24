/**
 * The universal starter's smoke checks (`auwla-create --template universal`), run on the Lynx main
 * thread (`desktop-smoke.js`). `run.ts` writes the starter's project from the templates, as a person
 * gets it, and builds it with these checks.
 *
 * As in the other checks, a windowless host delivers no input: each keystroke, Enter and tap goes
 * to its element the way Lynx would deliver it (`NativeNode.dispatchNative`).
 */
import { inputText } from '../../elements/form/text-field';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { labelOf, nativeClasses, oneWithClass, withClass } from './probe-tree';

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
  const filters = withClass(root, 'filter');
  return {
    labels: filters.map(labelOf),
    selected: filters.filter((filter) => nativeClasses(filter).includes('selected')).map(labelOf),
  };
}

/**
 * The first start: the two first tasks; one typed and submitted joins the top and the field
 * empties; ticking it shows Clear done; the Done filter shows it alone; Clear done removes it.
 */
export function exerciseTasks(root: NativeNode) {
  const input = oneWithClass(root, 'input');
  const add = oneWithClass(root, 'add');
  const badge = oneWithClass(root, 'badge-label');

  const initial = {
    tasks: tasksShown(root),
    badge: labelOf(badge),
    addDisabled: add.disabled,
    filters: filtersShown(root),
    clear: withClass(root, 'clear').length,
  };

  // Type a task, then press Enter.
  input.dispatchNative('changetext', { detail: { value: 'Buy milk' } });
  const typed = { addDisabled: add.disabled };
  input.dispatchNative('submit');
  const added = {
    tasks: tasksShown(root),
    badge: labelOf(badge),
    // The field was emptied through Lynx's setValue.
    inputText: inputText(input.element!),
  };

  // Tick the new task: Clear done shows.
  oneWithClass(rowWithTitle(root, 'Buy milk'), 'check').dispatchNative('click');
  const ticked = {
    tasks: tasksShown(root),
    badge: labelOf(badge),
    filters: filtersShown(root),
    clear: withClass(root, 'clear').map(labelOf),
  };

  // The Done filter shows the ticked task alone. Back on All, Clear done removes it.
  withClass(root, 'filter')[2]!.dispatchNative('click');
  const doneOnly = { tasks: tasksShown(root), filters: filtersShown(root) };
  withClass(root, 'filter')[0]!.dispatchNative('click');
  oneWithClass(root, 'clear').dispatchNative('click');
  const cleared = { tasks: tasksShown(root), badge: labelOf(badge), clear: withClass(root, 'clear').length };

  // Remove a task with its × button.
  oneWithClass(rowWithTitle(root, 'Open the same app in a desktop window'), 'remove').dispatchNative('click');
  const removed = { tasks: tasksShown(root), badge: labelOf(badge) };

  return { initial, typed, added, ticked, doneOnly, cleared, removed };
}

/**
 * The second start, in a new window from the saved file: the one task left shows, and a task added
 * now gets the next id (the file shows the ids).
 */
export function reopenedTasks(root: NativeNode) {
  const input = oneWithClass(root, 'input');
  const badge = oneWithClass(root, 'badge-label');
  const shown = { tasks: tasksShown(root), badge: labelOf(badge) };

  input.dispatchNative('changetext', { detail: { value: 'Call home' } });
  input.dispatchNative('submit');
  const added = { tasks: tasksShown(root), badge: labelOf(badge) };

  return { shown, added };
}

/** The checks the desktop smoke test asks the starter's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exerciseTasks, reopened: reopenedTasks };
