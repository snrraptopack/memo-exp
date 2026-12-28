/**
 * The form fixture's smoke check, run on the Lynx main thread (`desktop-smoke.js`): what each field is
 * told, the text both kinds hold, the events beside a press, and a row that scrolls sideways.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { inputText } from '../../elements/form/text-field';
import { boxOf, labelOf, oneWithClass, waitFor, withClass } from './probe-tree';

/** An attribute as Lynx has it. */
const attribute = (node: NativeNode, name: string): unknown => __GetAttributeByName(node.element!, name);

/** Every kind of `bind`: what each control stands on, what the app has as each is changed, and what they show as the app changes it. */
function exerciseBinds(root: NativeNode) {
  const one = (name: string) => oneWithClass(root, name);
  const controls = () => [
    one('note').value, one('lights').checked, one('eco').checked, one('sport').checked, one('weight').value, one('help').value, one('bike').value,
    one('days').selectedOptions!.map(({ value }) => value).join('+'),
  ].join(' ');
  const app = () => labelOf(one('ride'));

  const start = [app(), controls()];
  one('note').dispatchNative('input', { detail: { value: 'y' } });
  one('lights').dispatchNative('click');
  one('sport').dispatchNative('click');
  one('weight').dispatchNative('input', { detail: { value: '82.5' } });
  // As a finger on them does it.
  const change = (name: string, event: string, set: (control: NativeNode) => void) => one(name).runFromPage(() => {
    set(one(name));
    one(name).fire(event, true);
  });
  change('help', 'input', (slider) => { slider.value = '4'; });
  change('bike', 'change', (select) => { select.value = 'c'; });
  change('days', 'change', (select) => { select.options![2]!.selected = true; });
  const changed = [app(), controls()];
  one('other').dispatchNative('click');
  return { start, changed, written: [app(), controls()] };
}

async function exerciseForm(root: NativeNode) {
  const password = oneWithClass(root, 'password');
  const about = oneWithClass(root, 'about');
  const card = oneWithClass(root, 'card');
  const state = () => labelOf(oneWithClass(root, 'state'));

  const told = ['type', 'confirm-type', 'maxlength', 'readonly'].map((name) => attribute(password, name) ?? null);
  oneWithClass(root, 'lock').dispatchNative('click');
  const locked = attribute(password, 'readonly');

  password.dispatchNative('focus');
  password.dispatchNative('input', { detail: { value: 'secret' } });
  const typing = state();
  password.dispatchNative('blur');
  about.dispatchNative('input', { detail: { value: 'One\nTwo\nThree' } });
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
    binds: exerciseBinds(root),
  };
}

/** How tall the card is now: `@media` has it by the window's width. */
async function layoutForm(root: NativeNode) {
  return { card: (await boxOf(oneWithClass(root, 'card'))).height };
}

/** The checks the desktop smoke test asks the form fixture's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exerciseForm, layout: layoutForm };
