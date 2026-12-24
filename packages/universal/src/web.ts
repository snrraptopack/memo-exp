import { BUILT_IN_NAMES, HEAD_BUILT_IN_NAMES } from './language/components.ts';
import { componentInsertions, universalLanguage, type ComponentDefinitions, type PropUses } from './language/language.ts';

/** One prop of a built-in, and what it is on the web element the built-in renders. */
interface Prop {
  /** Its name, as an author writes it: `onClick`, `aria-label`. */
  readonly name: string;
  readonly type: string;
  /** Whether `disabled` stops it, as it stops the events of something to press. */
  readonly stopped?: boolean;
  /** Whether the definition uses the prop itself, instead of passing it on. */
  readonly kept?: boolean;
}

/** The events every shown built-in takes, with the type of event its handler receives on the web. */
const SHOWN_EVENTS: readonly Prop[] = [
  event('onClick', 'MouseEvent'),
  // A finger held down on a phone, as well as the mouse's other button.
  event('onContextMenu', 'MouseEvent'),
  event('onPointerDown', 'PointerEvent'),
  event('onPointerMove', 'PointerEvent'),
  event('onPointerUp', 'PointerEvent'),
  event('onPointerCancel', 'PointerEvent'),
  event('onAnimationEnd', 'AnimationEvent'),
  event('onTransitionEnd', 'TransitionEvent'),
];

function event(name: string, type: string): Prop {
  return { name, type: `(event: ${type}) => void`, stopped: true };
}

/**
 * What every built-in tells a screen reader, by the web's own names. A native host says the same to
 * the phone's (`lynx/tree/accessibility.ts`).
 */
const ACCESSIBILITY: readonly Prop[] = [
  { name: 'aria-label', type: 'string' },
  { name: 'aria-hidden', type: 'boolean' },
  { name: 'aria-checked', type: "boolean | 'mixed'" },
  { name: 'aria-selected', type: 'boolean' },
  { name: 'aria-expanded', type: 'boolean' },
];

/** What the two text fields take beside their text, as an `<input>` and a `<textarea>` do. */
const FIELD_PROPS: readonly Prop[] = [
  { name: 'placeholder', type: 'string' },
  { name: 'maxLength', type: 'number' },
  { name: 'readOnly', type: 'boolean' },
  { name: 'disabled', type: 'boolean' },
  { name: 'onFocus', type: '(event: FocusEvent) => void' },
  { name: 'onBlur', type: '(event: FocusEvent) => void' },
];

/**
 * The roles of things to press. A `<div>` with one of them is reached with the Tab key and pressed with
 * Enter or Space, as a browser does for its own `<button>`.
 */
const PRESSED_ROLES = '/^(?:button|checkbox|link|menuitem|option|radio|switch|tab)$/';

/** The name a definition gives a prop inside: `aria-label` is no name, and `class` is taken. */
function localName(name: string): string {
  return name === 'class' ? 'className' : name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
}

/**
 * The three places a definition names its props:
 *
 *     params       onClick, 'aria-label': ariaLabel,
 *     types        onClick?: (event: MouseEvent) => void; 'aria-label'?: string;
 *     attributes   onClick={disabled ? undefined : onClick} aria-label={ariaLabel}
 *
 * Only the props the module writes are there, so a `<View class="row">` is a `<div class={…}>` and
 * nothing more. The checker gets them all (`uses.everything`).
 *
 * The attributes a module's `<style>` blocks mark its elements with (`uses.scopes`) are props too.
 * Their names are hashes, so each gets a plain local name, `scope0`.
 */
function writeProps(props: readonly Prop[], uses: PropUses) {
  const used = props.filter(({ name }) => uses.has(name));
  const stops = used.some(({ name }) => name === 'disabled');

  const params = used.map(({ name }) => (localName(name) === name ? `\n  ${name},` : `\n  '${name}': ${localName(name)},`));
  const types = used.map(({ name, type }) => `\n  '${name}'?: ${type};`);
  const attributes = used.filter(({ kept }) => kept !== true).map(({ name, stopped }) => {
    const value = localName(name);
    if (name.startsWith('aria-') && name !== 'aria-label') {
      // A state that is false is said too: `aria-checked="false"`.
      return ` ${name}={${value} === undefined ? undefined : \`\${${value}}\`}`;
    }
    return ` ${name}={${stopped === true && stops ? `disabled ? undefined : ${value}` : value}}`;
  });

  uses.scopes.forEach((scope, index) => {
    params.push(`\n  '${scope}': scope${index},`);
    types.push(`\n  '${scope}'?: string;`);
    attributes.push(` ${scope}={scope${index}}`);
  });
  return { params: params.join(''), types: types.join(''), attributes: attributes.join('') };
}

/**
 * The props of a built-in that shows something and can be pressed, on the web's `tag`. `disabled`
 * stops its events. A `<div>` has no disabled state of its own, so it also says so with
 * `aria-disabled`, which a screen reader announces and a style selects (`[aria-disabled="true"]`).
 */
function shownProps(tag: 'div' | 'span' | 'img' | 'video', own: readonly Prop[], uses: PropUses) {
  const props = writeProps([
    { name: 'id', type: 'string' },
    { name: 'ref', type: `JSX.IntrinsicElements['${tag}']['ref']` },
    { name: 'role', type: 'string' },
    { name: 'style', type: 'string', kept: true },
    { name: 'disabled', type: 'boolean', kept: true },
    ...ACCESSIBILITY,
    ...SHOWN_EVENTS,
    ...own,
  ], uses);

  let { attributes } = props;
  if (uses.has('disabled')) {
    attributes += " aria-disabled={disabled ? 'true' : undefined}";
  }

  // Something with a role to press answers to the keyboard too.
  let body = '';
  if (uses.has('role') && uses.has('onClick')) {
    const pressed = `${PRESSED_ROLES}.test(role ?? '')${uses.has('disabled') ? ' && disabled !== true' : ''}`;
    attributes += ` tabIndex={${pressed} ? 0 : undefined} onKeyDown={keyDown}`;
    body = `
  function keyDown(event: KeyboardEvent) {
    const element = event.currentTarget as HTMLElement;
    if (event.target === element && (event.key === 'Enter' || event.key === ' ') && ${pressed}) {
      event.preventDefault();
      element.click();
    }
  }
`;
  }
  return { ...props, attributes, body };
}

/** A sideways `ScrollView`: one row of children at their own widths, as a native one lays them out. */
const SIDEWAYS = 'overflow-x: auto; display: grid; grid-auto-flow: column; grid-auto-columns: max-content;';

/** A `Text` cut after some lines, with an ellipsis. */
const CUT_TEXT = 'display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; -webkit-line-clamp: ';

/** A `<dialog>` as big as the window, with none of the browser's own looks. */
const BARE_DIALOG = 'position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: transparent; color: inherit;';

/** A `ScrollView` made of pages: a sideways one that stops at each, without a bar. */
const PAGED = 'overflow-x: auto; overflow-y: hidden; display: grid; grid-auto-flow: column; grid-auto-columns: 100%; scroll-snap-type: x mandatory; overscroll-behavior-x: contain; scrollbar-width: none;';

/**
 * `<ScrollView pages>`: its children are pages to swipe between. `page` is the number of the one to
 * show, from 0, and `onPageChange` gets the number of the one the person swiped to.
 */
function pagedScrollView(alias: string, uses: PropUses): string {
  const props = shownProps('div', [
    { name: 'pages', type: 'boolean', kept: true },
    { name: 'page', type: 'number', kept: true },
    { name: 'onPageChange', type: '(page: number) => void', kept: true },
    { name: 'onRefresh', type: '() => unknown', kept: true },
    event('onScrollEnd', 'Event'),
  ], uses);
  const style = uses.has('style') ? " + (style ?? '')" : '';
  // The author's own `ref` gets the element beside this one's.
  const attributes = props.attributes.replace(' ref={ref}', '');
  const refs = uses.has('ref') ? '[pager, ref]' : 'pager';
  const tell = uses.has('onPageChange') ? 'onPageChange?.(now);' : '';

  // The page that shows is kept on the element (`data-page`): it is the browser's, which moves it.
  const follow = !uses.has('page') ? '' : `
  $effect(() => {
    if (page === undefined || !pager?.isConnected) {
      return;
    }
    // Where it opens is there from the start. After that it moves.
    const opened = pager.dataset.page !== undefined;
    if (page !== Number(pager.dataset.page ?? 0)) {
      pager.scrollTo({ left: page * pager.clientWidth, behavior: opened ? 'smooth' : 'instant' });
    }
    pager.dataset.page = String(page);
  });
`;
  return `
function ${alias}({
  children,
  class: className,${props.params}
}: {
  children?: JSX.Child;
  class?: string;${props.types}
}) {${props.body}
  let pager: HTMLDivElement | undefined;
  let moving = 0;
${follow}
  // A page stops at the edge of the view, whichever pages there are.
  $effect(() => {
    const view = pager;
    if (!view?.isConnected) {
      return;
    }
    const mark = () => {
      for (const child of view.children) {
        (child as HTMLElement).style.scrollSnapAlign = 'start';
        (child as HTMLElement).style.scrollSnapStop = 'always';
      }
    };
    mark();
    const watcher = new MutationObserver(mark);
    watcher.observe(view, { childList: true });
    $cleanup(() => watcher.disconnect());
  });

  /** It has come to rest, perhaps on another page. */
  function settled() {
    if (!pager?.isConnected || pager.clientWidth === 0) {
      return;
    }
    const now = Math.round(pager.scrollLeft / pager.clientWidth);
    if (now !== Number(pager.dataset.page ?? 0)) {
      pager.dataset.page = String(now);
      ${tell}
    }
  }

  function moved() {
    window.clearTimeout(moving);
    moving = window.setTimeout(settled, 100);
  }

  return <div ref={${refs}} class={className} style={'${PAGED}'${style}} onScroll={moved}${attributes}>{children}</div>;
}`;
}

/** Every name the web defines: the shown built-ins, and the window menu's for type checking. */
const NAMES = [...BUILT_IN_NAMES, ...HEAD_BUILT_IN_NAMES] as const;

const components: ComponentDefinitions<typeof NAMES[number]> = {
  View(alias, uses) {
    // `style` sets inline styles, for what changes too often for a class: a progress bar's width.
    // `onClick` and the pointer events make it something to press, as a button is.
    const props = shownProps('div', [], uses);
    const style = uses.has('style') ? ' style={style}' : '';
    return `
function ${alias}({
  children,
  class: className,${props.params}
}: {
  children?: JSX.Child;
  class?: string;${props.types}
}) {${props.body}
  return <div class={className}${style}${props.attributes}>{children}</div>;
}`;
  },

  Text(alias, uses) {
    // Words, and other `Text`s among them for the ones that look different. `maxLines` cuts it.
    const props = shownProps('span', [{ name: 'maxLines', type: 'number', kept: true }], uses);
    const cut = `maxLines === undefined ? '' : \`${CUT_TEXT}\${maxLines};\``;
    const styles = [...(uses.has('maxLines') ? [`\${${cut}}`] : []), ...(uses.has('style') ? ["${style ?? ''}"] : [])];
    const style = styles.length === 0 ? '' : ` style={\`${styles.join('')}\`}`;
    return `
function ${alias}({
  children,
  class: className,${props.params}
}: {
  children?: JSX.Child;
  class?: string;${props.types}
}) {${props.body}
  return <span class={className}${style}${props.attributes}>{children}</span>;
}`;
  },

  TextInput(alias, uses) {
    // One line of text. The author keeps the text in their own state: `value` shows it and
    // `onChangeText` receives each edit. Enter calls `onSubmit`. Auwla clears the ref when the
    // input's owner unmounts, so an event that reaches a retired input is ignored. The author's own
    // `ref` gets the element too, to give it the focus or take it away. `type` picks the keyboard a
    // phone opens, and `enterKeyHint` what its Enter key says.
    const props = writeProps([
      { name: 'id', type: 'string' },
      { name: 'enterKeyHint', type: "'done' | 'go' | 'next' | 'search' | 'send'" },
      { name: 'aria-label', type: 'string' },
      ...FIELD_PROPS,
    ], uses);
    return `
function ${alias}({
  value,
  type,
  onChangeText,
  onSubmit,
  ref,
  class: className,${props.params}
}: {
  value?: string;
  type?: 'text' | 'password' | 'email' | 'number' | 'tel' | 'search';
  onChangeText?: (text: string) => void;
  onSubmit?: () => void;
  ref?: JSX.IntrinsicElements['input']['ref'];
  class?: string;${props.types}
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

  return <input ref={[input, ref]} type={type ?? 'text'} class={className} value={value ?? ''} onInput={changed} onKeyDown={keyDown}${props.attributes} />;
}`;
  },

  TextArea(alias, uses) {
    // Several lines of text, kept in the author's state as `TextInput`'s is. It grows with its text
    // (`field-sizing`) up to the `max-height` its class may set, as a native one does; Enter starts a
    // new line.
    const props = writeProps([
      { name: 'id', type: 'string' },
      { name: 'aria-label', type: 'string' },
      ...FIELD_PROPS,
    ], uses);
    return `
function ${alias}({
  value,
  onChangeText,
  ref,
  class: className,${props.params}
}: {
  value?: string;
  onChangeText?: (text: string) => void;
  ref?: JSX.IntrinsicElements['textarea']['ref'];
  class?: string;${props.types}
}) {
  let area: HTMLTextAreaElement | undefined;

  function changed() {
    if (area?.isConnected) {
      onChangeText?.(area.value);
    }
  }

  return <textarea ref={[area, ref]} rows={1} style="field-sizing: content; resize: none;" class={className} value={value ?? ''} onInput={changed}${props.attributes} />;
}`;
  },

  ScrollView(alias, uses) {
    // Its content scrolls once it is taller than the view, so give it a height (or flex: 1 in a
    // column) in its class, as a native scroll view needs too. `onScroll` reports each move; the
    // handler reads the position from `event.currentTarget.scrollTop`. A `ref` gives the element, to
    // scroll it: `list.scrollTo({ top: 0, behavior: 'smooth' })`. With `horizontal` its children stand
    // side by side at their own widths, and it scrolls sideways. `virtualize` is for a phone, which then
    // draws only the rows near the screen; a browser shows them all, as it does any long page. So is
    // `onRefresh`, which runs when the person pulls the content down at its top. With `pages`, each
    // child is as wide as the view, and it is swiped from one to the next (`pagedScrollView`).
    const props = shownProps('div', [
      { name: 'virtualize', type: 'boolean', kept: true },
      { name: 'onRefresh', type: '() => unknown', kept: true },
      event('onScroll', 'Event'),
      event('onScrollEnd', 'Event'),
    ], uses);
    const style = uses.has('style') ? " + (style ?? '')" : '';
    return `
function ${alias}({
  children,
  horizontal,
  class: className,${props.params}
}: {
  children?: JSX.Child;
  horizontal?: boolean;
  class?: string;${props.types}
}) {${props.body}
  return <div class={className} style={(horizontal ? '${SIDEWAYS}' : 'overflow-y: auto;')${style}}${props.attributes}>{children}</div>;
}`;
  },

  Image(alias, uses) {
    // `alt` is required: it is what a screen reader says, and "" marks a picture as decoration.
    // `fit` is how the picture fills the box its class sizes: `fill` stretches it (the browser's
    // default), `contain` shows all of it, `cover` fills the box and crops the rest. `onLoad` and
    // `onError` report whether the picture could be shown.
    const props = shownProps('img', [event('onLoad', 'Event'), event('onError', 'Event')], uses);
    const style = uses.has('style') ? " ${style ?? ''}" : '';
    return `
function ${alias}({
  src,
  alt,
  fit,
  class: className,${props.params}
}: {
  src: string;
  alt: string;
  fit?: 'fill' | 'contain' | 'cover';
  class?: string;${props.types}
}) {${props.body}
  return <img src={src} alt={alt} class={className} style={\`object-fit: \${fit ?? 'fill'};${style}\`}${props.attributes} />;
}`;
  },

  Video(alias, uses) {
    // A film, without the browser's buttons, as a phone's has none: the app has its own, and drives it
    // through a `ref`: `play()`, `pause()`, `currentTime`. A browser plays one by itself only `muted`.
    const props = shownProps('video', [
      { name: 'muted', type: 'boolean', kept: true },
      { name: 'loop', type: 'boolean' },
      { name: 'autoPlay', type: 'boolean', kept: true },
      { name: 'fit', type: "'fill' | 'contain' | 'cover'", kept: true },
      event('onPlay', 'Event'),
      event('onPause', 'Event'),
      event('onEnded', 'Event'),
      event('onTimeUpdate', 'Event'),
      event('onError', 'Event'),
    ], uses);
    // HTML's own name for it is all in small letters.
    const autoplay = uses.has('autoPlay') ? ' autoplay={autoPlay}' : '';
    const attributes = props.attributes.replace(' ref={ref}', '') + autoplay;
    const refs = uses.has('ref') ? '[film, ref]' : 'film';
    const fit = uses.has('fit') ? "${fit ?? 'contain'}" : 'contain';
    const style = uses.has('style') ? " ${style ?? ''}" : '';
    // The attribute counts only while the page is parsed.
    const mute = !uses.has('muted') ? '' : `
  $effect(() => {
    if (film) {
      film.muted = muted === true;
    }
  });
`;
    return `
function ${alias}({
  src,
  class: className,${props.params}
}: {
  src: string;
  class?: string;${props.types}
}) {${props.body}
  let film: HTMLVideoElement | undefined;
${mute}
  return <video ref={${refs}} src={src} playsInline class={className} style={\`object-fit: ${fit};${style}\`}${attributes} />;
}`;
  },

  WebView(alias, uses) {
    // A web page inside the app: at an address (`src`), or written out (`html`).
    const props = writeProps([
      { name: 'id', type: 'string' },
      { name: 'style', type: 'string' },
      { name: 'aria-label', type: 'string', kept: true },
      { name: 'src', type: 'string' },
      { name: 'html', type: 'string', kept: true },
      event('onLoad', 'Event'),
      event('onError', 'Event'),
    ], uses);
    const html = uses.has('html') ? ' srcdoc={html}' : '';
    const label = uses.has('aria-label') ? ' title={ariaLabel}' : '';
    return `
function ${alias}({
  class: className,${props.params}
}: {
  class?: string;${props.types}
}) {
  return <iframe class={className}${label}${html}${props.attributes} />;
}`;
  },

  Dialog(alias, uses) {
    // A layer over the whole page for as long as it is there, so it is written in an `if`. Its class
    // is the layer: how it shades the page, and where it puts what is in it. The browser's own
    // `<dialog>` keeps the keyboard and the focus in it. Esc, and a press beside what is in it, call
    // `onClose`; without one it stays until the app takes it away.
    //
    // The `<dialog>` itself is only the browser's, with its looks taken off, so that the class starts
    // from nothing, as it does on a phone.
    const props = writeProps([
      { name: 'id', type: 'string' },
      { name: 'ref', type: "JSX.IntrinsicElements['div']['ref']" },
      { name: 'style', type: 'string', kept: true },
      { name: 'aria-label', type: 'string', kept: true },
      { name: 'onClose', type: '() => void', kept: true },
    ], uses);
    const label = uses.has('aria-label') ? ' aria-label={ariaLabel}' : '';
    const close = uses.has('onClose') ? 'onClose?.();' : '';
    const style = uses.has('style') ? "${style ?? ''}" : '';
    return `
function ${alias}({
  children,
  class: className,${props.params}
}: {
  children?: JSX.Child;
  class?: string;${props.types}
}) {
  let dialog: HTMLDialogElement | undefined;

  $effect(() => {
    if (dialog?.isConnected && !dialog.open) {
      dialog.showModal();
    }
  });

  // The dialog is a layer of its own: a press in it is no press on what it happens to be written in.
  function pressed(event: MouseEvent) {
    event.stopPropagation();
    if (event.target === event.currentTarget) {
      ${close}
    }
  }

  // The app takes the dialog away, so the browser must not close it before that.
  function cancelled(event: Event) {
    event.preventDefault();
    ${close}
  }

  return (
    <dialog ref={dialog} style="${BARE_DIALOG}"${label} onCancel={cancelled}>
      <div class={className} style={\`box-sizing: border-box; width: 100%; height: 100%; ${style}\`} onClick={pressed}${props.attributes}>{children}</div>
    </dialog>
  );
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

export const webComponents = componentInsertions(NAMES, components, {
  ScrollView: { attribute: 'pages', called: 'Paged', define: pagedScrollView },
});

/** Opt in from a project's existing Auwla build configuration. */
export const universalWeb = universalLanguage(webComponents);
