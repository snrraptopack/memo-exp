/**
 * @file setters.ts
 * DOM writes for compiled sites: text, listeners, attributes and classes.
 *
 * The old compiler's value-cached setters (`setText`, `setAttr`, `setClass`, `setProp`,
 * `setStyle`, with a per-component slot cache) went with that compiler on 2026-11-18;
 * the compiler compares values at each site before writing.
 */

import { consumeAdoptedAttribute } from './adoption-bridge';
import { classValue } from './dom-values';
import { isAriaAttribute, isHtmlBooleanAttribute } from './html-attributes';
import { batchlessListener, type WriteBatch } from './write-batch';

/**
 * Seed a dynamic text node, including one adopted from server markup, or update
 * ordinary component text. List rows use compiler-emitted string slots.
 */
export function setTextData(node: Text, value: unknown): void {
  const next = textValue(value);
  if (node.data !== next) node.data = next;
}

/** A site whose handler cannot be replaced needs only the native batch
 * wrapper. Keep its receiver, arguments and dispatch order unchanged. */
export function setFixedListener(node: Node, event: string, value: unknown, batch: WriteBatch | null): void {
  if (typeof value !== 'function') return;
  const handler = value as EventListener;
  node.addEventListener(event, batch === null ? batchlessListener(handler) : batch.listener(handler));
}

/** The handler an installed listener forwards to, which a later value replaces in place. */
const forwarded = new WeakMap<EventListener, { handler: EventListener }>();

/**
 * The compiler's event site: install the authored value, wrapped so its writes
 * commit as one batch. A value that is not a function installs nothing.
 * Returns what is installed, the next call's `previous`.
 *
 * A new function for a site that already has a listener replaces the handler
 * the installed listener forwards to (`wiki3/decisions.md`). A parent that
 * passes `onPick={() => pick(id)}` makes a new function on every update, and
 * removing and adding the native listener for each of a thousand rows was most
 * of what such an update cost. The listener keeps its place among the element's
 * listeners, as it would if the function had stayed the same.
 */
export function setListener(
  node: Node,
  event: string,
  previous: EventListener | undefined,
  value: unknown,
  batch: WriteBatch | null,
): EventListener | undefined {
  if (previous !== undefined) {
    const target = forwarded.get(previous);
    if (target !== undefined && typeof value === 'function') {
      target.handler = value as EventListener;
      return previous;
    }
    node.removeEventListener(event, previous);
  }
  if (typeof value !== 'function') return undefined;

  const target = { handler: value as EventListener };
  const forward = function (this: unknown, ...args: unknown[]) {
    return Reflect.apply(target.handler, this, args);
  } as EventListener;
  const listener = batch === null ? batchlessListener(forward) : batch.listener(forward);
  forwarded.set(listener, target);
  node.addEventListener(event, listener);
  return listener;
}

/**
 * A list row's event site. Every row of a batch shares one native listener, which
 * runs the handler stored on its element (`wiki/decisions.md`, 2026-10-26: not
 * delegation, so phase, order, `currentTarget` and detached dispatch stay native).
 * It removes only the per-row wrapper closure.
 */
export function setRowListener(node: Node, event: string, handler: Function, batch: WriteBatch | null): void {
  if (batch === null) {
    node.addEventListener(event, batchlessListener(handler as EventListener));
    return;
  }
  const shared = (batch.rowListeners ??= {})[event] ??= sharedListener(batch, event);
  (node as unknown as Record<string, Function>)[shared.key] = handler;
  node.addEventListener(event, shared.listener);
}

/** One event's listener for all the rows of a batch (`WriteBatch.rowListeners`). */
export interface SharedListener {
  /** Where each element holds its handler. */
  readonly key: string;
  readonly listener: EventListener;
}

function sharedListener(batch: WriteBatch, event: string): SharedListener {
  const key = `$aw:${event}`;
  return {
    key,
    listener: batch.listener(function (this: Record<string, Function>, ...args: unknown[]) {
      return Reflect.apply(this[key]!, this, args);
    } as EventListener),
  };
}

/** Adjacent children sharing one text node, each shown as it would be alone. */
export function joinText(parts: readonly unknown[]): string {
  let text = '';
  for (const part of parts) text += textValue(part);
  return text;
}

/** Attribute sites: nullish values omit; boolean and ARIA rules as below. */
export function setAttributeValue(node: Element, name: string, value: unknown): void {
  consumeAdoptedAttribute(node, name);
  const omitFalse = value === false && !isAriaAttribute(name);
  if (value == null || omitFalse) {
    if (node.hasAttribute(name)) node.removeAttribute(name);
    return;
  }

  // ARIA booleans are text in both render paths. Presence-only true applies
  // only to actual HTML boolean attributes, never to SVG or arbitrary names.
  let next: string;
  if (value === true) {
    const html = node.namespaceURI !== 'http://www.w3.org/2000/svg';
    next = html && isHtmlBooleanAttribute(name) ? '' : 'true';
  } else if (value === false) {
    next = 'false';
  } else {
    next = textValue(value);
  }
  if (node.getAttribute(name) !== next) node.setAttribute(name, next);
}

/**
 * `setAttributeValue` for `class`, at half the cost of `setAttribute`. A value can also be an array
 * or an object of conditions (`classValue`). An SVG element's `className` is an object, and read-only.
 */
export function setClassAttribute(node: Element, value: unknown): void {
  if (value == null || value === false) {
    node.removeAttribute('class');
    return;
  }
  const normalized = typeof value === 'string'
    ? (value === '' ? '' : value.trim())
    : classValue(value);
  if (typeof node.className === 'string') {
    node.className = normalized;
  } else {
    node.setAttribute('class', normalized);
  }
}

/**
 * Set a `<select>` element's `value` property, supporting both single scalar
 * values and `readonly string[]` arrays for `<select multiple>`.
 */
export function setSelectValue(node: HTMLSelectElement, value: unknown): void {
  if (Array.isArray(value)) {
    const options = node.options;
    if (options !== undefined) {
      const selected = new Set(value.map((entry) => (entry == null ? '' : String(entry))));
      for (let index = 0; index < options.length; index++) {
        const option = options[index]!;
        const shouldSelect = selected.has(option.value);
        if (option.selected !== shouldSelect) {
          option.selected = shouldSelect;
        }
      }
      return;
    }
    // Server ElementRecord has no `.options`; pass the array through `node.value`
    // so SSR serializes `selected` on every matching `<option>`.
    (node as unknown as { value: unknown }).value = value;
    return;
  }
  const next = value == null ? '' : String(value);
  if (node.options !== undefined) {
    if (node.value !== next) node.value = next;
  } else {
    node.value = next;
  }
}

/** Normalize a dynamic text slot before comparing its cached value. */
export function textValue(value: unknown): string {
  return value == null || typeof value === 'boolean' ? '' : String(value);
}

/**
 * What an attribute, `value` or `innerHTML` site writes, an object already turned into its text
 * (`compiler/src/core/resolve/conversions.ts`). A site writes its value after its computation
 * ends, and converting it there would run the object's own `toString` unseen: `title={box}` with
 * `box = { toString: () => String(count) }` would never show another `count`. Such a site always
 * writes `String(value)` for an object, so converting it here, inside the computation, writes the
 * same text, once, and reports what the conversion read. `String` does all of it as the host
 * does: an array's own `toString`, an array that holds itself, a `toString` getter read once.
 * Text sites show arrays and markup too, and use `convertShown` (`render-value.ts`).
 */
export function convertToText(value: unknown): unknown {
  return (typeof value === 'object' && value !== null) || typeof value === 'function' ? String(value) : value;
}
