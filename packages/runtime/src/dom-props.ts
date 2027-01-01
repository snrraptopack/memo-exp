/**
 * dom-props.ts - ordered JSX spread-property patching.
 *
 * Elements containing a spread are patched as one ordered object so later
 * explicit or spread values override earlier ones exactly as authored.
 */

import { consumeAdoptedAttribute, setInnerHtml } from './adoption-bridge';
import { classValue, setClassValue, setStyleValue } from './dom-values';
import { booleanText } from './html-attributes';
import { formActionHook, nativeFormTarget } from './form-target';
import { setLeave } from './leave';
import { setNumberValue, setSelectValue } from './setters';

interface EventRecord {
  source: EventListener;
  type: string;
}

const propSnapshots = new WeakMap<Element, Map<string, unknown>>();
const eventSnapshots = new WeakMap<Element, Map<string, EventRecord>>();
const HTML_PROPERTIES = new Set([
  'innerHTML',
  'checked',
  'value',
  'selected',
  'disabled',
  'hidden',
  'multiple',
  'required',
  'readOnly',
  'muted',
  'open',
  'controls',
  'loop',
  'tabIndex',
]);
/** Elements that have no `value` without the attribute: the compiler's list (`core/plan/jsx.ts`). */
const VALUE_IS_ATTRIBUTE = /^(?:button|data|li|meter|progress)$/i;
const ATTRIBUTE_NAMES: Record<string, string> = {
  className: 'class',
  htmlFor: 'for',
  readOnly: 'readonly',
  autoFocus: 'autofocus',
  autoPlay: 'autoplay',
  tabIndex: 'tabindex',
  crossOrigin: 'crossorigin',
};
const SVG_ATTRIBUTE_NAMES: Record<string, string> = {
  className: 'class',
  clipPath: 'clip-path',
  clipRule: 'clip-rule',
  colorInterpolation: 'color-interpolation',
  colorInterpolationFilters: 'color-interpolation-filters',
  dominantBaseline: 'dominant-baseline',
  fillOpacity: 'fill-opacity',
  fillRule: 'fill-rule',
  floodColor: 'flood-color',
  floodOpacity: 'flood-opacity',
  fontFamily: 'font-family',
  fontSize: 'font-size',
  markerEnd: 'marker-end',
  markerMid: 'marker-mid',
  markerStart: 'marker-start',
  stopColor: 'stop-color',
  stopOpacity: 'stop-opacity',
  strokeDasharray: 'stroke-dasharray',
  strokeDashoffset: 'stroke-dashoffset',
  strokeLinecap: 'stroke-linecap',
  strokeLinejoin: 'stroke-linejoin',
  strokeMiterlimit: 'stroke-miterlimit',
  strokeOpacity: 'stroke-opacity',
  strokeWidth: 'stroke-width',
  textAnchor: 'text-anchor',
  vectorEffect: 'vector-effect',
  xlinkHref: 'xlink:href',
};
const EVENT_NAMES: Record<string, string> = {
  doubleclick: 'dblclick',
};

/** Patch all properties represented by one ordered spread object. */
export function patchDomProps(element: Element, nextValue: unknown): void {
  const next =
    nextValue !== null && typeof nextValue === 'object'
      ? (nextValue as Record<string, unknown>)
      : {};
  const previous = propSnapshots.get(element) ?? new Map<string, unknown>();

  for (const name of previous.keys()) {
    if (!Object.prototype.hasOwnProperty.call(next, name)) {
      applyDomProp(element, name, null, previous);
    }
  }
  forgetRepeatedAttributes(next, previous);
  for (const [name, value] of Object.entries(next)) {
    applyDomProp(element, name, value, previous);
  }

  const snapshot = new Map<string, unknown>();
  for (const [name, value] of Object.entries(next)) {
    snapshot.set(name, snapshotValue(name, value));
  }
  propSnapshots.set(element, snapshot);
}

/**
 * `data-x={n} DATA-X={label}`, or `class` with `className`: HTML sees one attribute, so a write to
 * the earlier one undoes the later one, which has not changed and would not be written again. So
 * these are all written, in order, every time.
 */
function forgetRepeatedAttributes(next: Record<string, unknown>, previous: Map<string, unknown>): void {
  const owners = new Map<string, string>();
  for (const name of Object.keys(next)) {
    const attribute = (ATTRIBUTE_NAMES[name] ?? name).toLowerCase();
    const earlier = owners.get(attribute);
    if (earlier !== undefined) {
      previous.delete(earlier);
      previous.delete(name);
    }
    owners.set(attribute, name);
  }
}


function applyDomProp(
  element: Element,
  name: string,
  value: unknown,
  previous: Map<string, unknown>,
): void {
  if (name === 'key' || name === 'children' || name === 'ref') return;
  // A named slot's content (`slot:header`, the compiler's `features/slots/`), like `children`, is
  // never an attribute, even when a slot component spreads its props onto an element. Nor is the
  // route context the compiler passes a component rendered in several (`features/routes/`).
  if (name.startsWith('slot:') || name === 'route:context') return;
  if (/^on[A-Z]/.test(name)) {
    setEvent(element, name, typeof value === 'function' ? (value as EventListener) : null);
    return;
  }
  const normalized = snapshotValue(name, value);
  if (Object.is(previous.get(name), normalized)) return;
  setDomValue(element, name, value);
}

function snapshotValue(name: string, value: unknown): unknown {
  if (name === 'action' && nativeFormTarget(value) !== undefined) return value;
  if (name === 'class' || name === 'className') return classValue(value);
  if (name === 'style') return Symbol('style-snapshot');
  if (name === 'value' && Array.isArray(value)) {
    return value.map((entry) => (entry == null ? '' : String(entry))).join('\u0000');
  }
  if (
    value === null ||
    value === undefined ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  return String(value);
}

/** The caller (`components.ts`) has already wrapped the handler to commit its writes. */
function setEvent(element: Element, key: string, source: EventListener | null): void {
  let records = eventSnapshots.get(element);
  if (records === undefined) {
    records = new Map();
    eventSnapshots.set(element, records);
  }
  const existing = records.get(key);
  if (existing?.source === source) return;
  if (existing !== undefined) {
    element.removeEventListener(existing.type, existing.source);
    records.delete(key);
  }
  if (source === null) return;

  const type = eventType(key);
  element.addEventListener(type, source);
  records.set(key, { source, type });
}

function eventType(key: string): string {
  const lowered = key.slice(2).toLowerCase();
  return EVENT_NAMES[lowered] ?? lowered;
}

/** Set one mapped JSX DOM value. */
function setDomValue(element: Element, name: string, value: unknown): void {
  if (name === 'action' && formActionHook.set?.(element, value)) return;
  // Not an attribute: what the element does as it leaves (`leave.ts`).
  if (name === 'leave') {
    setLeave(element, value);
    return;
  }
  if (name === 'class' || name === 'className') {
    setClassValue(element, value);
    return;
  }
  if (name === 'style') {
    setStyleValue(element, value);
    return;
  }
  setScalarDomValue(element, name, value);
}

function setScalarDomValue(
  element: Element,
  name: string,
  value: unknown,
): void {
  const html = element.namespaceURI !== 'http://www.w3.org/2000/svg';
  if (html && HTML_PROPERTIES.has(name)) {
    if (name === 'value' && element.tagName === 'SELECT') {
      setSelectValue(element as HTMLSelectElement, value);
      return;
    }
    if (name === 'value' && element.tagName === 'INPUT' && element.getAttribute('type') === 'number') {
      setNumberValue(element as HTMLInputElement, value);
      return;
    }
    if (value == null && (name === 'tabIndex' || (name === 'value' && VALUE_IS_ATTRIBUTE.test(element.tagName)))) {
      element.removeAttribute(name.toLowerCase());
      return;
    }
    const next = value == null ? propertyEmptyValue(name) : value;
    if (name === 'innerHTML') {
      setInnerHtml(element, next);
    } else {
      (element as unknown as Record<string, unknown>)[name] = next;
    }
    return;
  }

  const attrName = html
    ? ATTRIBUTE_NAMES[name] ?? name
    : SVG_ATTRIBUTE_NAMES[name] ?? ATTRIBUTE_NAMES[name] ?? name;
  consumeAdoptedAttribute(element, attrName);
  const next = value == null ? null
    : typeof value === 'boolean' ? booleanText(attrName, value, html)
    : String(value);
  if (next === null) {
    if (element.hasAttribute(attrName)) element.removeAttribute(attrName);
  } else if (!html && name === 'xlinkHref' && value !== true) {
    element.setAttributeNS(
      'http://www.w3.org/1999/xlink',
      'xlink:href',
      next,
    );
  } else if (element.getAttribute(attrName) !== next) {
    element.setAttribute(attrName, next);
  }
}

function propertyEmptyValue(name: string): unknown {
  return name === 'value' || name === 'innerHTML' ? '' : false;
}
