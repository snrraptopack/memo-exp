/**
 * The names a browser has for the kinds of events: `new CustomEvent('added', { detail })`, `event instanceof MouseEvent`.
 *
 * What a person does comes as an event of one class (`tree/native-events.ts`), so each name here looks at the event's `type`.
 */
import { defineMissing } from '../web-platform/define';
import { Event, type EventInit } from '../web-platform/events';

export class CustomEvent extends Event {
  readonly detail: unknown;

  constructor(type: string, init: EventInit & { readonly detail?: unknown } = {}) {
    super(type, init);
    this.detail = init.detail ?? null;
  }
}

/** Each with the types of events that are of its kind. A browser counts a click and a menu's as both the first two. */
const KINDS: Readonly<Record<string, RegExp>> = {
  MouseEvent: /^(?:mouse|pointer|(?:dbl|aux)?click$|contextmenu$|drag|drop$|wheel$)/,
  PointerEvent: /^(?:pointer|(?:aux)?click$|contextmenu$)/,
  TouchEvent: /^touch/,
  KeyboardEvent: /^key/,
  FocusEvent: /^(?:focus|blur$)/,
  InputEvent: /^(?:before)?input$/,
};

function kind(name: string, types: RegExp): unknown {
  // Made by hand, it has what it was given: `new MouseEvent('click', { bubbles: true, clientX: 4 })`.
  const made = class extends Event {
    constructor(type: string, init: EventInit = {}) {
      super(type, init);
      for (const [field, value] of Object.entries(init)) {
        if (!(field in this)) {
          Object.defineProperty(this, field, { value, enumerable: true });
        }
      }
    }

    static override [Symbol.hasInstance](event: unknown): boolean {
      const { type, preventDefault } = (event ?? {}) as { readonly type?: unknown; readonly preventDefault?: unknown };
      return typeof type === 'string' && typeof preventDefault === 'function' && types.test(type);
    }
  };
  Object.defineProperty(made, 'name', { value: name });
  return made;
}

export function installEventTypes(): void {
  defineMissing('CustomEvent', CustomEvent);
  for (const [name, types] of Object.entries(KINDS)) {
    if (!(name in globalThis)) {
      defineMissing(name, kind(name, types));
    }
  }
}
