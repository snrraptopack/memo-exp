/**
 * Short text for the values the panel shows. Describing a value never runs the app's code: no
 * getter, no `toString`, no proxy trap beyond reading own keys, so looking at a part of the page
 * cannot change it, or what it reads.
 */

const LIMIT = 60;

/** One line for `value`: `"text"`, `12`, `ƒ toggle`, `Array(3)`, `{ id, text, done }`. */
export function describe(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string': return JSON.stringify(cut(value));
    case 'number': case 'boolean': case 'bigint': return String(value);
    case 'undefined': return 'undefined';
    case 'symbol': return 'Symbol()';
    case 'function': return `ƒ ${functionName(value)}`.trimEnd();
  }
  try {
    if (Array.isArray(value)) return `Array(${value.length})`;
    const keys = Object.keys(value as object);
    const shown = keys.slice(0, 4).join(', ');
    return keys.length === 0 ? '{}' : `{ ${shown}${keys.length > 4 ? ', …' : ''} }`;
  } catch {
    return 'object';
  }
}

/** Each own field of `value` with its description; an accessor is not called. */
export function fields(value: unknown): { readonly name: string; readonly text: string }[] {
  if (value === null || typeof value !== 'object') return [];
  try {
    return Reflect.ownKeys(value).filter((key): key is string => typeof key === 'string').map((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      if (descriptor === undefined) return { name, text: 'undefined' };
      return { name, text: 'value' in descriptor ? describe(descriptor.value) : 'getter' };
    });
  } catch {
    return [];
  }
}

function functionName(value: Function): string {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, 'name');
    return descriptor !== undefined && typeof descriptor.value === 'string' ? descriptor.value : '';
  } catch {
    return '';
  }
}

function cut(text: string): string {
  return text.length > LIMIT ? `${text.slice(0, LIMIT - 1)}…` : text;
}
