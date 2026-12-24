/**
 * What a phone's screen reader (TalkBack on Android) says of an element, from the web's own attributes:
 * `role`, `aria-label`, `aria-hidden` and the states. Every element takes them.
 *
 * A screen reader stops at each thing it can say. By itself Lynx makes that every text and every
 * picture with an `alt`. A view with a label or a role is one thing too: the reader then says the label,
 * and what it is, and a double tap presses it.
 */
import type { ElementRef } from '@lynx-js/type-element-api';

/** Lynx's name for each role a phone has of its own. Android then says it in the person's language. */
const PHONE_ROLES: Readonly<Record<string, string>> = {
  button: 'button',
  checkbox: 'checkbox',
  img: 'image',
  progressbar: 'progressbar',
  switch: 'switch',
};

/** The other roles of things to press. A phone has no word for them, so it says this one. */
const PRESSED_ROLES: ReadonlySet<string> = new Set(['link', 'menuitem', 'option', 'radio', 'tab']);

/** What each state is called, when it is true and when it is false. */
const STATES: Readonly<Record<string, readonly [on: string, off: string]>> = {
  'aria-checked': ['checked', 'not checked'],
  'aria-selected': ['selected', 'not selected'],
  'aria-expanded': ['expanded', 'collapsed'],
};

/** Whether `name` is one of the attributes this file gives a meaning. */
export function isAccessibilityAttribute(name: string): boolean {
  return name === 'role' || name === 'aria-label' || name === 'aria-hidden' || name in STATES;
}

/** Tell the phone what `element` is, from all its attributes. `read` gives one, or null. */
export function describeElement(element: ElementRef, read: (name: string) => string | null): void {
  const role = read('role') ?? '';
  const label = read('aria-label');
  const pressed = role in PHONE_ROLES || PRESSED_ROLES.has(role);

  if (label !== null) {
    __SetAttribute(element, 'accessibility-label', label);
  }
  if (label !== null || pressed) {
    __SetAttribute(element, 'accessibility-element', true);
  }
  __SetAttribute(element, 'accessibility-role-description', PHONE_ROLES[role] ?? (pressed ? role : ''));
  __SetAttribute(element, 'accessibility-enable-tap', pressed && role !== 'img' && role !== 'progressbar');
  __SetAttribute(element, 'accessibility-heading', role === 'heading');
  __SetAttribute(element, 'accessibility-elements-hidden', read('aria-hidden') === 'true');
  __SetAttribute(element, 'accessibility-status', statusOf(read));
}

/** The states the element has, in words: `selected, expanded`. */
function statusOf(read: (name: string) => string | null): string {
  const said: string[] = [];
  for (const [name, [on, off]] of Object.entries(STATES)) {
    const value = read(name);
    if (value !== null) {
      said.push(value === 'true' ? on : value === 'mixed' ? 'partly checked' : off);
    }
  }
  return said.join(', ');
}
