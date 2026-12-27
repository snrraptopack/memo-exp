import { cssName, isDrawnStyle } from '../../src/shared/style-names';

/**
 * An element's inline styles, the part of `CSSStyleDeclaration` the runtime writes
 * (`runtime/src/dom-values.ts`, `setStyleValue`): the whole text, or one property at a time.
 * Each change gives `apply` the whole text again, which Lynx sets with `__SetInlineStyles`.
 */
export class NativeStyle {
  private readonly properties = new Map<string, string>();

  constructor(initial: string, private readonly apply: (text: string) => void) {
    this.read(initial);
  }

  get cssText(): string {
    return [...this.properties].map(([name, value]) => `${name}: ${value};`).join(' ');
  }

  /** Replace every property with the ones `text` declares: `width: 40%; opacity: 0.5`. */
  set cssText(text: string) {
    this.read(text);
    this.apply(this.cssText);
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
      if (name !== '' && value !== '') {
        this.properties.set(name, value);
      }
    }
  }

  setProperty(name: string, value: string): void {
    if (/^NaN(?:px|%|r?em)?$/.test(value)) {
      // As in a browser, a value that is none leaves the one before.
      return;
    }
    this.properties.set(name, value);
    this.apply(this.cssText);
  }

  removeProperty(name: string): string {
    const previous = this.properties.get(name) ?? '';
    this.properties.delete(name);
    this.apply(this.cssText);
    return previous;
  }

  getPropertyValue(name: string): string {
    return this.properties.get(name) ?? '';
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
