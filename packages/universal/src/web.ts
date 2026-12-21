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

/** Every name the web defines: the shown built-ins, and the window menu's for type checking. */
const NAMES = [...BUILT_IN_NAMES, ...HEAD_BUILT_IN_NAMES] as const;

const components: ComponentDefinitions<typeof NAMES[number]> = {
  View(alias, scopes) {
    // `style` sets inline styles, for what changes too often for a class: a progress bar's width.
    const scope = scopeProps(scopes);
    return `
function ${alias}({
  children,
  style,
  class: className,${scope.params}
}: {
  children?: JSX.Child;
  style?: string;
  class?: string;${scope.types}
}) {
  return <div class={className} style={style}${scope.attributes}>{children}</div>;
}`;
  },

  Text(alias, scopes) {
    const scope = scopeProps(scopes);
    return `
function ${alias}({
  children,
  class: className,${scope.params}
}: {
  children?: string | number;
  class?: string;${scope.types}
}) {
  return <span class={className}${scope.attributes}>{children}</span>;
}`;
  },

  Pressable(alias, scopes) {
    // A native button handles focus and keyboard activation. Auwla clears the
    // ref when its owner unmounts, so an event on a retired button is ignored.
    const scope = scopeProps(scopes);
    return `
function ${alias}({
  children,
  onPress,
  disabled,
  class: className,${scope.params}
}: {
  children: JSX.Child;
  onPress: () => void;
  disabled?: boolean;
  class?: string;${scope.types}
}) {
  let button: HTMLButtonElement | undefined;

  function press() {
    if (button?.isConnected && !disabled) {
      onPress();
    }
  }

  return <button ref={button} type="button" class={className} disabled={disabled} onClick={press}${scope.attributes}>{children}</button>;
}`;
  },

  TextInput(alias, scopes) {
    // One line of text. The author keeps the text in their own state: `value` shows it and
    // `onChangeText` receives each edit. Enter calls `onSubmit`. As with Pressable, an
    // event that reaches a retired input is ignored.
    const scope = scopeProps(scopes);
    return `
function ${alias}({
  value,
  placeholder,
  onChangeText,
  onSubmit,
  class: className,${scope.params}
}: {
  value?: string;
  placeholder?: string;
  onChangeText?: (text: string) => void;
  onSubmit?: () => void;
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

  return <input ref={input} type="text" class={className} value={value ?? ''} placeholder={placeholder} onInput={changed} onKeyDown={keyDown}${scope.attributes} />;
}`;
  },

  ScrollView(alias, scopes) {
    // Its content scrolls once it is taller than the view, so give it a height (or flex: 1 in a
    // column) in its class, as a native scroll view needs too.
    const scope = scopeProps(scopes);
    return `
function ${alias}({
  children,
  class: className,${scope.params}
}: {
  children?: JSX.Child;
  class?: string;${scope.types}
}) {
  return <div class={className} style="overflow-y: auto;"${scope.attributes}>{children}</div>;
}`;
  },

  Image(alias, scopes) {
    // `alt` is required: it is what a screen reader says, and "" marks a picture as decoration.
    // `fit` is how the picture fills the box its class sizes: `fill` stretches it (the browser's
    // default), `contain` shows all of it, `cover` fills the box and crops the rest.
    const scope = scopeProps(scopes);
    return `
function ${alias}({
  src,
  alt,
  fit,
  class: className,${scope.params}
}: {
  src: string;
  alt: string;
  fit?: 'fill' | 'contain' | 'cover';
  class?: string;${scope.types}
}) {
  return <img src={src} alt={alt} class={className} style={\`object-fit: \${fit ?? 'fill'};\`}${scope.attributes} />;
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
