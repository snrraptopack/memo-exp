/**
 * The todo app's smoke test, run on the Lynx main thread (`desktop-smoke.js`).
 *
 * A windowless host delivers no input, so the checks deliver each keystroke, Enter and tap to its
 * element the way Lynx would (`NativeNode.dispatchNative`), with the same event data. Everything
 * after that is the app's real path: Auwla's handlers, its list and conditions, the native tree's
 * moves, and the Lynx elements the checks read back.
 */
import { inputText } from '../../elements/form/text-field';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { elementId, labelOf, nativeChildIds, nativeClasses, oneWithClass, withClass } from './probe-tree';

export function exerciseTodos(root: NativeNode) {
  const input = oneWithClass(root, 'input');
  const add = oneWithClass(root, 'add');
  const list = oneWithClass(root, 'list');
  const count = oneWithClass(root, 'count');
  const clear = oneWithClass(root, 'clear');
  const [all, active, done] = withClass(root, 'filter');
  if (all === undefined || active === undefined || done === undefined) {
    throw new Error('The app did not render its three filters.');
  }

  /** The rows on screen, top to bottom. */
  const rows = () => withClass(list, 'row');
  const titles = () => rows().map((row) => labelOf(oneWithClass(row, 'title')));
  const rowWithTitle = (title: string) => {
    const row = rows().find((candidate) => labelOf(oneWithClass(candidate, 'title')) === title);
    if (row === undefined) {
      throw new Error(`No row shows "${title}".`);
    }
    return row;
  };
  /** Whether Lynx holds the rows' views in the order Auwla shows them. */
  const nativeOrder = () => nativeChildIds(list).join() === rows().map(elementId).join();

  const initial = {
    titles: titles(),
    count: labelOf(count),
    addDisabled: add.disabled,
    clear: labelOf(clear),
  };

  // Type a task, then press Enter.
  input.dispatchNative('changetext', { detail: { value: 'Buy milk' } });
  const typed = { addDisabled: add.disabled };
  input.dispatchNative('submit');
  const added = {
    titles: titles(),
    count: labelOf(count),
    // The input was cleared through Lynx's setValue.
    inputText: inputText(input.element!),
    nativeOrder: nativeOrder(),
  };

  // Finish "Style the todo app": it moves below the open tasks, keeping its native view.
  const styleRow = rowWithTitle('Style the todo app');
  const styleId = elementId(styleRow);
  oneWithClass(styleRow, 'check').dispatchNative('click');
  const finishedRow = rowWithTitle('Style the todo app');
  const finished = {
    titles: titles(),
    count: labelOf(count),
    clear: labelOf(clear),
    sameView: elementId(finishedRow) === styleId,
    classes: nativeClasses(finishedRow).filter((name) => !name.startsWith('aw-s-')),
    scoped: nativeClasses(finishedRow).some((name) => name.startsWith('aw-s-')),
    nativeOrder: nativeOrder(),
  };

  // The filters show the finished tasks, then the open ones.
  done.dispatchNative('click');
  const doneOnly = { titles: titles(), selected: nativeClasses(done).includes('selected') };
  active.dispatchNative('click');
  const activeOnly = { titles: titles(), nativeOrder: nativeOrder() };

  // Clear the finished tasks while the Done filter shows both: the list empties all at once and
  // shows its empty message.
  done.dispatchNative('click');
  clear.dispatchNative('click');
  const cleared = {
    titles: titles(),
    message: withClass(list, 'empty').map(labelOf),
    count: labelOf(count),
    clearDisabled: clear.disabled,
  };

  // All shows the open tasks again, then "Try it on Android" is deleted.
  all.dispatchNative('click');
  const allAgain = { titles: titles(), message: withClass(list, 'empty').map(labelOf), nativeOrder: nativeOrder() };
  oneWithClass(rowWithTitle('Try it on Android'), 'remove').dispatchNative('click');
  const deleted = { titles: titles(), count: labelOf(count), nativeOrder: nativeOrder() };

  return { initial, typed, added, finished, doneOnly, activeOnly, cleared, allAgain, deleted };
}

/**
 * Checks for the todo app's second start, in a new window after `exerciseTodos`. That run left
 * one saved task, "Buy milk"; this start must show it instead of the first-start tasks, and a task
 * added now must get an id of its own (the host's file shows the ids).
 */
export function reopenedTodos(root: NativeNode) {
  const input = oneWithClass(root, 'input');
  const list = oneWithClass(root, 'list');
  const count = oneWithClass(root, 'count');
  const titles = () => withClass(list, 'row').map((row) => labelOf(oneWithClass(row, 'title')));

  const shown = { titles: titles(), count: labelOf(count) };

  input.dispatchNative('changetext', { detail: { value: 'Walk the dog' } });
  input.dispatchNative('submit');
  const added = { titles: titles(), count: labelOf(count) };

  return { shown, added };
}

/** The checks the desktop smoke test asks the todo app's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exerciseTodos, reopened: reopenedTodos };
