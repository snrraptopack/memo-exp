/**
 * The form fixture's smoke check, run on the Lynx main thread (`desktop-smoke.js`): what each field is
 * told, the text both kinds hold, the events beside a press, and a row that scrolls sideways.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { inputText } from '../../elements/form/text-field';
import { boxOf, labelOf, oneWithClass, waitFor, withClass } from './probe-tree';

/** An attribute as Lynx has it. */
const attribute = (node: NativeNode, name: string): unknown => __GetAttributeByName(node.element!, name);

async function exerciseForm(root: NativeNode) {
  const password = oneWithClass(root, 'password');
  const about = oneWithClass(root, 'about');
  const card = oneWithClass(root, 'card');
  const state = () => labelOf(oneWithClass(root, 'state'));

  const told = ['type', 'confirm-type', 'maxlength', 'readonly'].map((name) => attribute(password, name) ?? null);
  oneWithClass(root, 'lock').dispatchNative('click');
  const locked = attribute(password, 'readonly');

  password.dispatchNative('focus');
  password.dispatchNative('changetext', { detail: { value: 'secret' } });
  const typing = state();
  password.dispatchNative('blur');
  about.dispatchNative('changetext', { detail: { value: 'One\nTwo\nThree' } });
  // Held down, and not pressed.
  card.dispatchNative('contextmenu');

  const chips = oneWithClass(root, 'chips');
  const [, second] = await Promise.all(withClass(root, 'chip').map(boxOf));
  chips.scrollTo({ left: 100 });
  await waitFor('the row to scroll', () => (chips.scrollLeft === 100 ? true : undefined));

  return {
    told,
    locked,
    typing,
    after: state(),
    about: inputText(about.element!),
    tag: __GetTag(about.element!),
    sideBySide: second!.left,
    card: (await boxOf(card)).height,
  };
}

/** How tall the card is now: `@media` has it by the window's width. */
async function layoutForm(root: NativeNode) {
  return { card: (await boxOf(oneWithClass(root, 'card'))).height };
}

/** The checks the desktop smoke test asks the form fixture's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exerciseForm, layout: layoutForm };
