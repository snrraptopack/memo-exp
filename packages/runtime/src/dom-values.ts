/**
 * dom-values.ts - normalization and snapshot updates for JSX class/style.
 *
 * Mutable arrays and objects may retain identity between renders. These
 * helpers compare normalized snapshots rather than references, preserving
 * guarded DOM writes without requiring compiler knowledge of their methods.
 */

type ClassRecord = Record<string, unknown>;
type StyleRecord = Record<string, string | number | null | undefined>;
type WritableStyle = {
  cssText: string;
  removeProperty?: (name: string) => string;
  setProperty?: (name: string, value: string) => void;
};

type StyleSnapshot =
  | { kind: 'cssText'; value: string }
  | { kind: 'single'; name: string; value: string }
  | { kind: 'multi'; entries: Record<string, string> };

const styleSnapshots = new WeakMap<Element, StyleSnapshot>();
const styleNameCache = new Map<string, string>();
const UNITLESS = new Set([
  'animation-iteration-count',
  'border-image-outset',
  'border-image-slice',
  'border-image-width',
  'column-count',
  'flex',
  'flex-grow',
  'flex-shrink',
  'font-weight',
  'grid-column',
  'grid-row',
  'line-height',
  'opacity',
  'order',
  'orphans',
  'scale',
  'tab-size',
  'widows',
  'z-index',
  'zoom',
]);

/** Normalize strings, nested arrays, and conditional class objects. */
export function classValue(value: unknown): string {
  if (typeof value === 'string') return value === '' ? '' : value.trim();
  const names: string[] = [];
  appendClass(value, names);
  return names.join(' ');
}

/** Apply a normalized class value to HTML or SVG elements. */
export function setClassValue(element: Element, value: unknown): void {
  const normalized = classValue(value);
  if (element.namespaceURI === 'http://www.w3.org/2000/svg') {
    if (normalized === '') element.removeAttribute('class');
    else element.setAttribute('class', normalized);
  } else {
    (element as HTMLElement).className = normalized;
  }
}

/** Diff a string or object style value against a content snapshot. */
export function setStyleValue(element: Element, value: unknown): void {
  const style = (element as HTMLElement).style as WritableStyle | undefined;
  if (style === undefined) return;

  const previous = styleSnapshots.get(element);
  if (typeof value === 'string') {
    if (previous !== undefined && previous.kind === 'cssText' && previous.value === value) {
      return;
    }
    style.cssText = value;
    if (previous !== undefined && previous.kind === 'cssText') previous.value = value;
    else styleSnapshots.set(element, { kind: 'cssText', value });
    return;
  }

  const canUseProperties = typeof style.removeProperty === 'function' && typeof style.setProperty === 'function';
  if (value === null || typeof value !== 'object') {
    if (previous === undefined) return;
    if (!canUseProperties || previous.kind === 'cssText') {
      style.cssText = '';
    } else if (previous.kind === 'single') {
      style.removeProperty!(previous.name);
    } else {
      for (const name in previous.entries) style.removeProperty!(name);
    }
    styleSnapshots.delete(element);
    return;
  }

  const record = value as StyleRecord;
  // Fast zero-allocation path for single-property style objects (e.g. `{ transform: b.transform }`).
  if (canUseProperties) {
    let firstRaw: string | undefined;
    let firstVal: string | number | undefined;
    let count = 0;
    for (const rawName in record) {
      if (!Object.prototype.hasOwnProperty.call(record, rawName)) continue;
      const rawValue = record[rawName];
      if (rawValue == null) continue;
      if (count === 0) {
        firstRaw = rawName;
        firstVal = rawValue;
        count = 1;
      } else {
        count = 2;
        break;
      }
    }
    if (count === 0) {
      if (previous !== undefined) {
        if (previous.kind === 'cssText') style.cssText = '';
        else if (previous.kind === 'single') style.removeProperty!(previous.name);
        else for (const name in previous.entries) style.removeProperty!(name);
        styleSnapshots.delete(element);
      }
      return;
    }
    if (count === 1) {
      const name = styleName(firstRaw!);
      const normalized = styleValue(name, firstVal!);
      if (previous !== undefined && previous.kind === 'single') {
        if (previous.name === name) {
          if (previous.value !== normalized) {
            style.setProperty!(name, normalized);
            previous.value = normalized;
          }
          return;
        }
        style.removeProperty!(previous.name);
        style.setProperty!(name, normalized);
        previous.name = name;
        previous.value = normalized;
        return;
      }
      if (previous !== undefined) {
        if (previous.kind === 'cssText') style.cssText = '';
        else {
          for (const oldName in previous.entries) {
            if (oldName !== name) style.removeProperty!(oldName);
          }
          if (previous.entries[name] === normalized) {
            styleSnapshots.set(element, { kind: 'single', name, value: normalized });
            return;
          }
        }
      }
      style.setProperty!(name, normalized);
      styleSnapshots.set(element, { kind: 'single', name, value: normalized });
      return;
    }
  }

  const next: Record<string, string> = Object.create(null);
  for (const rawName in record) {
    if (!Object.prototype.hasOwnProperty.call(record, rawName)) continue;
    const rawValue = record[rawName];
    if (rawValue == null) continue;
    const name = styleName(rawName);
    next[name] = styleValue(name, rawValue);
  }

  if (!canUseProperties) {
    let css = '';
    for (const name in next) {
      css = css === '' ? `${name}: ${next[name]}` : `${css}; ${name}: ${next[name]}`;
    }
    style.cssText = css;
    styleSnapshots.set(element, { kind: 'multi', entries: next });
    return;
  }

  if (previous === undefined) {
    for (const name in next) style.setProperty!(name, next[name]!);
  } else if (previous.kind === 'cssText') {
    style.cssText = '';
    for (const name in next) style.setProperty!(name, next[name]!);
  } else if (previous.kind === 'single') {
    if (!(previous.name in next)) style.removeProperty!(previous.name);
    for (const name in next) {
      if (name !== previous.name || previous.value !== next[name]) {
        style.setProperty!(name, next[name]!);
      }
    }
  } else {
    const prev = previous.entries;
    for (const name in prev) {
      if (!(name in next)) style.removeProperty!(name);
    }
    for (const name in next) {
      if (prev[name] !== next[name]) {
        style.setProperty!(name, next[name]!);
      }
    }
  }
  styleSnapshots.set(element, { kind: 'multi', entries: next });
}

/**
 * Compiler-lowered single static-key style update (`style={{ transform: expr }}`):
 * writes directly via `style.setProperty`/`removeProperty` without allocating a
 * wrapper object, WeakMap snapshot, or property-name conversion per update.
 */
export function setStyleProperty(element: Element, name: string, value: unknown): void {
  const style = (element as HTMLElement).style as WritableStyle | undefined;
  if (style === undefined) return;
  if (typeof style.setProperty === 'function' && typeof style.removeProperty === 'function') {
    if (value == null) style.removeProperty(name);
    else style.setProperty(name, typeof value === 'string' ? value : styleValue(name, value as number));
    return;
  }
  setStyleValue(element, value == null ? null : { [name]: value as string | number });
}

function appendClass(value: unknown, names: string[]): void {
  if (value == null || value === false || value === true) return;
  if (Array.isArray(value)) {
    for (const item of value) appendClass(item, names);
    return;
  }
  if (typeof value === 'object') {
    for (const [name, enabled] of Object.entries(value as ClassRecord)) {
      if (enabled) names.push(name);
    }
    return;
  }
  const text = String(value).trim();
  if (text !== '') names.push(text);
}

function styleName(name: string): string {
  const cached = styleNameCache.get(name);
  if (cached !== undefined) return cached;
  const converted = name.startsWith('--') || name.includes('-')
    ? name
    : name
      .replace(/^ms([A-Z])/, 'ms-$1')
      .replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  if (styleNameCache.size < 256) styleNameCache.set(name, converted);
  return converted;
}

function styleValue(name: string, value: string | number): string {
  if (
    typeof value === 'number' &&
    value !== 0 &&
    !name.startsWith('--') &&
    !UNITLESS.has(name)
  ) {
    return `${value}px`;
  }
  return String(value);
}
