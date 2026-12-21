import { BUILT_IN_NAMES, HEAD_BUILT_IN_NAMES } from './components.ts';
import { componentInsertions, universalLanguage, type ComponentDefinitions } from './language.ts';

/**
 * What a definition needs to pass a module's scope attributes to its element (`language.ts`,
 * `ComponentDefinitions`): the destructured props, their types and the element's attributes.
 * The attribute names are hashes, so each prop gets a plain local name, `scope0`, `scope1`.
 *
 *     params      'data-aw-s-ab-cd': scope0,
 *     types       'data-aw-s-ab-cd'?: string;
 *     attributes   data-aw-s-ab-cd={scope0}
 *
 * A tag that carries the attribute passes `""`, so the element gets it; another tag of the same
 * built-in in the module, outside that scope, passes nothing, and the element does not.
 */
function scopeProps(scopes: readonly string[]) {
  const local = (index: number) => `scope${index}`;

  return {
    params: scopes.map((scope, index) => `\n  '${scope}': ${local(index)},`).join(''),
    types: scopes.map((scope) => `\n  '${scope}'?: string;`).join(''),
    attributes: scopes.map((scope, index) => ` ${scope}={${local(index)}}`).join(''),
  };
}

/**
 * The events every shown built-in takes, with the type of event its handler receives on the
 * web. A native host sends the same events, as the nearest events its platform has
 * (`wiki7/elements.md`, Events).
 */
const SHOWN_EVENTS = [
  ['onClick', 'MouseEvent'],
  // A finger held down on a phone, as well as the mouse's other button.
  ['onContextMenu', 'MouseEvent'],
  ['onPointerDown', 'PointerEvent'],
  ['onPointerMove', 'PointerEvent'],
  ['onPointerUp', 'PointerEvent'],
  ['onPointerCancel', 'PointerEvent'],
  ['onAnimationEnd', 'AnimationEvent'],
  ['onTransitionEnd', 'TransitionEvent'],
] as const;

/** What the two text fields take beside their text, as an `<input>` and a `<textarea>` do. */
const FIELD_PROPS = [
  ['placeholder', 'string'],
  ['maxLength', 'number'],
  ['readOnly', 'boolean'],
  ['disabled', 'boolean'],
  ['onFocus', '(event: FocusEvent) => void'],
  ['onBlur', '(event: FocusEvent) => void'],
] as const;

/** What a definition needs to take `FIELD_PROPS` and give them to its element as they are. */
const fieldProps = {
  params: FIELD_PROPS.map(([name]) => `\n  ${name},`).join(''),
  types: FIELD_PROPS.map(([name, type]) => `\n  ${name}?: ${type};`).join(''),
  attributes: FIELD_PROPS.map(([name]) => ` ${name}={${name}}`).join(''),
};

/**
 * What a definition needs to take event props and give them to its element, and to take
 * `disabled`, which stops them:
 *
 *     params      onClick,
 *     types       onClick?: (event: MouseEvent) => void;
 *     attributes   onClick={disabled ? undefined : onClick}
 *
 * A `<div>` has no disabled state of its own, so a disabled built-in passes no handlers on, and
 * says it is disabled with `aria-disabled`, which a screen reader announces and a style selects
 * (`[aria-disabled="true"]`).
 */
function eventProps(events: readonly (readonly [name: string, type: string])[]) {
  return {
    params: events.map(([name]) => `\n  ${name},`).join('') + '\n  disabled,',
    types: events.map(([name, type]) => `\n  ${name}?: (event: ${type}) => void;`).join('') + '\n  disabled?: boolean;',
    attributes: events.map(([name]) => ` ${name}={disabled ? undefined : ${name}}`).join('')
      + ` aria-disabled={disabled ? 'true' : undefined}`,
  };
}

/** A sideways `ScrollView`: one row of children at their own widths, as a native one lays them out. */
const SIDEWAYS = 'overflow-x: auto; display: grid; grid-auto-flow: column; grid-auto-columns: max-content;';

/** Every name the web defines: the shown built-ins, and the window menu's for type checking. */
const NAMES = [...BUILT_IN_NAMES, ...HEAD_BUILT_IN_NAMES] as const;

const components: ComponentDefinitions<typeof NAMES[number]> = {
  View(alias, scopes) {
    // `style` sets inline styles, for what changes too often for a class: a progress bar's width.
    // `onClick` and the pointer events make it something to press, as a button is.
    const scope = scopeProps(scopes);
    const events = eventProps(SHOWN_EVENTS);
    return `
function ${alias}({
  children,
  style,${events.params}
  class: className,${scope.params}
}: {
  children?: JSX.Child;
  style?: string;${events.types}
  class?: string;${scope.types}
}) {
  return <div class={className} style={style}${events.attributes}${scope.attributes}>{children}</div>;
}`;
  },

  Text(alias, scopes) {
    const scope = scopeProps(scopes);
    const events = eventProps(SHOWN_EVENTS);
    return `
function ${alias}({
  children,${events.params}
  class: className,${scope.params}
}: {
  children?: string | number;${events.types}
  class?: string;${scope.types}
}) {
  return <span class={className}${events.attributes}${scope.attributes}>{children}</span>;
}`;
  },

  TextInput(alias, scopes) {
    // One line of text. The author keeps the text in their own state: `value` shows it and
    // `onChangeText` receives each edit. Enter calls `onSubmit`. Auwla clears the ref when the
    // input's owner unmounts, so an event that reaches a retired input is ignored. The author's own
    // `ref` gets the element too, to give it the focus or take it away. `type` picks the keyboard a
    // phone opens, and `enterKeyHint` what its Enter key says.
    const scope = scopeProps(scopes);
    return `
function ${alias}({
  value,
  type,
  enterKeyHint,${fieldProps.params}
  onChangeText,
  onSubmit,
  ref,
  class: className,${scope.params}
}: {
  value?: string;
  type?: 'text' | 'password' | 'email' | 'number' | 'tel' | 'search';
  enterKeyHint?: 'done' | 'go' | 'next' | 'search' | 'send';${fieldProps.types}
  onChangeText?: (text: string) => void;
  onSubmit?: () => void;
  ref?: JSX.IntrinsicElements['input']['ref'];
  class?: string;${scope.types}
}) {
  let input: HTMLInputElement | undefined;

  function changed() {
    if (input?.isConnected) {
      onChangeText?.(input.value);
    }
  }

  function keyDown(event: KeyboardEvent) {
    if (event.key === 'Enter' && input?.isConnected) {
      onSubmit?.();
    }
  }

  return <input ref={[input, ref]} type={type ?? 'text'} enterKeyHint={enterKeyHint} class={className} value={value ?? ''}${fieldProps.attributes} onInput={changed} onKeyDown={keyDown}${scope.attributes} />;
}`;
  },

  TextArea(alias, scopes) {
    // Several lines of text, kept in the author's state as `TextInput`'s is. It grows with its text
    // (`field-sizing`) up to the `max-height` its class may set, as a native one does; Enter starts a
    // new line.
    const scope = scopeProps(scopes);
    return `
function ${alias}({
  value,${fieldProps.params}
  onChangeText,
  ref,
  class: className,${scope.params}
}: {
  value?: string;${fieldProps.types}
  onChangeText?: (text: string) => void;
  ref?: JSX.IntrinsicElements['textarea']['ref'];
  class?: string;${scope.types}
}) {
  let area: HTMLTextAreaElement | undefined;

  function changed() {
    if (area?.isConnected) {
      onChangeText?.(area.value);
    }
  }

  return <textarea ref={[area, ref]} rows={1} style="field-sizing: content; resize: none;" class={className} value={value ?? ''}${fieldProps.attributes} onInput={changed}${scope.attributes} />;
}`;
  },

  ScrollView(alias, scopes) {
    // Its content scrolls once it is taller than the view, so give it a height (or flex: 1 in a
    // column) in its class, as a native scroll view needs too. `onScroll` reports each move; the
    // handler reads the position from `event.currentTarget.scrollTop`. A `ref` gives the element, to
    // scroll it: `list.scrollTo({ top: 0, behavior: 'smooth' })`. With `horizontal` its children stand
    // side by side at their own widths, and it scrolls sideways.
    const scope = scopeProps(scopes);
    const events = eventProps([...SHOWN_EVENTS, ['onScroll', 'Event'], ['onScrollEnd', 'Event']]);
    return `
function ${alias}({
  children,
  horizontal,
  ref,${events.params}
  class: className,${scope.params}
}: {
  children?: JSX.Child;
  horizontal?: boolean;
  ref?: JSX.IntrinsicElements['div']['ref'];${events.types}
  class?: string;${scope.types}
}) {
  return <div ref={ref} class={className} style={horizontal ? '${SIDEWAYS}' : 'overflow-y: auto;'}${events.attributes}${scope.attributes}>{children}</div>;
}`;
  },

  Image(alias, scopes) {
    // `alt` is required: it is what a screen reader says, and "" marks a picture as decoration.
    // `fit` is how the picture fills the box its class sizes: `fill` stretches it (the browser's
    // default), `contain` shows all of it, `cover` fills the box and crops the rest. `onLoad` and
    // `onError` report whether the picture could be shown.
    const scope = scopeProps(scopes);
    const events = eventProps([...SHOWN_EVENTS, ['onLoad', 'Event'], ['onError', 'Event']]);
    return `
function ${alias}({
  src,
  alt,
  fit,${events.params}
  class: className,${scope.params}
}: {
  src: string;
  alt: string;
  fit?: 'fill' | 'contain' | 'cover';${events.types}
  class?: string;${scope.types}
}) {
  return <img src={src} alt={alt} class={className} style={\`object-fit: \${fit ?? 'fill'};\`}${events.attributes}${scope.attributes} />;
}`;
  },

  // A <head>'s window menu. Every build compiles these tags to the <menu> and <menuitem> the head
  // holds (`language.ts`), so these definitions only give the checker each prop's type.
  Menu(alias) {
    return `
function ${alias}(_props: {
  label: string;
  children?: JSX.Child;
}) {
  return <></>;
}`;
  },

  MenuItem(alias) {
    return `
function ${alias}(_props: {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return <></>;
}`;
  },
};

export const webComponents = componentInsertions(NAMES, components);

/** Opt in from a project's existing Auwla build configuration. */
export const universalWeb = universalLanguage(webComponents);
