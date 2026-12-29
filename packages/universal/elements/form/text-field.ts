/**
 * The fields for a line of text, or for several: `<input>` and `<textarea>`.
 *
 * Lynx has both, and neither has a `value` attribute: the text is set with the `setValue` method, and each edit arrives
 * as an `input` event whose `detail.value` is the text. Enter arrives as `confirm`.
 *
 * The text the input shows is remembered per element, so writing back the value the user just
 * typed (`bind={draft}`) calls nothing, and only a different value, such as clearing it after a submit,
 * calls `setValue`. Lynx reports
 * that as an `input` too, which a browser does not: one that brings the text already known is no
 * edit, and reaches no handler.
 *
 * https://lynxjs.org/next/api/elements/built-in/input
 */
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { isPhone } from '../../lynx/platform';
import { callMethod } from '../../lynx/tree/call-method';
import { afterAnyFlush, afterFlush } from '../../lynx/tree/flush';
import { listen } from '../../lynx/tree/listeners';
import { HTML_EVENTS, type ElementOwner, type NativeKind } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { nodeWithId } from '../../lynx/tree/node-ids';
import { selectsPlaceholder } from '../../lynx/styles/style-notes';

// ---- The text in it ------------------------------------------------------------------------------

const shownText = new WeakMap<ElementRef, string>();

/** Who wants to know of each new text in a field (`text-frame.ts`). */
const textFollowers = new WeakMap<ElementRef, (text: string) => void>();

/** Have `follow` told of the text in a field, whenever the person or the app changes it. */
export function followText(element: ElementRef, follow: (text: string) => void): void {
  textFollowers.set(element, follow);
}

function noteText(element: ElementRef, text: string): void {
  const wasEmpty = (shownText.get(element) ?? '') === '';
  shownText.set(element, text);
  textFollowers.get(element)?.(text);
  if (selectsPlaceholder() && wasEmpty !== (text === '')) {
    nodeWithId(__GetElementUniqueID(element))?.showState();
  }
}

/** An input event's `detail.value`: the text the input shows after the edit. */
function typedValue(event: ElementEvent): string {
  const detail = event.detail as { readonly value?: unknown } | undefined;
  return String(detail?.value ?? '');
}

/** The text the input shows, as far as this file knows. */
export function inputText(element: ElementRef): string | undefined {
  return shownText.get(element);
}

/** Show `value` in a text field. */
export function setInputText(owner: ElementOwner, value: string): void {
  const element = owner.element!;
  if (shownText.get(element) === value) {
    return;
  }

  noteText(element, value);
  if (!untold.has(element)) {
    untold.add(element);
    // Lynx answers with an `input` event, perhaps before the call returns (`flush.ts`).
    afterFlush(() => tellText(owner, element));
  }
}

/** The fields whose text Lynx is still to be told. */
const untold = new WeakSet<ElementRef>();

/**
 * Tell Lynx the text of a field, as it is by now. Lynx refuses it for a field that has never been on the page ("node not
 * found"), as those of a form are while the data around it loads. Then the text waits for the flush that brings the
 * field, or for ever if none does. That must not keep the field in memory, so its node is held weakly: Lynx's engine takes
 * no `WeakRef` of an element itself.
 */
function tellText(owner: ElementOwner, element: ElementRef): void {
  untold.delete(element);
  if (owner.element !== element) {
    // It has another now, which has been given its text itself.
    return;
  }
  __InvokeUIMethod(element, 'setValue', { value: shownText.get(element) ?? '' }, ({ code }) => {
    if (code !== 0 && !untold.has(element)) {
      untold.add(element);
      const held = typeof WeakRef === 'function' ? new WeakRef(owner) : { deref: () => owner };
      afterAnyFlush(() => {
        const field = held.deref();
        if (field?.element !== undefined) {
          tellText(field, field.element);
        }
      });
    }
  });
}

// ---- What is selected in it ----------------------------------------------------------------------

/** The part of a field's text that is selected, or twice the place of the cursor. */
interface TextSelection {
  readonly start: number;
  readonly end: number;
}

/** What is selected in each HTML field, as Lynx last said. */
const selections = new WeakMap<ElementRef, TextSelection>();

/** What is selected in `element`: until Lynx has said, the cursor is after the text, as in a browser. */
export function textSelection(element: ElementRef): TextSelection {
  const { length } = shownText.get(element) ?? '';
  const { start, end } = selections.get(element) ?? { start: length, end: length };
  // The app may have given it a shorter text since.
  return { start: Math.min(start, length), end: Math.min(end, length) };
}

/** Select a part of a field's text, or put the cursor between two letters. */
export function selectText(field: NativeNode, start: number, end: number): void {
  const { length } = field.value;
  const last = Math.min(Math.max(end, 0), length);
  const first = Math.min(Math.max(start, 0), last);
  // Kept for the app to read at once: Lynx gives it only in an answer that comes later.
  selections.set(field.element!, { start: first, end: last });
  callMethod(field, 'setSelectionRange', { selectionStart: first, selectionEnd: last });
}

// ---- The focus after Enter -----------------------------------------------------------------------

/** Lynx's name for a field that keeps the focus as Enter is pressed, and the keyboard open, as a browser's does. */
const KEEPS_FOCUS = 'confirm-enter';

/**
 * The field that Enter was just pressed in, on a desktop whose Lynx does not know `KEEPS_FOCUS` yet: that of Lynxtron 0.x
 * lets the focus go as soon as the handlers for Enter have run. `isLeft` says that it has.
 */
let entered: { readonly element: ElementRef; isLeft: boolean } | undefined;

/** Enter was pressed. The field loses the focus in this same step or not at all, and a later `blur` is a real one. */
function noteEnter(element: ElementRef): void {
  if (isPhone()) {
    return;
  }
  const now = { element, isLeft: false };
  entered = now;
  setTimeout(() => {
    if (entered === now && !now.isLeft) {
      entered = undefined;
    }
  }, 0);
}

/**
 * Whether the field lost the focus to Enter. It gets it back at once, before anything the handlers asked for: a `blur()` or
 * another field's `focus()` of theirs comes after this, and counts.
 */
function isLeftByEnter(element: ElementRef): boolean {
  const now = entered;
  if (now?.element !== element || now.isLeft) {
    return false;
  }
  now.isLeft = true;
  __InvokeUIMethod(element, 'focus', {}, () => {
    if (entered === now) {
      entered = undefined;
    }
  });
  return true;
}

/** Whether this is the focus that `isLeftByEnter` gave back. */
function isBackAfterEnter(element: ElementRef): boolean {
  return entered?.isLeft === true && entered.element === element;
}

// ---- The elements --------------------------------------------------------------------------------

/** The most text a field without `maxLength` takes, in Lynx's terms. */
const NO_LIMIT = 2 ** 31 - 1;

/** The web's field types that Lynx names otherwise, or has no keyboard of their own for. */
const FIELD_TYPES: Readonly<Record<string, string>> = {
  // A browser's `number` takes fractions; Lynx's own `number` takes whole ones only.
  number: 'digit',
  search: 'text',
};

/** The web's attributes of a text field, each with Lynx's name for it and its value there. */
const FIELD_ATTRIBUTES: Readonly<Record<string, { readonly native: string; read(value: string | null): unknown }>> = {
  placeholder: { native: 'placeholder', read: (value) => value ?? '' },
  disabled: { native: 'disabled', read: (value) => value !== null },
  readonly: { native: 'readonly', read: (value) => value !== null },
  maxlength: { native: 'maxlength', read: (value) => (value === null ? NO_LIMIT : Number(value)) },
  // Which keyboard opens, and whether what is typed is hidden.
  type: { native: 'type', read: (value) => FIELD_TYPES[value ?? 'text'] ?? value },
  // What the keyboard's Enter key says.
  enterkeyhint: { native: 'confirm-type', read: (value) => value ?? 'done' },
  // What the keyboard does to the words by itself. Only the iPhone's field has these (`ios/App/Elements/Fields.m`).
  autocapitalize: { native: 'autocapitalize', read: (value) => value ?? 'sentences' },
  autocorrect: { native: 'ios-auto-correct', read: (value) => value !== 'off' },
  spellcheck: { native: 'ios-spell-check', read: (value) => value !== 'false' },
};

/** `<input>` for a line of text, or `<textarea>`. The other controls of a form are boxes (`controls.ts`). */
function textField(tag: 'input' | 'textarea'): NativeKind {
  return {
    create(pageId) {
      const element = __CreateElement(tag, pageId);
      shownText.set(element, '');
      if (tag === 'input') {
        __SetAttribute(element, KEEPS_FOCUS, true);
      }
      listen(element, 'selection', (event) => {
        const { selectionStart: start, selectionEnd: end } = (event.detail ?? {}) as { readonly selectionStart?: number; readonly selectionEnd?: number };
        // Less than 0 in a field that has no cursor.
        if (start !== undefined && end !== undefined && start >= 0 && end >= 0) {
          selections.set(element, { start, end });
        }
      });
      return element;
    },
    events: {
      ...HTML_EVENTS,
      input: {
        native: 'input',
        bubbles: true,
        isEcho: (element, event) => typedValue(event) === shownText.get(element),
        before: (element, event) => {
          noteText(element, typedValue(event));
        },
      },
      // The one key a phone's keyboard says it was: a browser's `keydown` comes for all of them.
      keydown: {
        native: 'confirm',
        bubbles: true,
        more: { key: 'Enter', code: 'Enter', keyCode: 13, isComposing: false },
        before: noteEnter,
      },
      focus: { native: 'focus', isEcho: isBackAfterEnter },
      blur: { native: 'blur', isEcho: isLeftByEnter },
    },
    applyAttribute(element, name, value) {
      const attribute = FIELD_ATTRIBUTES[name];
      if (attribute !== undefined) {
        __SetAttribute(element, attribute.native, attribute.read(value));
      }
      if (name === 'enterkeyhint' && tag === 'textarea') {
        // Such a key says it was pressed and makes no new line. Without the hint it has to make one.
        __SetAttribute(element, KEEPS_FOCUS, value !== null);
      }
    },
    applyValue: setInputText,
  };
}

/** The fields for text. */
export const textFields = { input: textField('input'), textarea: textField('textarea') };
