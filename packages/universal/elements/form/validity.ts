/**
 * What a field's text comes to as a number, and whether it is what the field asks for: `valueAsNumber` and `validity`, as
 * in a browser. `bind` reads sliders and number fields by the first, and leaves a half-typed `-` alone by the second.
 */

/** What is asked of a field. Its attributes are as text. */
interface Asked {
  readonly type: string;
  readonly value: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
}

/** The part of a browser's `ValidityState` that a field here can tell. */
export interface Validity {
  readonly badInput: boolean;
  readonly valueMissing: boolean;
  readonly rangeUnderflow: boolean;
  readonly rangeOverflow: boolean;
  readonly patternMismatch: boolean;
  readonly valid: boolean;
}

const NUMBER = /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?\s*$/i;

/** The number that a slider stands at, or that is typed in a number field. `NaN` for none, and for any other field. */
export function numberOf({ type, value }: Pick<Asked, 'type' | 'value'>): number {
  return /^(?:number|range)$/.test(type) && NUMBER.test(value) ? Number(value) : Number.NaN;
}

export function validityOf(field: Asked): Validity {
  const { type, value } = field;
  const number = numberOf(field);
  const limit = (name: string, otherwise: number) => {
    const text = field.getAttribute(name) ?? '';
    return NUMBER.test(text) ? Number(text) : otherwise;
  };
  const pattern = field.getAttribute('pattern');
  const wrong = {
    badInput: type === 'number' && value !== '' && Number.isNaN(number),
    valueMissing: field.hasAttribute('required') && value === '',
    rangeUnderflow: number < limit('min', -Infinity),
    rangeOverflow: number > limit('max', Infinity),
    patternMismatch: pattern !== null && value !== '' && !new RegExp(`^(?:${pattern})$`, 'u').test(value),
  };
  return { ...wrong, valid: !Object.values(wrong).includes(true) };
}
