/**
 * The universal full-stack starter's smoke checks (`auwla-create --template universal-fullstack`),
 * run on the Lynx main thread (`desktop-smoke.js`), against the starter's own built server.
 * `run.ts` writes the starter's project from the templates, builds it, starts its server, and
 * builds its native app with these checks.
 *
 * The notes come from the server, so each step waits for what it expects to show (`waitFor`).
 * A windowless host delivers no input: each keystroke, Enter and tap goes to its element the way
 * Lynx would deliver it (`NativeNode.dispatchNative`).
 */
import { inputText } from '../../elements/form/text-field';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { firstWithTag, labelOf, nativeClasses, oneWithClass, waitFor, withClass } from './probe-tree';

/** The notes on screen, top to bottom, each as its text, with " (done)" when it is ticked. */
function notesShown(root: NativeNode): string[] {
  return withClass(root, 'row').map((row) => {
    const done = nativeClasses(row).includes('done') ? ' (done)' : '';
    return `${labelOf(oneWithClass(row, 'note-text'))}${done}`;
  });
}

/** The page as it shows: its notes, the badge, the empty message and the server's refusal. */
function pageShown(root: NativeNode) {
  return {
    notes: notesShown(root),
    badge: labelOf(oneWithClass(root, 'badge')),
    empty: withClass(root, 'empty').map(labelOf),
    error: withClass(root, 'error').map(labelOf),
  };
}

/**
 * The page once `ready` says it shows what a step waits for. Before the notes arrive the page
 * shows only its loading message, so reading it fails until then, and `waitFor` looks again.
 */
function pageOnce(root: NativeNode, what: string, ready: (page: ReturnType<typeof pageShown>) => boolean) {
  return waitFor(what, () => {
    const page = pageShown(root);
    return ready(page) ? page : undefined;
  });
}

/**
 * The first start: the notes arrive from the server (none yet); an empty note is refused with the
 * server's message; a note typed and submitted reaches the server and shows through the live read,
 * and the field empties; ticking it and deleting it go through the server too.
 */
async function exerciseNotes(root: NativeNode) {
  const initial = await pageOnce(root, 'the notes from the server', (page) => page.empty.length > 0);

  oneWithClass(root, 'primary').dispatchNative('click');
  const refused = await pageOnce(root, "the server's refusal", (page) => page.error.length > 0);

  const input = firstWithTag(oneWithClass(root, 'composer'), 'input');
  input.dispatchNative('input', { detail: { value: 'From the desktop' } });
  input.dispatchNative('keydown');
  // The note can show before the call returns: the live update can reach the page before the
  // reply to `addNote` does, and the page empties the field only on that reply. So this waits
  // for both.
  const added = await pageOnce(root, 'the new note, and the field emptied', (page) => {
    return page.notes.length === 1 && inputText(input.element!) === '';
  });

  firstWithTag(oneWithClass(root, 'row'), 'input').dispatchNative('click');
  const ticked = await pageOnce(root, 'the note ticked', (page) => page.notes[0]?.endsWith('(done)') === true);

  oneWithClass(root, 'remove').dispatchNative('click');
  const deleted = await pageOnce(root, 'the note deleted', (page) => page.notes.length === 0);

  return { initial, refused, added, ticked, deleted };
}

/** The checks the desktop smoke test asks the starter's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exerciseNotes };
