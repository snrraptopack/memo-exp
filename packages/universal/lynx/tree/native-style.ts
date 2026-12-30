import { HANDLE } from '@auwla/runtime/client';
import { cssName, isDrawnStyle } from '../../src/shared/style-names';

/** An element that has a `view-transition-name` now, and the `view-transition-class` that goes with it. */
export interface NamedForTransition {
  readonly node: unknown;
  readonly name: string;
  readonly look: string;
}

const IMPORTANT = /\s*!\s*important\s*$/i;

/** All of them, by their styles. Only `<Transition>` gives an element one, for as long as it is captured (`pages/view-transition.ts`). */
const namedStyles = new Map<NativeStyle, NamedForTransition>();

export function namedForTransition(): NamedForTransition[] {
  return [...namedStyles.values()];
}

/** What only the page reads: Lynx has no such styles. */
const OF_TRANSITIONS = /^view-transition-/;

/**
 * An element's inline styles, the part of `CSSStyleDeclaration` the runtime writes
 * (`runtime/src/dom-values.ts`, `setStyleValue`): the whole text, or one property at a time.
 * Each change gives `apply` the whole text again, which Lynx sets with `__SetInlineStyles`.
 */
export class NativeStyle {
  private readonly properties = new Map<string, string>();

  /** Whether the attribute changes now because of what was set here. */
  private isTelling = false;

  constructor(initial: string, private readonly apply: (text: string) => void, private readonly node?: unknown) {
    this.read(initial);
  }

  /** None of the app's data, as a browser's is not (`runtime/src/handles.ts`). */
  get [HANDLE](): true {
    return true;
  }

  private tell(): void {
    this.isTelling = true;
    try {
      this.apply(this.cssText);
    } finally {
      this.isTelling = false;
    }
  }

  get cssText(): string {
    return [...this.properties].filter(([name]) => !OF_TRANSITIONS.test(name)).map(([name, value]) => `${name}: ${value};`).join(' ');
  }

  /** Replace every property with the ones `text` declares: `width: 40%; opacity: 0.5`. */
  set cssText(text: string) {
    this.read(text);
    this.tell();
  }

  /** The element's `style` attribute says `text` now. */
  follow(text: string): void {
    if (!this.isTelling) {
      this.read(text);
    }
  }

  /** Read the properties `text` declares, replacing the ones held. */
  private read(text: string): void {
    this.properties.clear();
    for (const declaration of text.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon === -1) {
        continue;
      }

      const name = declaration.slice(0, colon).trim();
      const value = declaration.slice(colon + 1).trim();
      // One with `!important` counts over those after it that have none.
      if (name !== '' && value !== '' && (IMPORTANT.test(value) || this.getPropertyPriority(name) === '')) {
        this.properties.set(name, value);
      }
    }
  }

  setProperty(name: string, value: string, priority = ''): void {
    if (/^NaN(?:px|%|r?em)?$/.test(value)) {
      // As in a browser, a value that is none leaves the one before.
      return;
    }
    if (value === '') {
      this.removeProperty(name);
      return;
    }
    const next = priority === 'important' && !IMPORTANT.test(value) ? `${value} !important` : value;
    if (this.properties.get(name) === next && !OF_TRANSITIONS.test(name)) {
      // A compiled `style={{ … }}` of one property writes it without looking whether it is another (`setStyleProperty`).
      return;
    }
    this.properties.set(name, next);
    this.changed(name);
  }

  removeProperty(name: string): string {
    const previous = this.getPropertyValue(name);
    if (this.properties.delete(name)) {
      this.changed(name);
    }
    return previous;
  }

  private changed(name: string): void {
    if (!OF_TRANSITIONS.test(name)) {
      this.tell();
      return;
    }
    const called = this.getPropertyValue('view-transition-name');
    if (called === '' || called === 'none') {
      namedStyles.delete(this);
    } else {
      namedStyles.set(this, { node: this.node, name: called, look: this.getPropertyValue('view-transition-class') });
    }
  }

  /** `important`, or nothing. */
  getPropertyPriority(name: string): string {
    return IMPORTANT.test(this.properties.get(name) ?? '') ? 'important' : '';
  }

  getPropertyValue(name: string): string {
    return (this.properties.get(name) ?? '').replace(IMPORTANT, '');
  }
}

/** The style with each CSS property as a field of its own, as in a browser: `style.maxHeight = '40px'`. */
export function styleByName(style: NativeStyle): NativeStyle {
  return new Proxy(style, {
    has: (target, field) => field in target || (typeof field === 'string' && isDrawnStyle(cssName(field))),
    get(target, field) {
      if (typeof field !== 'string' || field in target) {
        const own = Reflect.get(target, field, target) as unknown;
        return typeof own === 'function' ? own.bind(target) : own;
      }
      return target.getPropertyValue(cssName(field));
    },
    set(target, field, value) {
      if (typeof field !== 'string' || field in target) {
        return Reflect.set(target, field, value, target);
      }
      if (value === '' || value === null) {
        target.removeProperty(cssName(field));
      } else {
        target.setProperty(cssName(field), String(value));
      }
      return true;
    },
  });
}

/** What a `style` text says of one property: of two that do, the last one counts. */
export function saidIn(style: string, property: string): string | undefined {
  // Most say nothing of it, and this runs each time one changes.
  return !style.includes(property) ? undefined : style.split(';')
    .findLast((declaration) => declaration.slice(0, declaration.indexOf(':')).trim().toLowerCase() === property)
    ?.replace(/^[^:]*:|!\s*important\s*$/g, '').trim().toLowerCase();
}

/** The variables a `style` text sets, by their names. The last few texts are kept: each icon of a page asks for the same. */
export function variablesIn(style: string): ReadonlyMap<string, string> {
  let variables = knownVariables.get(style);
  if (variables === undefined) {
    variables = new Map([...style.matchAll(/(?:^|;)\s*(--[\w-]+)\s*:\s*([^;]+)/g)].map(([, name, value]) => [name!, value!.trim()]));
    if (knownVariables.size > 20) {
      knownVariables.clear();
    }
    knownVariables.set(style, variables);
  }
  return variables;
}

const knownVariables = new Map<string, ReadonlyMap<string, string>>();
