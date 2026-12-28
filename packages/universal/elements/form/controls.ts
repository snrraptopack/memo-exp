/**
 * The kinds of the controls of an HTML form: which Lynx element each is, and what its attributes mean. What a control
 * keeps and does is in `fields.ts`.
 *
 * Lynx has fields for text (`text-field.ts`). Any other `<input>` is a box, with something drawn in it by its type.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { isPhone } from '../../lynx/platform';
import { ancestorsOf } from '../../lynx/tree/ancestors';
import { dropEntry } from '../../lynx/tree/entries';
import { bind } from '../../lynx/tree/event-delivery';
import { htmlBox, isOn, type NativeKind } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { isTyping } from '../../lynx/window/document';
import { Field } from './fields';
import { controlsIn, isDisabled } from './forms';
import { textFields } from './text-field';
import { TextFrame } from './text-frame';

/** The events a text field listens for itself: what is typed, the focus and Enter. */
const TEXT_EVENTS = ['input', 'focus', 'blur', 'keydown'];

export const input: NativeKind = {
  ...textFields.input,
  made: (node) => becomeControl(node, 'text'),
  attributeChanged: inputChanged,
};

/** An `<input>` that Lynx has no field for. */
const boxInput: NativeKind = { ...htmlBox, attributeChanged: inputChanged };

export const textarea: NativeKind = {
  ...textFields.textarea,
  made(node) {
    if (!isPhone()) {
      node.frame = new TextFrame(node);
    }
    becomeControl(node, 'text');
  },
  attributeChanged: placeholderChanged,
};

export const button: NativeKind = {
  ...htmlBox,
  made(node) {
    node.field = new Field(node, 'button');
  },
};

export const select: NativeKind = {
  ...htmlBox,
  made(node) {
    node.field = new Field(node, 'select');
    node.field.dress();
  },
  attributeChanged(node, name) {
    if (name === 'multiple') {
      node.field!.showChoice();
    }
  },
};

export const fieldset: NativeKind = {
  ...htmlBox,
  attributeChanged(node, name) {
    if (name === 'disabled') {
      for (const { element, field } of controlsIn(node)) {
        if (field!.sort === 'text') {
          __SetAttribute(element!, 'disabled', isDisabled(node));
        }
      }
    }
  },
};

function inputChanged(node: NativeNode, name: string): void {
  if (name === 'type') {
    typeChanged(node);
  } else if (/^(?:value|min|max|step)$/.test(name)) {
    node.field!.showRange();
    node.field!.showColor();
  } else {
    placeholderChanged(node, name);
  }
}

function placeholderChanged(node: NativeNode, name: string): void {
  if (name === 'placeholder') {
    // Its `text-transform` counts for the placeholder too, which the element is given as it is written first.
    node.field!.follow();
  } else if (/^autofocus$/i.test(name) && isOn(node.getAttribute(name))) {
    focusOnceShown(node);
  }
}

/** The fields that asked for the focus as they came. Each does so once: it may get another Lynx element later, with the same attributes. */
const asked = new WeakSet<NativeNode>();

/** `autofocus`: have the focus as the field comes, unless the person is in another one. In a dialog, that is as it opens (`modal.ts`). */
function focusOnceShown(node: NativeNode): void {
  if (asked.has(node)) {
    return;
  }
  asked.add(node);
  setTimeout(() => {
    if (!isDestroyed() && node.isConnected && !isTyping() && !ancestorsOf(node).some(({ modal }) => modal !== undefined)) {
      node.focus();
    }
  }, 0);
}

/** The kinds of `<input>` that are a line of text. */
const TEXT_TYPES: ReadonlySet<string> = new Set(['text', 'password', 'email', 'number', 'tel', 'search', 'url']);

/** What the control for an `<input>` of this type is. */
function sortOf(type: string | null): Field['sort'] {
  const name = (type ?? 'text').toLowerCase();
  if (TEXT_TYPES.has(name)) {
    return 'text';
  }
  if (name === 'checkbox' || name === 'radio' || name === 'range' || name === 'color' || name === 'file' || name === 'hidden') {
    return name;
  }
  throw new Error(`auwla: <input type="${name}"> has no native counterpart. There are text, password, email, number, tel, search, url, checkbox, radio, range, color, file and hidden; for a button, use <button>.`);
}

function typeChanged(node: NativeNode): void {
  const type = node.getAttribute('type');
  const sort = sortOf(type);
  const before = node.field!;
  if (sort !== 'text' || before.sort !== 'text' || before.type === null || (before.type === 'password') === (type === 'password')) {
    becomeControl(node, sort);
    node.field!.type = type;
    return;
  }

  // A field that shows what was hidden in it, or hides it again. Lynx takes that only in a new element, which gets the text.
  const text = node.value;
  before.type = type;
  const kind = node.kind!;
  node.swapElement(kind.create(node.pageId!), false);
  kind.applyAttribute!(node.element!, 'type', type);
  kind.applyValue!(node, text);
}

/** Be the control for this type of `<input>`, or a `<textarea>`: a field for text, or a box with what the type draws in it. */
function becomeControl(node: NativeNode, sort: Field['sort']): void {
  if (node.field?.sort === sort) {
    return;
  }
  const wasText = node.field === undefined || node.field.sort === 'text';
  node.field = new Field(node, sort);
  if (sort === 'text') {
    if (!wasText) {
      node.kind = input;
      node.swapElement(input.create(node.pageId!), false);
    }
    for (const event of TEXT_EVENTS) {
      if (!node.events.has(event)) {
        bind(node, event);
      }
    }
    return;
  }

  // Lynx has no such field: a box of our own in its place.
  for (const event of TEXT_EVENTS) {
    dropEntry(node.events, event);
  }
  node.kind = boxInput;
  const box = boxInput.create(node.pageId!);
  node.field.drawIn(box);
  node.swapElement(box, false);
  node.describe();
}
