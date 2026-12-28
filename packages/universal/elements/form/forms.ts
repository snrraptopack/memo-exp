/**
 * An HTML `<form>` as a whole: which controls are in it, what it sends, and sending and resetting it. What one control
 * does is in `fields.ts`.
 */
import { ancestorsOf } from '../../lynx/tree/ancestors';
import { wholeWithin } from '../../lynx/layout/far-rows';
import type { NativeNode } from '../../lynx/tree/native-tree';

/** The `<form>` a control belongs to. */
export function formOf(node: NativeNode): NativeNode | null {
  return ancestorsOf(node).slice(1).find(({ localName }) => localName === 'form') ?? null;
}

/** What `node` stands in at the very top: the page, for one that is on it. */
export function rootOf(node: NativeNode): NativeNode {
  return ancestorsOf(node).at(-1)!;
}

/** Whether a control is disabled, by itself or by a `<fieldset>` around it. */
export function isDisabled(control: NativeNode): boolean {
  return ancestorsOf(control).some((node) => node.hasAttribute('disabled') && (node === control || node.localName === 'fieldset'));
}

/** Every control in `node`, in the order they are written. */
export function controlsIn(node: NativeNode): NativeNode[] {
  return node.childNodes.flatMap((child) => (child.field !== undefined && child.localName !== 'option' ? [child] : controlsIn(child)));
}

/** What a form sends: `new FormData(form, submitter)`. */
export function formEntries(form: NativeNode, submitter?: NativeNode | null): [string, string | File][] {
  // Also those in the rows of a long list that nobody has seen.
  wholeWithin(form);
  const entries: [string, string | File][] = [];
  for (const control of controlsIn(form)) {
    const name = control.getAttribute('name');
    const field = control.field!;
    if (name === null || name === '' || isDisabled(control) || (field.sort === 'button' && control !== submitter)) {
      continue;
    }
    if (field.sort === 'file') {
      entries.push(...field.files.map((file): [string, File] => [name, file]));
    } else if (field.sort === 'select') {
      entries.push(...field.chosenOptions.filter((option) => !option.hasAttribute('disabled')).map((option): [string, string] => [name, option.field!.value]));
    } else if (!field.isToggle || field.checked) {
      entries.push([name, field.value]);
    }
  }
  return entries;
}

/**
 * Send a form, as pressing its button or Enter in one of its fields does. A `required` field left empty gets
 * the focus instead. Nothing is sent by the page itself: that is for the form's `onSubmit`.
 */
export function requestSubmit(form: NativeNode, submitter: NativeNode | null = null): void {
  if (!form.hasAttribute('novalidate') && submitter?.hasAttribute('formnovalidate') !== true) {
    wholeWithin(form);
    const missing = controlsIn(form).find((control) => control.hasAttribute('required') && !isDisabled(control) && !isFilled(control, form));
    if (missing !== undefined) {
      missing.fire('invalid', false);
      if (missing.field!.sort === 'text') {
        missing.focus();
      }
      return;
    }
  }
  const goesOn = form.fire('submit', true, { submitter });
  if (goesOn && (submitter?.getAttribute('formmethod') ?? form.getAttribute('method')) === 'dialog') {
    // `<form method="dialog">` closes the dialog it is in, with the button's value.
    ancestorsOf(form).find(({ localName }) => localName === 'dialog')?.close(submitter?.field!.value || undefined);
  }
}

function isFilled(control: NativeNode, form: NativeNode): boolean {
  const field = control.field!;
  if (field.sort === 'radio') {
    const name = control.getAttribute('name');
    return controlsIn(form).some((other) => other.field!.sort === 'radio' && other.getAttribute('name') === name && other.field!.checked);
  }
  return field.sort === 'checkbox' ? field.checked : field.value !== '';
}

export function resetForm(form: NativeNode): void {
  if (form.fire('reset', true)) {
    controlsIn(form).forEach((control) => control.field!.reset());
  }
}

/** The control a `<label>` is for: the one its `for` names, or the first in it. */
export function labelledBy(label: NativeNode): NativeNode | undefined {
  const id = label.getAttribute('for') ?? label.getAttribute('htmlFor');
  return id === null ? controlsIn(label)[0] : controlsIn(rootOf(label)).find((control) => control.getAttribute('id') === id);
}

/**
 * The names a page's code knows a form's elements by, for `instanceof`: `$forms` takes only an event whose
 * element is an `HTMLFormElement`. They tell the native tree's nodes by their tag, and make none.
 */
export function installFormGlobals(): void {
  for (const [name, tag] of [
    ['HTMLFormElement', 'form'], ['HTMLInputElement', 'input'], ['HTMLTextAreaElement', 'textarea'],
    ['HTMLSelectElement', 'select'], ['HTMLButtonElement', 'button'],
  ] as const) {
    (globalThis as unknown as Record<string, unknown>)[name] ??= class {
      static [Symbol.hasInstance](value: unknown): boolean {
        return typeof value === 'object' && value !== null && (value as { localName?: unknown }).localName === tag;
      }
    };
  }
}
